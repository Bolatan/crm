import test from 'node:test';
import assert from 'node:assert/strict';
import {followupPopup,popupRoleAllowed,followupPopupFilter} from '../src/oik/leadFollowupPopupRules.js';
const now=new Date('2026-12-23T13:00:00Z');
const lead={_id:'lead1',owner:'staff1',name:'Example lead',status:'contacted',custom_fields:{nextAction:'Call',nextActionDate:'2026-12-23T13:30:00.000Z',nextActionTime:'14:30'}};
test('the popup starts at the 30-minute boundary and not before',()=>{
 assert.equal(followupPopup(lead,'staff1',new Date(+now-1)),null);
 const alert=followupPopup(lead,'staff1',now);
 assert.equal(alert.minutesUntil,30);assert.equal(alert.dueAt,lead.custom_fields.nextActionDate);
 assert.equal(alert.leadName,'Example lead');assert.equal(alert.action,'Call');
 assert.equal(followupPopup(lead,'staff1',new Date('2026-12-23T13:31:00Z')).minutesUntil,-1);
 assert.equal(followupPopup(lead,'staff1',new Date('2026-12-23T14:00:01Z')),null);
});
test('only open, assigned, timed followups are disclosed',()=>{
 for(const item of [{...lead,owner:'staff2'},{...lead,status:'converted'},{...lead,deletedAt:now},{...lead,custom_fields:{...lead.custom_fields,nextActionTime:null}},{...lead,custom_fields:{...lead.custom_fields,nextAction:''}}])assert.equal(followupPopup(item,'staff1',now),null);
 for(const role of ['telesales','rep','sales_head','manager','telesales_supervisor','field_sales'])assert.equal(popupRoleAllowed(role),true);
 for(const role of ['agent','buyer','board','finance','legal','admin','super_admin'])assert.equal(popupRoleAllowed(role),false);
 const filter=followupPopupFilter('staff1',now);
 assert.equal(filter.owner,'staff1');assert.equal(filter.deletedAt,null);
 assert.deepEqual(filter['custom_fields.nextActionDate'],{$gte:'2026-12-23T12:30:00.000Z',$lte:'2026-12-23T13:30:00.000Z'});
});
test('dedupe key is stable across polling, and changes when a followup is rescheduled or edited',()=>{
 const original=followupPopup(lead,'staff1',now);
 assert.equal(followupPopup(lead,'staff1',new Date(+now+30000)).key,original.key);
 const moved={...lead,custom_fields:{...lead.custom_fields,nextActionDate:'2026-12-23T13:25:00.000Z',nextActionTime:'14:25'}};
 assert.notEqual(followupPopup(moved,'staff1',now).key,original.key);
 assert.notEqual(followupPopup({...lead,custom_fields:{...lead.custom_fields,nextAction:'Email'}},'staff1',now).key,original.key);
});
