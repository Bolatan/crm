import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dispatchPlan,scheduledSnapshotFilter} from '../src/oik/socialDispatchRules.js';

const now=new Date('2026-12-17T08:00:00Z');
const future='2026-12-18T08:00:00.000Z',later='2026-12-19T08:00:00.000Z',past='2026-12-16T08:00:00.000Z';
test('post now explicitly overrides proposed or previously queued schedule',()=>{
 for(const status of ['approved','scheduled']){
  assert.deepEqual(dispatchPlan(status,future,'now',null,now),{status:'publishing',scheduledAt:null,action:'social_claim'});
 }
});
test('schedule and reschedule use the new future date',()=>{
 assert.deepEqual(dispatchPlan('approved',null,'schedule',future,now),{status:'scheduled',scheduledAt:future,action:'social_schedule'});
 assert.deepEqual(dispatchPlan('scheduled',future,'schedule',later,now),{status:'scheduled',scheduledAt:later,action:'social_reschedule'});
 for(const date of [past,now.toISOString(),null,'invalid'])assert.ok(dispatchPlan('approved',null,'schedule',date,now).error);
});
test('unapproved and terminal posts cannot be posted or scheduled',()=>{
 for(const status of ['submitted','rejected','publishing','published','accepted','delivery_uncertain','cancelled','blocked']){
  for(const mode of ['now','schedule','due','legacy'])assert.ok(dispatchPlan(status,future,mode,later,now).error);
 }
});
test('daily worker accepts only due scheduled posts; legacy behavior retained',()=>{
 assert.equal(dispatchPlan('scheduled',past,'due',null,now).status,'publishing');
 assert.ok(dispatchPlan('scheduled',future,'due',null,now).error);
 assert.ok(dispatchPlan('approved',past,'due',null,now).error);
 assert.equal(dispatchPlan('approved',future,'legacy',null,now).status,'scheduled');
 assert.equal(dispatchPlan('approved',null,'legacy',null,now).status,'publishing');
});
test('stale blocking operation is limited to the same scheduled snapshot',()=>{
 const row={_id:'id',updatedAt:now,details:{socialPublication:{scheduledAt:future,publisherId:'staff'}}};
 assert.deepEqual(scheduledSnapshotFilter(row),{_id:'id',kind:'marketing_item',status:'scheduled',updatedAt:now,'details.socialPublication.scheduledAt':future,'details.socialPublication.publisherId':'staff'});
});
