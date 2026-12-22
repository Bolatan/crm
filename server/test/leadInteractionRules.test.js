import test from 'node:test';
import assert from 'node:assert/strict';
import {contactCommentInput,publicContactComment,leadFollowupChanges} from '../src/oik/leadInteractionRules.js';
import {followupDue,followupStillRelevant} from '../src/oik/leadAutomationRules.js';

test('a contact comment is validated separately from the next action and preserves multi-line text',()=>{
 assert.deepEqual(contactCommentInput({comment:'  Asked about cost.\nNeeds more information. ',channel:'phone',interestLevel:'medium'}),{body:'Asked about cost.\nNeeds more information.',channel:'phone',interestLevel:'medium'});
 assert.throws(()=>contactCommentInput({comment:'   '}));
 assert.throws(()=>contactCommentInput({comment:'x',actor:'spoof'}));
 assert.throws(()=>contactCommentInput({comment:'x',channel:'unknown'}));
 assert.throws(()=>contactCommentInput({comment:'x',interestLevel:'invalid'}));
 assert.equal(publicContactComment({_id:'id',actor:'private-id',details:{body:'Follow up',authorName:'Sales Executive'},created_at:'2026-12-22'}).author,'Sales Executive');
 assert.equal(publicContactComment({_id:'id',details:{body:'Follow up'},created_at:'2026-12-22'}).actor,undefined);
});
test('WAT date and time become a UTC instant; reminder is never due early',()=>{
 const fields=leadFollowupChanges({}, {nextAction:'Call',nextActionDate:'2026-12-23',nextActionTime:'14:30'});
 assert.deepEqual(fields,{nextAction:'Call',nextActionDate:'2026-12-23T13:30:00.000Z',nextActionTime:'14:30'});
 const lead={owner:'owner',status:'contacted',custom_fields:fields};
 assert.equal(followupDue(lead,new Date('2026-12-23T13:29:59Z')),null);
 const due=followupDue(lead,new Date('2026-12-23T13:30:00Z'));
 assert.equal(due.dueAt,fields.nextActionDate);
 assert.equal(followupStillRelevant(lead,{recipientId:'owner',reminder:due},new Date('2026-12-23T13:30:00Z')),true);
 assert.equal(leadFollowupChanges({}, {nextAction:'Call',nextActionDate:'2026-12-23',nextActionTime:'00:00'}).nextActionDate,'2026-12-22T23:00:00.000Z');
});
test('optional time, date-only and clearing remain backward compatible',()=>{
 assert.deepEqual(leadFollowupChanges({}, {nextAction:'Call',nextActionDate:'2026-12-23'}),{nextAction:'Call',nextActionDate:'2026-12-22T23:00:00.000Z',nextActionTime:null});
 const legacy={nextAction:'Call',nextActionDate:'2026-12-23T00:00:00.000Z'};
 assert.deepEqual(leadFollowupChanges(legacy,{}),{});
 assert.deepEqual(leadFollowupChanges(legacy,{nextAction:'Email'}),{nextAction:'Email'});
 assert.deepEqual(leadFollowupChanges(legacy,{nextActionTime:'10:00'}),{nextActionDate:'2026-12-23T09:00:00.000Z',nextActionTime:'10:00'});
 assert.deepEqual(leadFollowupChanges(legacy,{nextActionDate:null,nextActionTime:null}),{nextActionDate:null,nextActionTime:null});
 assert.equal(leadFollowupChanges({}, {nextActionDate:'2026-12-23T00:00:00.000Z'}).nextActionDate,'2026-12-23T00:00:00.000Z');
 assert.throws(()=>leadFollowupChanges({}, {nextActionTime:'12:00'}));
 assert.throws(()=>leadFollowupChanges({}, {nextActionDate:'2026-02-30',nextActionTime:'10:00'}));
 assert.throws(()=>leadFollowupChanges(legacy, {nextActionTime:'24:00'}));
 assert.throws(()=>leadFollowupChanges(legacy, {nextActionTime:false}));
 assert.throws(()=>leadFollowupChanges({}, {nextActionDate:'2026-12-23',nextActionTime:'10:00'}));
});
