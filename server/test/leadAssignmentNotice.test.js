import test from 'node:test';
import assert from 'node:assert/strict';
import {assignmentRecipientAllowed,ownerChanged,leadAssignmentNotice,assignmentStillRelevant} from '../src/oik/leadAssignmentNoticeRules.js';
const executive={_id:'staff-1',role:'telesales',active:true};
const lead={_id:'lead-1',owner:'staff-1',assignment_notice_revision:'assignment-1',deletedAt:null};
test('only active internal Telesales Executives qualify, including combined roles and legacy reps',()=>{
 assert.equal(assignmentRecipientAllowed(executive),true);
 assert.equal(assignmentRecipientAllowed({...executive,role:'rep'}),true);
 assert.equal(assignmentRecipientAllowed({...executive,role:'field_sales',assignedRoles:['field_sales','telesales']}),true);
 for(const changes of [{role:'field_sales'},{role:'agent'},{role:'buyer'},{role:'admin'},{active:false},{deletedAt:new Date()},{mustSetPassword:true},{passwordResetRequired:true}])assert.equal(assignmentRecipientAllowed({...executive,...changes}),false);
 assert.equal(assignmentRecipientAllowed(executive,{telesales:{lead:{scope:'none'}}}),false);
});
test('job is scoped to actual internal owner and assignment occurrence; no lead PII in message',()=>{
 const job=leadAssignmentNotice({...lead,name:'Sensitive Lead Name',email:'lead@example.com'},executive);
 assert.equal(job.recipientType,'user');assert.equal(job.recipientId,'staff-1');assert.equal(job.kind,'lead_assignment');
 assert.equal(job.recordId,'lead-1');assert.equal(job.key,'lead-assignment:lead-1:assignment-1');
 assert.doesNotMatch(job.text,/Sensitive Lead Name|lead@example.com/);
 assert.equal(leadAssignmentNotice({...lead,owner:'staff-2'},executive),null);
 assert.equal(leadAssignmentNotice({...lead,deletedAt:new Date()},executive),null);
 assert.equal(leadAssignmentNotice({...lead,assignment_notice_revision:null},executive),null);
});
test('repeat assignment to same owner is a no-op; returning to former owner gets a distinct notification',()=>{
 assert.equal(ownerChanged('staff-1','staff-1'),false);
 assert.equal(ownerChanged(null,'staff-1'),true);
 assert.equal(ownerChanged('staff-1','staff-2'),true);
 assert.notEqual(leadAssignmentNotice(lead,executive).key,leadAssignmentNotice({...lead,assignment_notice_revision:'assignment-2'},executive).key);
});
test('queued notices are skipped when lead is archived, ownership or assignment revision changes',()=>{
 const job=leadAssignmentNotice(lead,executive);
 assert.equal(assignmentStillRelevant(lead,job),true);
 assert.equal(assignmentStillRelevant({...lead,owner:'staff-2'},job),false);
 assert.equal(assignmentStillRelevant({...lead,assignment_notice_revision:'assignment-2'},job),false);
 assert.equal(assignmentStillRelevant({...lead,deletedAt:new Date()},job),false);
 assert.equal(assignmentStillRelevant(null,job),false);
});
