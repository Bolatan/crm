import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validCallback,stateKey,oauthStateFilter,publicConnector,mergeDiscoveredPages,channelSettings,enabledDestinations} from '../src/oik/socialConnectionRules.js';
test('callback must match provider, exact route, HTTPS and CRM host',()=>{
 const base='https://crm.example.com/backend/v1/connectors/meta/oauth/callback';
 assert.equal(validCallback(base,'meta','crm.example.com'),true);
 for(const bad of [base+'?x=1',base+'#foo',base+'/other',base.replace('https','http'),base.replace('crm.example.com','other.example.com'),base.replace('/meta/','/linkedin/'),'https://user:pass@crm.example.com/backend/v1/connectors/meta/oauth/callback'])assert.equal(validCallback(bad,'meta','crm.example.com'),false);
});
test('opaque state stored as hash and consumed only by matching session and provider before expiry',()=>{
 const state='secret-state';const filter=oauthStateFilter(state,'meta',{id:'user',sid:'session'},new Date('2026-01-01'));
 assert.equal(filter.key,stateKey(state));assert.equal(filter.key.includes(state),false);
 assert.equal(filter['value.provider'],'meta');assert.equal(filter['value.userId'],'user');assert.equal(filter['value.sid'],'session');
 assert.equal(filter['value.expiresAt'].$gt,'2026-01-01T00:00:00.000Z');
});
test('explicit response allowlist never includes token or arbitrary config',()=>{
 const c=publicConnector({_id:'a',provider:'meta',status:'connected',accessToken:'PRIVATE',refreshToken:'PRIVATE',config:{other:'PRIVATE'},pages:[{pageId:'1',pageAccessToken:'PRIVATE'}],tokenExpiresAt:new Date('2020-01-01')});
 assert.equal(c.status,'expired');assert.equal(c.pages[0].hasPageToken,true);assert.equal(JSON.stringify(c).includes('PRIVATE'),false);
});
test('reconnection preserves page/form choices and mapping but uses only newly discovered token',()=>{
 const old=[{pageId:'1',enabled:false,pageAccessToken:'old',forms:[{formId:'f',enabled:false,mappingId:'map'}]}];
 const found=[{pageId:'1',enabled:true,pageAccessToken:'new',forms:[{formId:'f',enabled:true}]}];
 const rows=mergeDiscoveredPages(old,found,x=>'enc:'+x);
 assert.equal(rows[0].enabled,false);assert.equal(rows[0].pageAccessToken,'enc:new');assert.equal(rows[0].forms[0].enabled,false);assert.equal(rows[0].forms[0].mappingId,'map');
 assert.equal(mergeDiscoveredPages(old,[{pageId:'1'}],x=>x)[0].pageAccessToken,null);
});
test('individual channel switches default to enabled and exclude disabled destinations only',()=>{
 const settings=channelSettings({facebook:false,whatsapp:false});
 assert.equal(settings.instagram,true);assert.equal(settings.tiktok,true);
 assert.deepEqual(enabledDestinations([{platform:'facebook'},{platform:'whatsapp'},{platform:'instagram'},{platform:'tiktok'},{platform:'linkedin'}],settings).map(x=>x.platform),['instagram','tiktok','linkedin']);
});
