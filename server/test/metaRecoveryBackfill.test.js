import {test} from 'node:test';
import assert from 'node:assert/strict';
import {META_INTEREST_RECOVERY_VERSION,scheduledLeadSyncDays,recoveryBackfillCheckpoint,dueLeadForms,recoveryStatus,recoveryFailureReason} from '../src/oik/socialLeadRules.js';
import {mergeDiscoveredPages,publicConnector} from '../src/oik/socialConnectionRules.js';
const now=new Date('2026-12-22T00:00:00Z');
const form={formId:'f',enabled:true,lastBackfillAt:new Date('2026-12-21T00:00:00Z')};
const meta={_id:'c',provider:'meta',status:'connected',accessToken:'secret',pollIntervalMinutes:5,pages:[{pageId:'p',pageAccessToken:'secret',enabled:true,forms:[form]}]};
test('legacy backfill dates do not skip the one-time recovery; completed forms return to incremental sync',()=>{
 assert.equal(scheduledLeadSyncDays(meta,form),90);
 assert.equal(scheduledLeadSyncDays(meta,{...form,recoveryBackfillVersion:1}),90);
 assert.equal(scheduledLeadSyncDays(meta,{...form,recoveryBackfillVersion:META_INTEREST_RECOVERY_VERSION}),0);
 assert.equal(scheduledLeadSyncDays({...meta,provider:'linkedin'},form),0);
});
test('only successful full Meta backfill saves a durable checkpoint, including durably queued events',()=>{
 assert.deepEqual(recoveryBackfillCheckpoint(meta,form,90,{failed:0,interestUpdated:3,queued:2},now),{recoveryBackfillVersion:META_INTEREST_RECOVERY_VERSION,recoveryBackfillAt:now,recoveryInterestsRestored:3});
 for(const days of [0,30])assert.deepEqual(recoveryBackfillCheckpoint(meta,form,days,{failed:0},now),{});
 assert.deepEqual(recoveryBackfillCheckpoint(meta,form,90,{failed:1},now),{});
 assert.deepEqual(recoveryBackfillCheckpoint(meta,form,90,{failed:0,incomplete:true},now),{});
 assert.deepEqual(recoveryBackfillCheckpoint(meta,{...form,recoveryBackfillVersion:META_INTEREST_RECOVERY_VERSION},90,{failed:0},now),{});
});
test('due scheduler excludes disabled, expired and recently attempted forms, and retains fair retry order',()=>{
 const older={...form,formId:'older',lastAttemptAt:new Date('2026-12-20')};
 const newer={...form,formId:'newer',lastAttemptAt:new Date('2026-12-21')};
 const recent={...form,formId:'recent',lastAttemptAt:new Date(+now-1000)};
 const connector={...meta,pages:[{...meta.pages[0],forms:[newer,{...form,formId:'disabled',enabled:false},older,recent]}]};
 assert.deepEqual(dueLeadForms([connector,{...meta,status:'expired'}],now).map(x=>x.f.formId),['older','newer']);
});
test('rediscovery preserves completion marker and public status exposes no tokens',()=>{
 const done={...form,recoveryBackfillVersion:META_INTEREST_RECOVERY_VERSION,recoveryBackfillAt:now,recoveryInterestsRestored:5};
 const pages=mergeDiscoveredPages([{...meta.pages[0],forms:[done]}],meta.pages,v=>v);
 assert.equal(pages[0].forms[0].recoveryBackfillVersion,META_INTEREST_RECOVERY_VERSION);
 const pub=publicConnector({...meta,pages});
 assert.equal(pub.pages[0].forms[0].recoveryPending,false);
 assert.equal(pub.pages[0].forms[0].recoveryInterestsRestored,5);
 assert.equal(JSON.stringify(pub).includes('secret'),false);
});


test('diagnostics distinguish pending, running, interrupted, blocked, and recovered forms',()=>{
 const page=meta.pages[0];
 const status=f=>recoveryStatus({...meta,pages:[{...page,forms:[f]}]},page,f,now);
 assert.equal(status(form).recoveryState,'pending');
 assert.equal(+status(form).recoveryNextRetryAt,+new Date('2026-12-23T00:00:00Z'));
 assert.equal(status({...form,recoveryAttemptState:'running',recoveryBackfillAttemptAt:new Date(+now-1000)}).recoveryState,'running');
 const interrupted=status({...form,recoveryAttemptState:'running',recoveryBackfillAttemptAt:new Date(+now-180000),recoveryAttemptCount:2});
 assert.equal(interrupted.recoveryState,'retry');assert.match(interrupted.recoveryLastError,/possible timeout/);assert.equal(interrupted.recoveryAttemptCount,2);
 assert.equal(status({...form,enabled:false}).recoveryNextRetryAt,null);
 assert.equal(status({...form,recoveryBackfillVersion:META_INTEREST_RECOVERY_VERSION}).recoveryState,'complete');
 assert.equal(recoveryStatus({...meta,status:'expired'},page,form,now).recoveryState,'blocked');
});
test('failure diagnostics redact sensitive provider content and retain actionable categories',()=>{
 const error=Object.assign(new Error('Graph poll 400: access_token=secret'),{providerCode:190});
 assert.equal(recoveryFailureReason(error),'Meta access token rejected or expired');
 assert.match(recoveryFailureReason(new Error('Graph poll 429: secret')),/rate limit/);
 assert.match(recoveryFailureReason(new Error('Meta lead pagination limit reached')),/pagination/);
 assert.equal(recoveryFailureReason(new Error('database failure secret')),'Lead recovery processing failed; inspect server logs');
});
test('rediscovery preserves attempt count and error for pending recovery',()=>{
 const pending={...form,recoveryAttemptState:'failed',recoveryAttemptCount:4,recoveryLastError:'Meta API service error',recoveryBackfillAttemptAt:new Date(+now-10000)};
 const pages=mergeDiscoveredPages([{...meta.pages[0],forms:[pending]}],meta.pages,v=>v);
 const pub=publicConnector({...meta,pages},+now).pages[0].forms[0];
 assert.equal(pub.recoveryState,'retry');assert.equal(pub.recoveryAttemptCount,4);assert.equal(pub.recoveryLastError,'Meta API service error');
});
