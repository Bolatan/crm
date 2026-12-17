import test from 'node:test';
import assert from 'node:assert/strict';
import {transactionMessage,inspectionMessages,transactionStillRelevant,hasRecordedBasis} from '../src/oik/transactionNoticeRules.js';
const now=new Date('2026-12-17T10:00:00Z');
const doc=(status,details={})=>({id:'record',status,details:{clientId:'client',...details}});
test('financial claim notifications are not receipts and obsolete claims are suppressed',()=>{
 const claimed=doc('claimed'),job=transactionMessage('purchase_receipt',claimed,'claimed');
 assert.match(job.text,/not a confirmed receipt/);
 assert.equal(transactionStillRelevant(job,claimed,now),true);
 assert.equal(transactionStillRelevant(job,doc('confirmed'),now),false);
 assert.equal(transactionMessage('purchase_receipt',doc('confirmed'),'claimed'),null);
 assert.equal(transactionStillRelevant(job,doc('claimed',{clientId:'someone-else'}),now),false);
 assert.equal(transactionMessage('purchase_receipt',doc('claimed',{clientId:null}),'claimed'),null);
});
test('transaction notifications are keyed by record and state without sensitive fields',()=>{
 for(const [module,event,state] of [['subscription','reserved','reserved'],['subscription','cancelled','cancelled'],['subscription','expired','expired'],['payment_plan','active','active'],['purchase_receipt','rejected','rejected'],['client_document','issued','issued'],['tenancy','viewing_booked','viewing_booked'],['tenancy','active','active'],['tenancy','vacated','vacated'],['ticket','open','open'],['ticket','responded','responded'],['ticket','resolved','resolved']]){
  const record=doc(state,{bankReference:'secret',resolution:'private'});
  const a=transactionMessage(module,record,event),b=transactionMessage(module,record,event);
  assert.equal(a.key,b.key);assert.equal(a.recipientType,'client');assert.equal(transactionStillRelevant(a,record,now),true);
  assert.doesNotMatch(a.text,/secret|private/);
 }
});
test('renewal keyed by actual lease end; stale renewal is suppressed',()=>{
 const first=doc('active',{leaseEnd:'2027-12-17T00:00:00Z'}),second=doc('active',{leaseEnd:'2028-12-17T00:00:00Z'});
 const a=transactionMessage('tenancy',first,'renewed'),b=transactionMessage('tenancy',second,'renewed');
 assert.notEqual(a.key,b.key);assert.equal(transactionStillRelevant(a,second,now),false);
});
test('inspection confirmation immediately eligible and reminder 24 hours before, in Lagos time',()=>{
 const inspection=doc('booked',{leadId:'lead',scheduledAt:'2026-12-20T10:00:00Z'});
 const [booking,reminder]=inspectionMessages(inspection,now);
 assert.equal(booking.recipientType,'lead');assert.equal(booking.recipientId,'lead');
 assert.equal(+booking.nextAt,+now);assert.equal(reminder.nextAt.toISOString(),'2026-12-19T10:00:00.000Z');
 assert.match(booking.text,/WAT/);assert.equal(transactionStillRelevant(reminder,inspection,now),true);
 assert.equal(transactionStillRelevant(reminder,doc('attended',inspection.details),now),false);
 assert.equal(transactionStillRelevant(reminder,doc('booked',{...inspection.details,leadId:'another'}),now),false);
 assert.equal(transactionStillRelevant(reminder,inspection,new Date('2026-12-20T10:00:00Z')),false);
});
test('reschedule invalidates previous revision; past and imminent appointments handled safely',()=>{
 const original=doc('booked',{leadId:'lead',scheduledAt:'2026-12-20T10:00:00Z'});
 const changed=doc('booked',{...original.details,scheduledAt:'2026-12-21T10:00:00Z',notificationRevision:1});
 const [old]=inspectionMessages(original,now),[updated]=inspectionMessages(changed,now,true);
 assert.notEqual(old.key,updated.key);assert.equal(updated.subject,'Inspection rescheduled');assert.equal(transactionStillRelevant(old,changed,now),false);
 assert.equal(inspectionMessages(doc('booked',{leadId:'lead',scheduledAt:'2026-12-17T12:00:00Z'}),now).length,1);
 assert.equal(inspectionMessages(doc('booked',{leadId:'lead',scheduledAt:'2026-12-16T12:00:00Z'}),now).length,0);
});
test('recorded lawful basis, date and evidence required; no marketing consent inferred',()=>{
 assert.equal(hasRecordedBasis('contract','2026-12-16','signed inspection request',now),true);
 for(const inputs of [[null,'2026-12-16','evidence'],['consent',null,'evidence'],['consent','2026-12-18','evidence'],['consent','2026-12-16',' ']])assert.equal(hasRecordedBasis(...inputs,now),false);
});
