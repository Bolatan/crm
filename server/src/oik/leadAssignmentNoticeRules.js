import {eligibleAssignee,isInternalTelesales} from './leadConsentRules.js';

// Only internal Telesales Executives (including combined roles/legacy reps).
export const assignmentRecipientAllowed=(user,overrides={})=>Boolean(user&&!user.deletedAt&&isInternalTelesales(user)&&eligibleAssignee(user,'lead',overrides));
export const ownerChanged=(previous,next)=>String(previous||'')!==String(next||'');
export function leadAssignmentNotice(lead,user,overrides={}){
 if(!lead||lead.deletedAt||!lead.owner||!lead.assignment_notice_revision||!assignmentRecipientAllowed(user,overrides)||String(lead.owner)!==String(user._id))return null;
 const recordId=String(lead._id),recipientId=String(user._id),revision=lead.assignment_notice_revision;
 return {key:'lead-assignment:'+recordId+':'+revision,recipientType:'user',recipientId,kind:'lead_assignment',module:'lead',recordId,
  subject:'New lead assigned to you',
  text:'A lead has been assigned to you in the CRM. Please sign in, open the Leads module and review your assigned leads promptly. Do not reply to this automated notification.',
  reminder:{type:'lead_assignment',revision}};
}
export function assignmentStillRelevant(lead,job){
 return Boolean(lead&&!lead.deletedAt&&job?.reminder?.revision&&String(lead.owner||'')===job.recipientId&&lead.assignment_notice_revision===job.reminder.revision);
}
