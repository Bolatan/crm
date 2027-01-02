import {test} from 'node:test';
import assert from 'node:assert/strict';
import {autoFormPage,newMetaForms,pendingInitialSync,discoveryPages,confirmedSubscribe,appWebhookDiagnostic,pageWebhookDiagnostic} from '../src/oik/metaFormDiscoveryRules.js';
import {mergeDiscoveredPages,publicConnector} from '../src/oik/socialConnectionRules.js';
import {leadSyncSince} from '../src/oik/realtimeLeadRules.js';
import {scheduledLeadSyncDays,dueLeadForms} from '../src/oik/socialLeadRules.js';
const now=new Date('2026-12-29T08:00:00Z');
const page=(overrides={})=>({pageId:'123',enabled:true,pageAccessToken:'encrypted',forms:[{formId:'old',enabled:true},{formId:'disabled',enabled:false}],...overrides});
const connector=(p=page(),overrides={})=>({_id:'c',provider:'meta',status:'connected',accessToken:'encrypted',pollIntervalMinutes:5,pages:[p],...overrides});
test('authorized enabled Meta Pages opt in by default, but explicit opt-out and invalid connections win',()=>{
 assert.ok(autoFormPage(connector(),'123',now));
 for(const p of [page({enabled:false}),page({pageAccessToken:null}),page({autoImportNewLeadForms:false})])assert.equal(autoFormPage(connector(p),'123',now),null);
 for(const state of [{status:'disconnected'},{provider:'linkedin'},{accessToken:null},{tokenExpiresAt:new Date(+now-1)}])assert.equal(autoFormPage(connector(page(),state),'123',now),null);
 assert.equal(autoFormPage(connector(),'other',now),null);
});
test('discovery adds only new active unique provider form IDs without overriding disabled forms',()=>{
 const result=newMetaForms(connector(),'123',[{formId:'old'},{formId:'disabled'},{formId:'new',status:'ACTIVE',formName:'Campaign'},{formId:'new'},{formId:'archive',status:'ARCHIVED'},{formId:'invalid ID'}],now);
 assert.equal(result.length,1);assert.equal(result[0].formId,'new');assert.equal(result[0].enabled,true);assert.equal(result[0].formName,'Campaign');
 assert.equal(+result[0].initialSyncFrom,+now-72*3600000);assert.equal(+result[0].autoDiscoveredAt,+now);
 assert.equal(newMetaForms(connector(page({autoImportNewLeadForms:false})),'123',[{formId:'new'}],now).length,0);
});
test('new forms use 72-hour first incremental sync and are prioritized without changing existing cursors',()=>{
 const c=connector();const [f]=newMetaForms(c,'123',[{formId:'new'}],now);c.pages[0].forms.push(f);
 assert.equal(pendingInitialSync(f),true);assert.equal(scheduledLeadSyncDays(c,f),0);assert.equal(+leadSyncSince(f,{now}),+now-72*3600000);
 assert.equal(dueLeadForms([c],now)[0].f.formId,'new');
 assert.equal(+leadSyncSince({...f,lastSyncedAt:new Date(+now-600000)},{now}),+now-900000);
 assert.equal(pendingInitialSync({...f,lastSyncedAt:now}),false);
});
test('daily discovery rotates least recently scanned Pages and excludes opt-outs',()=>{
 const c=connector(page({lastFormDiscoveryAt:now}));c.pages.push(page({pageId:'second'}),page({pageId:'stale',lastFormDiscoveryAt:new Date(+now-21*3600000)}),page({pageId:'paused',autoImportNewLeadForms:false}));
 assert.deepEqual(discoveryPages([c],now).map(({p})=>p.pageId),['second','stale']);
});
test('manual discovery and OAuth reconnect preserve opt-outs, mapping and disabled form tombstones',()=>{
 const p=page({autoImportNewLeadForms:false});const fresh=page({forms:[{formId:'old'},{formId:'new'},{formId:'archived',status:'ARCHIVED'}]});
 let [merged]=mergeDiscoveredPages([p],[fresh],x=>x,{meta:true,now});
 assert.equal(merged.autoImportNewLeadForms,false);assert.equal(merged.forms.find(f=>f.formId==='new').enabled,false);assert.equal(merged.forms.find(f=>f.formId==='disabled').enabled,false);
 [merged]=mergeDiscoveredPages([page()],[fresh],x=>x,{meta:true,now});assert.equal(+merged.forms.find(f=>f.formId==='new').initialSyncFrom,+now-72*3600000);assert.equal(merged.forms.find(f=>f.formId==='archived').enabled,false);
 assert.equal(publicConnector(connector(merged)).pages[0].autoImportNewLeadForms,true);
});
test('app and Page readback require leadgen and an active correct HTTPS callback',()=>{
 const origins=['https://crm.example.com'];const subscription={object:'page',active:true,callback_url:origins[0]+'/backend/webhooks/meta',fields:[{name:'leadgen'}]};
 const check=patch=>appWebhookDiagnostic({data:[{...subscription,...patch}]},origins);
 assert.equal(check({}).state,'configured');assert.equal(check({active:false}).state,'inactive_subscription');assert.equal(check({fields:['messages']}).state,'missing_leadgen_field');
 assert.equal(check({callback_url:'https://other.example.com/backend/webhooks/meta'}).state,'different_callback_host');
 const invalid=check({callback_url:subscription.callback_url+'?secret=private'});assert.equal(invalid.state,'incorrect_callback');assert.equal(invalid.callback.includes('private'),false);
 assert.equal(appWebhookDiagnostic({data:[]},origins).state,'missing_page_subscription');
 assert.equal(pageWebhookDiagnostic({data:[{id:'42',subscribed_fields:['leadgen']}]},'42'),'confirmed');
 assert.equal(pageWebhookDiagnostic({data:[{id:'42',subscribed_fields:['messages']}]},'42'),'missing_leadgen_field');
 assert.equal(pageWebhookDiagnostic({data:[]},'42'),'not_subscribed');
 assert.equal(confirmedSubscribe({success:false}),false);assert.equal(confirmedSubscribe({success:true}),true);assert.equal(confirmedSubscribe({}),false);
});
