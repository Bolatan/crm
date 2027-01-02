import {test} from 'node:test';
import assert from 'node:assert/strict';
import {claimLeadReceipt,dueLeadReceipts,leadRetryAt,receiptFailure,historicalWindow,historyProgress,reduceWindow,incrementalWindow,initialScanCoversForm,pageDiscoveryDue,metaTimeFilters,narrowMetaFieldError,DAY_MS,LEASE_MS} from '../src/oik/leadCpuRules.js';
import {dueLeadForms} from '../src/oik/socialLeadRules.js';
const now=new Date('2027-01-02T00:00:00Z');
test('receipt claim uses exact identity, due time, lease and a single atomic attempt increment',()=>{
 const event={_id:'receipt',connectorId:'connector',provider:'meta',externalId:'oik:1',payload:{pageId:'p',formId:'f'}};
 const {filter,update}=claimLeadReceipt(event,'owner',now);
 assert.equal(filter._id,'receipt');assert.equal(filter.connectorId,'connector');assert.equal(filter['payload.formId'],'f');
 assert.deepEqual(filter.status,{$in:['received','failed']});assert.equal(filter.awaitingFormDiscovery.$ne,true);
 assert.deepEqual(filter.$and,dueLeadReceipts(now).$and);
 assert.equal(filter.$and[0].$or[1].processingUntil.$lte,now);
 assert.equal(filter.$and[1].attempts.$lt,6);assert.equal(filter.$and[1].$or[1].nextRetryAt.$lte,now);
 assert.equal(update.$set.processingToken,'owner');assert.equal(+update.$set.processingUntil,+now+LEASE_MS);assert.deepEqual(update.$inc,{attempts:1});
 assert.equal(claimLeadReceipt(event,'manual',now,{manual:true}).filter.$and.length,1);
});
test('exponential retry, rate limit backoff, capped delay and exhausted receipts',()=>{
 assert.equal(+leadRetryAt(1,'network',now)-+now,5*60000);
 assert.equal(+leadRetryAt(3,'network',now)-+now,20*60000);
 assert.equal(+leadRetryAt(2,'Meta API rate limit reached',now)-+now,60*60000);
 assert.equal(+leadRetryAt(20,'network',now)-+now,12*3600000);
 assert.equal(receiptFailure(6,'network',now).deadLetter,true);assert.equal(receiptFailure(6,'network',now).nextRetryAt,null);
 assert.equal(receiptFailure(3,'network',now).deadLetter,false);
});
test('historical coverage is contiguous, resumes against a fixed end, and completes only after all slices',()=>{
 let form={},cursor=+now-90*DAY_MS;
 for(let i=0;i<3;i++){
  const window=historicalWindow(form,new Date(+now+i*DAY_MS));
  assert.equal(+window.since,cursor);assert.equal(+window.end,+now);
  const checkpoint=historyProgress(window,2,now);assert.equal(Boolean(checkpoint.recoveryBackfillVersion),i===2);assert.equal(checkpoint.recoveryAttemptState,i===2?'complete':'pending');
  cursor=+window.until;form={...form,...checkpoint};
 }
 assert.equal(cursor,+now);
 const retry=historicalWindow({recoveryCursorAt:new Date(+now-60*DAY_MS),recoveryRangeEnd:now,recoveryWindowMs:reduceWindow(30*DAY_MS)},new Date(+now+DAY_MS));
 assert.equal(+retry.since,+now-60*DAY_MS);assert.equal(+retry.until,+now-45*DAY_MS);assert.equal(reduceWindow(3600000),3600000);
});
test('incremental windows cap catchup and retain exact second boundaries',()=>{
 const since=new Date(+now-9*DAY_MS),window=incrementalWindow(since,now);
 assert.equal(+window.until,+since+3*DAY_MS);
 assert.deepEqual(metaTimeFilters(window.since,window.until),[{field:'time_created',operator:'GREATER_THAN',value:+since/1000-1},{field:'time_created',operator:'LESS_THAN',value:+window.until/1000}]);
 assert.equal(+incrementalWindow(new Date(+now-3600000),now).until,+now);
});
test('only confirmed newly created forms can skip historical scans; fresh page metadata avoids discovery',()=>{
 const from=new Date(+now-3*DAY_MS);
 assert.equal(initialScanCoversForm({autoDiscoveredAt:now,providerCreatedAt:new Date(+now-DAY_MS)},from,now),true);
 for(const providerCreatedAt of [null,'bogus',new Date(+now-4*DAY_MS),new Date(+now+DAY_MS)])assert.equal(initialScanCoversForm({autoDiscoveredAt:now,providerCreatedAt},from,now),false);
 assert.equal(pageDiscoveryDue({lastFormDiscoveryAt:now},now),false);assert.equal(pageDiscoveryDue({lastFormDiscoveryAt:new Date(+now-20*3600000)},now),true);
});
test('disabled or leased forms are not scheduled',()=>{
 const c={provider:'meta',status:'connected',accessToken:'encrypted',pollIntervalMinutes:5,pages:[{pageId:'p',enabled:true,pageAccessToken:'encrypted',forms:[{formId:'active',enabled:true},{formId:'disabled',enabled:false},{formId:'leased',enabled:true,syncLeaseUntil:new Date(+now+1)}]}]};
 assert.deepEqual(dueLeadForms([c],now).map(({f})=>f.formId),['active']);
});
test('field fallback is narrowly restricted to unsupported fields, not auth or throttling errors',()=>{
 assert.equal(narrowMetaFieldError(400,{error:{code:100,message:'Tried accessing nonexisting field'}}),true);
 assert.equal(narrowMetaFieldError(400,{error:{code:190,message:'unknown field'}}),false);
 assert.equal(narrowMetaFieldError(429,{error:{code:100,message:'unknown field'}}),false);
 assert.equal(narrowMetaFieldError(400,{error:{code:100,message:'Invalid parameter'}}),false);
});
