import {createHash} from 'node:crypto';
import {openLead} from './leadAutomationRules.js';

export const MANAGEMENT_ROLES=['admin','board','sales_head','telesales_supervisor'];
export const supervisorDelay=role=>role==='telesales_supervisor'?30:120;
export const watDay=(value=new Date())=>new Date(+new Date(value)+3600000).toISOString().slice(0,10);
export const watDayEnd=day=>new Date(day+'T23:59:59.999+01:00');
export const followupKey=(lead,due,action)=>createHash('sha256').update(JSON.stringify([String(lead._id),String(lead.owner||''),due,action,lead.custom_fields?.nextActionTime||null,lead.custom_fields?.followupRevision||null])).digest('hex');
export function currentFollowup(lead){
 if(!lead||!openLead(lead))return null;
 const f=lead.custom_fields||{},action=typeof f.nextAction==='string'?f.nextAction.trim():'';
 if(typeof f.nextActionDate!=='string'||!Number.isFinite(Date.parse(f.nextActionDate)))return null;
 const scheduledAt=new Date(f.nextActionDate).toISOString();
 const timed=typeof f.nextActionTime==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(f.nextActionTime);
 // A date-only commitment is due by the end of its WAT calendar day, not midnight.
 const dueAt=(timed?new Date(scheduledAt):watDayEnd(watDay(scheduledAt))).toISOString();
 return {key:followupKey(lead,scheduledAt,action),action:action||'Follow-up (action not specified)',scheduledAt,dueAt,dateOnly:!timed,ownerId:lead.owner?String(lead.owner):null};
}
export function followupState(item,now=new Date()){
 if(+new Date(item.dueAt)<+now)return 'overdue';
 return watDay(item.dueAt)===watDay(now)?'today':'upcoming';
}
export function escalationAlert(lead,viewer,role,now=new Date()){
 const item=currentFollowup(lead);
 if(!item||!item.ownerId||item.ownerId===String(viewer)||+now-+new Date(item.dueAt)<supervisorDelay(role)*60000)return null;
 return {key:createHash('sha256').update(JSON.stringify(['management',String(viewer),role,item.key])).digest('hex'),leadId:String(lead._id),leadName:lead.name,action:item.action,dueAt:item.dueAt,dateOnly:item.dateOnly,minutesUntil:Math.ceil((+new Date(item.dueAt)-+now)/60000),management:true};
}
export function outcomeDetails(item,outcome,now,note=''){
 return {followupKey:item.key,ownerId:item.ownerId,action:item.action,scheduledAt:item.scheduledAt,dueAt:item.dueAt,dateOnly:item.dateOnly,outcome,note,overdueMinutes:Math.max(0,Math.floor((+now-+new Date(item.dueAt))/60000))};
}
export const emptyCounts=()=>({overdue:0,today:0,upcoming:0,completed:0,rescheduled:0,cancelled:0,lateCompleted:0,totalLateMinutes:0});
export function addOutcome(counts,details){
 if(!['completed','rescheduled','cancelled'].includes(details.outcome))return;
 counts[details.outcome]++;
 if(details.outcome==='completed'&&details.overdueMinutes>0){counts.lateCompleted++;counts.totalLateMinutes+=details.overdueMinutes;}
}
export function digestText(snapshot,origin){
 const c=snapshot.totals;
 return [
  'Daily lead follow-up digest (Africa/Lagos).',
  'Outstanding: '+(c.overdue+c.today+c.upcoming)+' | Overdue: '+c.overdue+' | Due today: '+c.today+' | Future: '+c.upcoming,
  'Recorded outcomes in the last 30 days: '+c.completed+' completed, '+c.rescheduled+' rescheduled, '+c.cancelled+' cancelled.',
  'By currently assigned staff:',
  ...snapshot.staff.slice(0,50).map(s=>s.name+': '+s.overdue+' overdue, '+s.today+' due today, '+s.upcoming+' future, '+s.completed+' completed, '+s.rescheduled+' rescheduled, '+s.cancelled+' cancelled (30 days)'),
  ...(snapshot.staff.length>50?['Additional staff are shown in the CRM.']:[]),
  ...(snapshot.truncated?['This is a bounded summary; additional records may exist.']:[]),
  'Sign in to see lead names, actions, due dates, and history: '+origin+'/oik'
 ].join('\n');
}
