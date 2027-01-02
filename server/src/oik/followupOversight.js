import Lead from '../models/Lead.js';
import LeadActivity from '../models/LeadActivity.js';
import User from '../models/User.js';
import {OikConfig} from './models.js';
import {grants,scoped} from './access.js';
import {queueMail} from './queue.js';
import {MANAGEMENT_ROLES,currentFollowup,escalationAlert,supervisorDelay,followupState,watDay,emptyCounts,addOutcome} from './followupOversightRules.js';
import {accountOrigin} from './onboarding.js';
import {digestEmail,shouldSendDigest} from './followupDigestEmail.js';

const scheduleFields='name owner status deletedAt custom_fields.nextAction custom_fields.nextActionDate custom_fields.nextActionTime custom_fields.followupRevision';
const scheduleFilter={status:{$in:['new','contacted','qualified','nurturing']},'custom_fields.nextActionDate':{$type:'string'}};
const countsLimit=2000,historyLimit=2000;
const sort={'custom_fields.nextActionDate':1,_id:1};
function activeManager(user){return user?.active===true&&!user.deletedAt&&!user.mustSetPassword&&!user.passwordResetRequired;}
export async function managerRoles(req){
 const [lead,reports]=await Promise.all([grants(req,'lead','read',MANAGEMENT_ROLES),grants(req,'reports','read',MANAGEMENT_ROLES)]);
 return lead.filter(g=>['team','all'].includes(g.scope)&&reports.some(r=>r.role===g.role&&['team','all'].includes(r.scope)&&(g.scope==='team'||r.scope==='all'))).map(g=>g.role);
}
async function staffNames(ids){
 const users=ids.length?await User.find({_id:{$in:ids}}).select('name').lean():[];
 return new Map(users.map(u=>[String(u._id),u.name]));
}
export async function managementAlerts(req,now=new Date()){
 const roles=await managerRoles(req);
 const alerts=new Map(),queryCache=new Map();
 for(const role of [...roles].sort((a,b)=>supervisorDelay(a)-supervisorDelay(b))){
  const scope=await scoped(req,'lead',null,'read',[role]);
  const deadline=new Date(+now-supervisorDelay(role)*60000).toISOString();
  // Roles with identical scopes and escalation delay share a single query. Preserve the
  // original priority and role-specific dismissal keys.
  const key=JSON.stringify([scope,deadline]);
  if(!queryCache.has(key))queryCache.set(key,await Lead.find({$and:[scope,scheduleFilter,{owner:{$nin:[null,req.user.id]},'custom_fields.nextActionDate':{$lte:deadline}}]}).select(scheduleFields).sort(sort).limit(100).lean());
  const leads=queryCache.get(key);
  for(const lead of leads){
   const alert=escalationAlert(lead,req.user.id,role,now);
   if(alert&&!alerts.has(alert.leadId))alerts.set(alert.leadId,{alert,owner:String(lead.owner)});
  }
 }
 const selected=[...alerts.values()].sort((a,b)=>a.alert.dueAt.localeCompare(b.alert.dueAt)).slice(0,100);
 const names=await staffNames([...new Set(selected.map(row=>row.owner))]);
 return selected.map(({alert,owner})=>({...alert,staffName:names.get(owner)||'Assigned staff'}));
}
export async function managementSnapshot(req,now=new Date(),action='read'){
 let roles=await managerRoles(req);
 if(action==='export'){const exporters=await grants(req,'lead','export',roles);roles=roles.filter(role=>exporters.some(g=>g.role===role));}
 if(!roles.length)return null;
 const scope=await scoped(req,'lead',null,action,roles);
 const leads=await Lead.find({$and:[scope,scheduleFilter]}).select(scheduleFields).sort(sort).limit(countsLimit+1).lean();
 const totals=emptyCounts(),byOwner=new Map(),items=[];
 const staffRow=owner=>{const id=owner?String(owner):'unassigned';if(!byOwner.has(id))byOwner.set(id,{id,...emptyCounts()});return byOwner.get(id);};
 for(const lead of leads.slice(0,countsLimit)){
  const item=currentFollowup(lead);if(!item)continue;
  const state=followupState(item,now),staff=staffRow(lead.owner);totals[state]++;staff[state]++;
  items.push({...item,leadId:String(lead._id),leadName:lead.name,state});
 }
 // Join only through leads in the current authorized scope. Closed/converted leads still
 // contribute recorded outcomes, but deleted or reassigned out-of-scope records do not.
 const since=new Date(+now-30*86400000);
 const aggregateScope=Lead.find(scope).cast(Lead);
 const activities=await LeadActivity.aggregate([
  {$match:{type:'followup_outcome',created_at:{$gte:since}}},
  {$sort:{created_at:-1,_id:-1}},
  {$lookup:{from:Lead.collection.name,localField:'lead',foreignField:'_id',pipeline:[{$match:aggregateScope},{$project:{owner:1}}],as:'visibleLead'}},
  {$unwind:'$visibleLead'},{$limit:historyLimit+1},
  {$project:{'details.outcome':1,'details.overdueMinutes':1,'visibleLead.owner':1}}
 ]);
 for(const a of activities.slice(0,historyLimit)){
  addOutcome(totals,a.details||{});addOutcome(staffRow(a.visibleLead.owner),a.details||{});
 }
 const names=await staffNames([...byOwner.keys()].filter(id=>id!=='unassigned'));
 const staff=[...byOwner.values()].map(s=>({...s,name:s.id==='unassigned'?'Unassigned':names.get(s.id)||'Staff member'})).sort((a,b)=>b.overdue-a.overdue||a.name.localeCompare(b.name));
 return {asOf:now.toISOString(),historyDays:30,totals,staff,items:items.map(i=>({...i,staffName:i.ownerId?names.get(i.ownerId)||'Staff member':'Unassigned'})),truncated:leads.length>countsLimit||activities.length>historyLimit};
}
export async function queueManagementDigests(now=new Date()){
 const settings=await OikConfig.findOne({key:'lead-automation-settings'}).lean();
 if(settings?.value?.followups===false)return {queued:0,disabled:true};
 const managers=await User.find({active:true,mustSetPassword:{$ne:true},passwordResetRequired:{$ne:true},deletedAt:null,$or:[{role:{$in:[...MANAGEMENT_ROLES,'super_admin','manager']}},{assignedRoles:{$in:MANAGEMENT_ROLES}}]}).select('role assignedRoles team active deletedAt mustSetPassword passwordResetRequired').sort({_id:1}).lean();
 const day=watDay(now),overrides=(await OikConfig.findOne({key:'permissions'}).lean())?.value||{};let queued=0;
 for(const manager of managers){
  if(!activeManager(manager))continue;
  const user={...manager,id:String(manager._id)};
  if(!(await managerRoles({user,oikOverrides:overrides})).length)continue;
  // A single queue entry per recipient per WAT day, including retries.
  await queueMail({key:'lead-management-digest:'+day+':'+user.id,recipientType:'user',recipientId:user.id,kind:'lead_management_digest',module:'lead',subject:'Daily lead follow-up management report — '+day,text:'Sign in to the CRM to view your follow-up report.',reminder:{type:'lead_management_digest',day}});
  queued++;
 }
 return {queued,day};
}
// Resolve the report at delivery time: never email a stale snapshot after role/scope changes.
export async function managementDigestForDelivery(user,job,now=new Date()){
 if(!activeManager(user)||job.reminder?.day!==watDay(now))return null;
 const manual=job.reminder?.manual===true;
 // An explicit, authenticated on-demand request is independent of scheduling.
 if(!manual){const config=await OikConfig.findOne({key:'lead-automation-settings'}).lean();if(config?.value?.followups===false)return null;}
 const snapshot=await managementSnapshot({user:{...user,id:String(user._id)}},now);
 if(!shouldSendDigest(snapshot,manual))return null;
 return digestEmail(snapshot,accountOrigin(),{manual});
}
