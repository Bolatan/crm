import {Router} from 'express';
import {createHash,randomUUID} from 'node:crypto';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import {OikConfig,audit,notice} from './models.js';
import {queueMail} from './queue.js';
import {drainMail,deliverLeadAssignmentEmails} from './mailer.js';
import {runInTransaction} from '../services/tx.js';
import {hardRole,idValid,fail} from './access.js';
import {INBOUND_SOURCES,SALES_ROLES,eligibleSalesStaff,nextStaff,followupReminder,followupReminderCutoff} from './leadAutomationRules.js';
import {leadAssignmentNotice} from './leadAssignmentNoticeRules.js';
const key='lead-automation-settings';
const system={user:{role:'system'},ip:null};
const defaults={autoAssign:false,staffIds:[],followups:true};
export async function getLeadAutomation(session=null){
 const row=await OikConfig.findOne({key}).session(session).lean();
 return {...defaults,...row?.value};
}
async function staff(session=null){
 const config=await OikConfig.findOne({key:'permissions'}).session(session).lean();
 const users=await User.find({active:true,deletedAt:null,mustSetPassword:{$ne:true},$or:[{role:{$in:[...SALES_ROLES,'manager','rep']}},{assignedRoles:{$in:SALES_ROLES}}]}).select('name role assignedRoles team active mustSetPassword passwordResetRequired').sort({name:1,_id:1}).session(session).lean();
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
leadAutomationRouter.post('/run',async(req,res)=>{const result=await runLeadAutomation();const delivery=await drainMail(new Date(),25,null,'lead_followup');await audit(req,'lead_automation_manual_run','lead',null,{after:{...result,delivery}});res.json({...result,delivery});});
// The same scoped, idempotent reminder queue is used by daily polling and save/assignment.
export async function queueLeadFollowupReminder(leadId,now=new Date()){
 let result={key:null,queued:false};
 await runInTransaction(async session=>{
  result={key:null,queued:false};
  const settings=await getLeadAutomation(session);if(!settings.followups)return;
  const current=await Lead.findById(leadId).session(session);const due=followupReminder(current,now);
  if(!due)return;
  const permissions=await OikConfig.findOne({key:'permissions'}).session(session).lean();
  const user=await User.findById(current.owner).select('role assignedRoles active mustSetPassword passwordResetRequired').session(session).lean();
  if(!eligibleSalesStaff(user,permissions?.value))return;
  const owner=String(current.owner);
  const key='lead-followup:'+current._id+':'+createHash('sha256').update(JSON.stringify([owner,due.dueAt,due.action,...(current.custom_fields?.followupRevision?[current.custom_fields.followupRevision]:[])])).digest('hex');
  const formatted=new Date(due.dueAt).toLocaleString('en-NG',{timeZone:'Africa/Lagos',dateStyle:'medium',timeStyle:'short'})+' WAT';
  const exact=Boolean(current.custom_fields?.nextActionTime);
  const schedule=exact?formatted:new Date(due.dueAt).toLocaleDateString('en-NG',{timeZone:'Africa/Lagos',dateStyle:'medium'})+' (date only)';
  const upcoming=new Date(due.dueAt)>now;
  const title=upcoming?'Upcoming lead follow-up':'Lead follow-up due';
  const message='An assigned lead has a follow-up '+(upcoming?'scheduled for ':'due since ')+schedule+'. Open Leads to review it.';
  const notification=await notice(session,key,{userId:owner,title,message,module:'lead',recordId:current.id});
  await queueMail({key,recipientType:'user',recipientId:owner,kind:'reminder',module:'lead',recordId:current.id,subject:title,text:message+' Sign in to the CRM to review it.',reminder:{type:'lead_followup',dueAt:due.dueAt,action:due.action,revision:current.custom_fields?.followupRevision||null}},session);
  await Lead.updateOne({_id:current._id},{$set:{lead_followup_notice:{owner,dueAt:String(current.custom_fields.nextActionDate),action:current.custom_fields.nextAction,revision:current.custom_fields?.followupRevision||null}}},{session});
  if(notification.upsertedCount)await audit(system,upcoming?'lead_followup_upcoming':'lead_followup_due','lead',current.id,{after:{owner,dueAt:due.dueAt}},session);
  result={key,queued:Boolean(notification.upsertedCount)};
 });
 return result;
}
// Attempt only the reminder for this lead after the record transaction has committed.
export async function sendNearTermLeadReminder(leadId,now=new Date()){
 try{const result=await queueLeadFollowupReminder(leadId,now);if(result.key)await drainMail(now,1,result.key);return result;}
 catch{return {key:null,queued:false,error:'LEAD_REMINDER_QUEUE_ERROR'};}
}
// Queue in the same transaction as the ownership change, then deliver only after commit.
export async function queueLeadAssignment(lead,user,overrides,session){
 const job=leadAssignmentNotice(lead,user,overrides);
 if(!job)return null;
 await queueMail(job,session);
 return job.key;
}
// Shared by real-time capture and scheduled recovery. The configuration lock
// serializes rotation; the conditional lead update prevents reassignment.
export async function assignInboundLead(leadId,now=new Date()){
   let assigned=false,assignmentKey=null;
   await runInTransaction(async session=>{
    assigned=false;assignmentKey=null;
    // The shared settings row serializes rotation across parallel scheduled invocations.
    const row=await OikConfig.findOneAndUpdate({key,'value.autoAssign':true,'value.staffIds.0':{$exists:true}},{$inc:{'value.revision':1}},{new:true,session});
    if(!row)return;
    const users=await staff(session);const chosen=nextStaff(row.value.staffIds,row.value.last,new Set(users.map(u=>String(u._id))));
    if(!chosen)return;
    const doc=await Lead.findOneAndUpdate({_id:leadId,owner:null,deletedAt:null,status:'new',source:{$in:INBOUND_SOURCES}},{$set:{owner:chosen,assigned_at:now,assignment_notice_revision:randomUUID(),assignment_method:'oik_round_robin',assignment_queue:'assigned'}},{new:true,session});
    if(!doc)return;
    await OikConfig.updateOne({key},{$set:{'value.last':chosen}},{session});
    await audit(system,'lead_auto_assigned','lead',doc.id,{after:{owner:chosen,method:'round_robin'}},session);
    await notice(session,'lead-assigned:'+doc.id+':'+chosen,{userId:chosen,title:'New lead assigned',message:'A new enquiry has been assigned to you. Open Leads to follow up.',module:'lead',recordId:doc.id});
    const permissions=await OikConfig.findOne({key:'permissions'}).session(session).lean();
    assignmentKey=await queueLeadAssignment(doc,users.find(u=>String(u._id)===chosen),permissions?.value,session);
    assigned=true;
   });

 return {assigned,assignmentKey};
}
// Capture has already committed. Assignment or SMTP outages must never roll
// back an enquiry; the existing daily automation/mail jobs recover it.
export async function assignCapturedLeads(ids,{now=new Date(),budgetMs=8000}={}){
 const keys=[];let assigned=0;const started=Date.now();
 try{
  const config=await getLeadAutomation();
  if(!config.autoAssign||!config.staffIds.length)return {assigned,queued:0,sent:0};
  for(const id of new Set(ids.map(String))){
   if(Date.now()-started>=budgetMs)break;
   try{const result=await assignInboundLead(id,now);if(result.assigned)assigned++;if(result.assignmentKey)keys.push(result.assignmentKey);}catch{/* scheduled automation retries unassigned records */}
  }
  const remaining=budgetMs-(Date.now()-started);
  const delivery=remaining>0?await deliverLeadAssignmentEmails(keys,remaining):{queued:keys.length,sent:0};
  return {assigned,...delivery};
 }catch{return {assigned,queued:keys.length,sent:0};}
}
export async function runLeadAutomation(now=new Date()){
 const results={assigned:0,followups:0};const started=Date.now();const assignmentKeys=[];
 const config=await getLeadAutomation();
 if(config.autoAssign&&config.staffIds.length){
  const candidates=await Lead.find({owner:null,deletedAt:null,status:'new',source:{$in:INBOUND_SOURCES}}).sort({created_at:1,_id:1}).select('_id').limit(20).lean();
  for(const lead of candidates){if(Date.now()-started>10000)break;
   const {assigned,assignmentKey}=await assignInboundLead(lead._id,now);
   if(assigned){results.assigned++;if(assignmentKey)assignmentKeys.push(assignmentKey);}
  }
 }
 if(config.followups){
  const enabled=await staff();const owners=new Set(enabled.map(u=>String(u._id)));
  // Find all follow-ups before the next daily run, including missed/overdue ones.
  const leads=await Lead.find({deletedAt:null,status:{$in:['new','contacted','qualified','nurturing']},owner:{$in:[...owners]},'custom_fields.nextActionDate':{$lte:followupReminderCutoff(now).toISOString()},'custom_fields.nextAction':{$type:'string'},$expr:{$or:[{$ne:[{$ifNull:['$lead_followup_notice.owner','']},{$toString:'$owner'}]},{$ne:[{$ifNull:['$lead_followup_notice.dueAt','']},'$custom_fields.nextActionDate']},{$ne:[{$ifNull:['$lead_followup_notice.action','']},'$custom_fields.nextAction']},{$ne:[{$ifNull:['$lead_followup_notice.revision','']},{$ifNull:['$custom_fields.followupRevision','']}]}]}}).sort({'custom_fields.nextActionDate':1,_id:1}).limit(25).lean();
  for(const lead of leads){if(Date.now()-started>15000)break;
   const result=await queueLeadFollowupReminder(lead._id,now);
   if(result.queued)results.followups++;
  }
 }
 results.assignmentEmail=await deliverLeadAssignmentEmails(assignmentKeys);
 return results;
}

