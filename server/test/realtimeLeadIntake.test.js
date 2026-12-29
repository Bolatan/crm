import test from 'node:test';
import assert from 'node:assert/strict';
import {watDayStart,leadSyncSince,processLeadBatch,metaWebhookEvents} from '../src/oik/realtimeLeadRules.js';
import {publicConnector,mergeDiscoveredPages} from '../src/oik/socialConnectionRules.js';
import {recoveryFailureReason} from '../src/oik/socialLeadRules.js';

test('today is measured from midnight Lagos independently of the previous poll cursor',()=>{
 const now=new Date('2026-12-29T08:00:00Z'),form={lastSyncedAt:'2026-12-29T06:00:00Z'};
 assert.equal(watDayStart(now).toISOString(),'2026-12-28T23:00:00.000Z');
 assert.equal(leadSyncSince(form,{now,today:true}).toISOString(),'2026-12-28T23:00:00.000Z');
 assert.equal(leadSyncSince(form,{now}).toISOString(),'2026-12-29T05:55:00.000Z');
 assert.equal(leadSyncSince(form,{now,days:1}).toISOString(),'2026-12-28T08:00:00.000Z');
 assert.equal(watDayStart(new Date('2026-12-29T23:00:00Z')).toISOString(),'2026-12-29T23:00:00.000Z');
});
test('all signed-batch events, not only the first, are processed with bounded concurrency',async()=>{
 let active=0,peak=0;
 const seen=[];
 const counts=await processLeadBatch([1,2,3,4,5,6,7],async value=>{
  active++;peak=Math.max(peak,active);seen.push(value);
  await new Promise(resolve=>setImmediate(resolve));active--;
  return value===3?'duplicate':value===5?'failed':'created';
 },{deadline:1000,clock:()=>0,concurrency:3});
 assert.deepEqual(seen.sort((a,b)=>a-b),[1,2,3,4,5,6,7]);
 assert.equal(peak,3);
 assert.deepEqual(counts,{created:5,duplicate:1,failed:1,queued:0});
});
test('deadline leaves unstarted events queued and waits for in-flight work',async()=>{
 let clock=0;
 const counts=await processLeadBatch([1,2,3,4,5],async()=>{
  clock=100;await new Promise(resolve=>setImmediate(resolve));return 'created';
 },{deadline:10,clock:()=>clock,concurrency:3});
 assert.deepEqual(counts,{created:1,duplicate:0,failed:0,queued:4});
});
test('an individual failure does not discard other queued lead receipts',async()=>{
 const counts=await processLeadBatch([1,2,3],async e=>{if(e===2)throw Error('temporary database failure');return 'created';},{deadline:1000,clock:()=>0});
 assert.deepEqual(counts,{created:2,duplicate:0,failed:0,queued:1});
});
test('Meta parses each signed lead notification and uses entry page ID only if missing from value',()=>{
 const evt=(id,page)=>({field:'leadgen',value:{leadgen_id:id,form_id:'form',...(page?{page_id:page}:{})}});
 const notifications=metaWebhookEvents({entry:[{id:'page',changes:[evt('a'),evt('b','page'),evt('c','other'),null,{field:'feed',value:{}}]}]});
 assert.deepEqual(notifications.map(({externalId,pageId,formId})=>({externalId,pageId,formId})),[
  {externalId:'a',pageId:'page',formId:'form'},{externalId:'b',pageId:'page',formId:'form'}]);
 assert.deepEqual(metaWebhookEvents({entry:{}}),[]);
});
test('connector diagnostics expose timestamps and sanitized sync errors, not credentials',()=>{
 const now=new Date('2026-12-29T08:00:00Z');
 const connector={_id:'id',provider:'meta',status:'connected',accessToken:'secret-token',lastWebhookAt:now,lastUnmatchedWebhookAt:now,pages:[{pageId:'p',enabled:true,pageAccessToken:'secret-page-token',forms:[{formId:'f',enabled:true,lastAttemptAt:now,lastSyncError:'Provider network request failed'}]}]};
 const published=publicConnector(connector,+now);
 assert.equal(published.lastWebhookAt,now);
 assert.equal(published.lastUnmatchedWebhookAt,now);
 assert.equal(published.pages[0].forms[0].lastSyncError,'Provider network request failed');
 assert.doesNotMatch(JSON.stringify(published),/secret-(?:page-)?token/);
 const merged=mergeDiscoveredPages(connector.pages,[{pageId:'p',pageAccessToken:'new',forms:[{formId:'f'}]}],s=>'enc:'+s);
 assert.equal(merged[0].forms[0].lastSyncError,'Provider network request failed');
 assert.equal(recoveryFailureReason(Object.assign(Error('Graph API 400: confidential raw data'),{providerCode:190})),'Meta access token rejected or expired');
});
