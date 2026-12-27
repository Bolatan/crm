import test from 'node:test';
import assert from 'node:assert/strict';
import {currentFollowup,followupState,escalationAlert,outcomeDetails,addOutcome,emptyCounts,digestText,watDay} from '../src/oik/followupOversightRules.js';
import {followupStillRelevant} from '../src/oik/leadAutomationRules.js';
import {followupPopup} from '../src/oik/leadFollowupPopupRules.js';
const lead=(extras={})=>({_id:'lead1',name:'Test Lead',owner:'rep1',status:'contacted',custom_fields:{nextAction:'Call back',nextActionDate:'2026-12-27T09:00:00.000Z',nextActionTime:'10:00'},...extras});
const at=s=>new Date(s);
test('supervisor escalates after 30 minutes, head after 120, and never escalates own lead',()=>{
 const l=lead();assert.equal(escalationAlert(l,'manager','telesales_supervisor',at('2026-12-27T09:29:59Z')),null);
 assert.ok(escalationAlert(l,'manager','telesales_supervisor',at('2026-12-27T09:30:00Z')));
 assert.equal(escalationAlert(l,'manager','sales_head',at('2026-12-27T10:59:59Z')),null);
 assert.ok(escalationAlert(l,'manager','sales_head',at('2026-12-27T11:00:00Z')));
 assert.equal(escalationAlert(l,'rep1','sales_head',at('2026-12-27T12:00:00Z')),null);
});
test('date-only schedules remain due today until the WAT calendar day ends',()=>{
 const l=lead({custom_fields:{nextAction:'Call',nextActionDate:'2026-12-26T23:00:00.000Z'}});
 const item=currentFollowup(l);assert.equal(item.dueAt,'2026-12-27T22:59:59.999Z');
 assert.equal(followupState(item,at('2026-12-27T22:00:00Z')),'today');
 assert.equal(followupState(item,at('2026-12-27T23:00:00Z')),'overdue');
 assert.equal(watDay(at('2026-12-27T23:00:00Z')),'2026-12-28');
});
test('a set date is visible even when no action description was entered',()=>{
 const item=currentFollowup(lead({custom_fields:{nextActionDate:'2026-12-26T23:00:00.000Z'}}));
 assert.equal(item.action,'Follow-up (action not specified)');assert.equal(item.dateOnly,true);
});
test('closed, deleted, unscheduled and malformed leads cannot create alerts',()=>{
 for(const l of [lead({status:'converted'}),lead({deletedAt:new Date()}),lead({custom_fields:{nextAction:' '}}),lead({custom_fields:{nextAction:'Call',nextActionDate:'not a date'}})])assert.equal(currentFollowup(l),null);
});
test('changes of owner or revision invalidate stale outcome and reminder keys',()=>{
 const l=lead();const old=currentFollowup(l);
 assert.notEqual(old.key,currentFollowup({...l,owner:'rep2'}).key);
 const next={...l,custom_fields:{...l.custom_fields,followupRevision:'new'}};
 assert.notEqual(old.key,currentFollowup(next).key);
 const job={recipientId:'rep1',reminder:{dueAt:old.scheduledAt,action:old.action}};
 assert.equal(followupStillRelevant(l,job,at('2026-12-27T09:01:00Z')),true);
 assert.equal(followupStillRelevant(next,job,at('2026-12-27T09:01:00Z')),false);
 assert.notEqual(followupPopup(l,'rep1',at('2026-12-27T09:01:00Z')).key,followupPopup(next,'rep1',at('2026-12-27T09:01:00Z')).key);
});
test('completion metrics and privacy-conscious digest',()=>{
 const item=currentFollowup(lead()),c=emptyCounts();
 addOutcome(c,outcomeDetails(item,'completed',at('2026-12-27T09:14:00Z'),'Reached lead'));
 addOutcome(c,outcomeDetails(item,'rescheduled',at('2026-12-27T09:15:00Z')));
 assert.equal(c.completed,1);assert.equal(c.lateCompleted,1);assert.equal(c.totalLateMinutes,14);assert.equal(c.rescheduled,1);
 const text=digestText({totals:c,staff:[{name:'Sales executive',...c}],items:[{leadName:'Confidential client',action:'private action'}]},'https://crm.example.com');
 assert.match(text,/Sales executive/);assert.match(text,/https:\/\/crm.example.com\/oik/);assert.doesNotMatch(text,/Confidential client|private action/);
});
