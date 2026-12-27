import {effective,roleFor,operationalRoles} from './policy.js';
export const INBOUND_SOURCES=['website','facebook','instagram','linkedin','tiktok','generic'];
export const SALES_ROLES=['sales_head','telesales_supervisor','telesales','field_sales'];
export const openLead=lead=>!lead.deletedAt&&['new','contacted','qualified','nurturing'].includes(lead.status);
export function eligibleSalesStaff(user,overrides={}){
 return Boolean(user?.active===true&&user.mustSetPassword!==true&&user.passwordResetRequired!==true&&operationalRoles(user).some(role=>SALES_ROLES.includes(role)&&effective(role,'lead',overrides?.[role]?.lead).scope!=='none'&&effective(role,'lead',overrides?.[role]?.lead).edit));
}
export function nextStaff(ids,last,eligible){
 const pool=ids.filter(id=>eligible.has(String(id)));if(!pool.length)return null;
 const index=pool.indexOf(last);return pool[(index+1)%pool.length];
}
export function followupDue(lead,now=new Date()){
 const value=lead?.custom_fields?.nextActionDate,action=lead?.custom_fields?.nextAction;
 // Existing editor records date-only strings as ISO dates. Use UTC bounds consistently.
 if(!lead||!lead.owner||!openLead(lead)||typeof action!=='string'||!action.trim()||typeof value!=='string'&&!(value instanceof Date))return null;
 const due=new Date(value);return Number.isFinite(+due)&&due<=now?{dueAt:due.toISOString(),action:action.trim()}:null;
}
// Daily cron needs a full-day lookahead plus buffer. New near-term schedules are checked immediately.
export const LEAD_REMINDER_ADVANCE_HOURS=25;
export const followupReminderCutoff=(now=new Date())=>new Date(+now+LEAD_REMINDER_ADVANCE_HOURS*3600000);
export const followupReminder=(lead,now=new Date())=>followupDue(lead,followupReminderCutoff(now));
export function followupStillRelevant(lead,job,now=new Date()){
 const due=followupReminder(lead,now);
 return Boolean(due&&String(lead.owner)===job.recipientId&&due.dueAt===job.reminder?.dueAt&&due.action===job.reminder?.action&&(lead.custom_fields?.followupRevision||null)===(job.reminder?.revision||null));
}
