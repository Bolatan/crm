import {Router} from 'express';
import {createHash} from 'node:crypto';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import {OikConfig,audit,notice} from './models.js';
import {queueMail} from './queue.js';
import {runInTransaction} from '../services/tx.js';
import {hardRole,idValid,fail} from './access.js';
import {INBOUND_SOURCES,SALES_ROLES,eligibleSalesStaff,nextStaff,followupDue} from './leadAutomationRules.js';
const key='lead-automation-settings';
const system={user:{role:'system'},ip:null};
const defaults={autoAssign:false,staffIds:[],followups:true};
export async function getLeadAutomation(session=null){
 const row=await OikConfig.findOne({key}).session(session).lean();
 return {...defaults,...row?.value};
}
async function staff(session=null){
 const config=await OikConfig.findOne({key:'permissions'}).session(session).lean();
 const users=await User.find({active:true,mustSetPassword:{$ne:true},role:{$in:[...SALES_ROLES,'manager','rep']}}).select('name role team active mustSetPassword').sort({name:1,_id:1}).session(session).lean();
 return users.filter(u=>eligibleSalesStaff(u,config?.value));
}
export const leadAutomationRouter=Router();
leadAutomationRouter.use((req,res,next)=>{hardRole(req,'admin');next();});
leadAutomationRouter.get('/',async(req,res)=>{
 const config=await getLeadAutomation(),users=await staff();
 res.json({config:{autoAssign:config.autoAssign,staffIds:config.staffIds,followups:config.followups},staff:users.map(u=>({id:String(u._id),name:u.name,role:u.role,team:u.team||''}))});
});
leadAutomationRouter.put('/',async(req,res)=>{
 const b=req.body;
 if(!b||typeof b.autoAssign!=='boolean'||typeof b.followups!=='boolean'||!Array.isArray(b.staffIds)||b.staffIds.length>100||b.staffIds.some(id=>!idValid(id))||new Set(b.staffIds).size!==b.staffIds.length||Object.keys(b).some(k=>!['autoAssign','followups','staffIds'].includes(k)))fail(422,'Invalid lead automation settings');
 if(b.autoAssign&&!b.staffIds.length)fail(422,'Select at least one eligible sales executive');
 await runInTransaction(async session=>{
  const users=await staff(session),ids=new Set(users.map(u=>String(u._id)));
  if(b.staffIds.some(id=>!ids.has(id)))fail(422,'One or more selected sales executives are unavailable');
  const before=await getLeadAutomation(session);
  await OikConfig.updateOne({key},{$set:{value:{...b,last:before.last||null}}},{session,upsert:true});
  await audit(req,'lead_automation_settings','lead',null,{before:{autoAssign:before.autoAssign,followups:before.followups,staffIds:before.staffIds},after:b},session);
 });
 res.json({ok:true});
});
leadAutomationRouter.post('/run',async(req,res)=>{const result=await runLeadAutomation();await audit(req,'lead_automation_manual_run','lead',null,{after:result});res.json(result);});
export async function runLeadAutomation(now=new Date()){
 const results={assigned:0,followups:0};const started=Date.now();
 const config=await getLeadAutomation();
 if(config.autoAssign&&config.staffIds.length){
  const candidates=await Lead.find({owner:null,deletedAt:null,status:'new',source:{$in:INBOUND_SOURCES}}).sort({created_at:1,_id:1}).select('_id').limit(20).lean();
  for(const lead of candidates){if(Date.now()-started>10000)break;
   let assigned=false;
   await runInTransaction(async session=>{
    assigned=false;
    // The shared settings row serializes rotation across parallel scheduled invocations.
    const row=await OikConfig.findOneAndUpdate({key,'value.autoAssign':true},{$inc:{'value.revision':1}},{new:true,session});
    if(!row)return;
    const users=await staff(session);const chosen=nextStaff(row.value.staffIds,row.value.last,new Set(users.map(u=>String(u._id))));
    if(!chosen)return;
    const doc=await Lead.findOneAndUpdate({_id:lead._id,owner:null,deletedAt:null,status:'new',source:{$in:INBOUND_SOURCES}},{$set:{owner:chosen,assigned_at:now,assignment_method:'oik_round_robin',assignment_queue:'assigned'}},{new:true,session});
    if(!doc)return;
    await OikConfig.updateOne({key},{$set:{'value.last':chosen}},{session});
    await audit(system,'lead_auto_assigned','lead',doc.id,{after:{owner:chosen,method:'round_robin'}},session);
    await notice(session,'lead-assigned:'+doc.id+':'+chosen,{userId:chosen,title:'New lead assigned',message:'A new enquiry has been assigned to you. Open Leads to follow up.',module:'lead',recordId:doc.id});
    assigned=true;
   });
   if(assigned)results.assigned++;
  }
 }
 if(config.followups){
  const enabled=await staff();const owners=new Set(enabled.map(u=>String(u._id)));
  // Bound the query using the existing stored ISO string date, then verify actual date/status/owner.
  const leads=await Lead.find({deletedAt:null,status:{$in:['new','contacted','qualified','nurturing']},owner:{$in:[...owners]},'custom_fields.nextActionDate':{$lte:now.toISOString()},'custom_fields.nextAction':{$type:'string'},$expr:{$or:[{$ne:[{$ifNull:['$lead_followup_notice.owner','']},{$toString:'$owner'}]},{$ne:[{$ifNull:['$lead_followup_notice.dueAt','']},'$custom_fields.nextActionDate']},{$ne:[{$ifNull:['$lead_followup_notice.action','']},'$custom_fields.nextAction']}]}}).sort({'custom_fields.nextActionDate':1,_id:1}).limit(25).lean();
  for(const lead of leads){if(Date.now()-started>15000)break;
   const due=followupDue(lead,now);if(!due)continue;
   const id='lead-followup:'+lead._id+':'+createHash('sha256').update(JSON.stringify([String(lead.owner),due.dueAt,due.action])).digest('hex');
   let queued=false;
   await runInTransaction(async session=>{
    queued=false;const settings=await getLeadAutomation(session);if(!settings.followups)return;
    const current=await Lead.findById(lead._id).session(session);const d=followupDue(current,now);
    if(!d||String(current.owner)!==String(lead.owner)||d.dueAt!==due.dueAt||d.action!==due.action)return;
    const users=await staff(session);if(!users.some(u=>String(u._id)===String(current.owner)))return;
    const result=await notice(session,id,{userId:String(current.owner),title:'Lead follow-up due',message:'An assigned lead has a follow-up action due. Open Leads to review it.',module:'lead',recordId:current.id});
    await queueMail({key:id,recipientType:'user',recipientId:String(current.owner),kind:'reminder',module:'lead',recordId:current.id,subject:'Lead follow-up due',text:'An assigned lead has a follow-up action due. Sign in to the CRM to review it.',reminder:{type:'lead_followup',dueAt:d.dueAt,action:d.action}},session);
    await Lead.updateOne({_id:current._id},{$set:{lead_followup_notice:{owner:String(current.owner),dueAt:String(current.custom_fields.nextActionDate),action:current.custom_fields.nextAction}}},{session});
    if(result.upsertedCount){await audit(system,'lead_followup_due','lead',current.id,{after:{owner:String(current.owner),dueAt:d.dueAt}},session);queued=true;}
   });
   if(queued)results.followups++;
  }
 }
 return results;
}
