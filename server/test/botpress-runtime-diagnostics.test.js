import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverRuntimePage,discoveryParams,testRuntimeSource,validIntegration,runtimeError} from '../src/services/botpressRuntimeDiagnostics.js';
import {historyParams} from '../src/services/botpressChatUtils.js';
import {DomainError} from '../src/services/domainError.js';
test('discovery uses documented unfiltered pagination and returns only counts and names',async()=>{
 const calls=[];
 const d=await discoverRuntimePage(async(path,params)=>{calls.push([path,params]);return {conversations:[
 {id:'customer-1',integration:'native-webchat',channel:'web',tags:{secret:'private'}},
 {id:'customer-2',integration:'native-webchat',channel:'widget'},
 {id:'customer-3',integration:'native-webchat',channel:'web'},
 {id:'customer-4',integration:'other',channel:'inbox'},
 {id:'customer-5',tags:{secret:'private'}}
 ],meta:{nextToken:'page2'}};},'page1');
 assert.deepEqual(calls,[['conversations',{sortField:'updatedAt',sortDirection:'desc',nextToken:'page1'}]]);
 assert.deepEqual(d,{integrations:[{name:'native-webchat',count:3,channels:['web','widget']},{name:'other',count:1,channels:['inbox']}],conversationCount:5,unknownCount:1,nextToken:'page2'});
 assert.ok(!JSON.stringify(d).includes('customer-'));assert.ok(!JSON.stringify(d).includes('private'));
});
test('empty unfiltered page and missing schema are distinct',async()=>{
 assert.deepEqual(await discoverRuntimePage(async()=>({conversations:[],meta:{}})),{integrations:[],conversationCount:0,unknownCount:0,nextToken:null});
 await assert.rejects(discoverRuntimePage(async()=>({unexpected:[]})),/Unexpected Runtime/);
 assert.deepEqual(discoveryParams(),{sortField:'updatedAt',sortDirection:'desc'});
});
test('probe requires exact integration metadata and does not query a mismatched conversation',async()=>{
 let calls=0;const d=await testRuntimeSource(async()=>{calls++;return {conversations:[{id:'x',integration:'other'}],meta:{}};},'webchat');
 assert.equal(d.status,'unverified');assert.equal(d.messagesEndpointVerified,false);assert.equal(calls,1);
});
test('probe queries documented message endpoint only after matching source',async()=>{
 const calls=[];const d=await testRuntimeSource(async(path,params)=>{calls.push([path,params]);return path==='conversations'?{conversations:[{id:'sample',integration:'native'}],meta:{}}:{messages:[{id:'m',payload:{text:'private'}}]};},'native');
 assert.deepEqual(calls,[['conversations',{sortField:'updatedAt',sortDirection:'desc',integrationName:'native'}],['messages',{conversationId:'sample'}]]);
 assert.equal(d.status,'ok');assert.equal(d.sampleMessageCount,1);assert.equal(d.messagesEndpointVerified,true);assert.ok(!JSON.stringify(d).includes('private'));
});
test('empty result and upstream authorization failures have different outcomes',async()=>{
 const empty=await testRuntimeSource(async()=>({conversations:[],meta:{}}),'webchat');assert.equal(empty.status,'empty');
 const denied=await testRuntimeSource(async()=>{throw new DomainError(502,'provider',{providerStatus:403});},'webchat');
 assert.equal(denied.status,'error');assert.equal(denied.upstreamStatus,403);assert.match(denied.message,/Access denied/);
 const rejected=await testRuntimeSource(async(path)=>{if(path==='messages')throw new DomainError(502,'provider',{providerStatus:401});return {conversations:[{id:'x',integration:'webchat'}],meta:{}};},'webchat');
 assert.equal(rejected.stage,'messages');assert.equal(rejected.messagesEndpointVerified,false);
 assert.match(runtimeError(new DomainError(502,'provider',{providerStatus:429})).message,/rate limit/);
});
test('selected source overrides environment filter without changing cursor semantics',()=>{
 assert.deepEqual(historyParams('x',{BOTPRESS_HISTORY_INTEGRATION:'webchat'},'native'),{integrationName:'native',sortField:'updatedAt',sortDirection:'desc',nextToken:'x'});
 for(const bad of [undefined,'',' webchat','webchat\n','x'.repeat(201)])assert.equal(validIntegration(bad),false);
 assert.equal(validIntegration('custom/integration'),true);
});
