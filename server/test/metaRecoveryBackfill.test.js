import {test} from 'node:test';
import assert from 'node:assert/strict';
import {META_INTEREST_RECOVERY_VERSION,scheduledLeadSyncDays,recoveryBackfillCheckpoint,dueLeadForms} from '../src/oik/socialLeadRules.js';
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
