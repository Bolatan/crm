import {test} from 'node:test';
import assert from 'node:assert/strict';
import {facebookPageChoices,resolveFacebookPage,publishFacebookPost} from '../src/services/facebookPublishing.js';
const p=(id,name,extra={})=>({pageId:id,pageName:name,enabled:true,pageAccessToken:'secret-'+id,...extra});
const c=(pages,extra={})=>({provider:'meta',status:'connected',accountName:'Meta account',pages,...extra});
const connectors=[c([p('123','Tech Trends'),p('456','Unavailable',{enabled:false}),p('789','No token',{pageAccessToken:null})]),c([p('123','Old duplicate'),p('987','opensource Networks')],{status:'expiring'}),c([p('555','Revoked')],{status:'revoked'}),c([p('666','Other provider')],{provider:'linkedin'})];
test('selector returns enabled token-bearing Pages across connected Meta accounts, without credentials',()=>{
 const choices=facebookPageChoices(connectors);
 assert.deepEqual(choices.map(x=>x.id).sort(),['123','987']);
 assert.equal(choices.find(x=>x.id==='123').name,'Tech Trends');
 assert.ok(!JSON.stringify(choices).includes('secret-'));
});
test('selected page resolves across different connectors, not first enabled page',()=>{
 assert.equal(resolveFacebookPage(connectors,'987').pageName,'opensource Networks');
 assert.equal(resolveFacebookPage(connectors,'123').pageName,'Tech Trends');
 for(const id of [undefined,'','456','789','555','666','999','123/feed'])assert.throws(()=>resolveFacebookPage(connectors,id),/Facebook Page/);
});
test('Facebook text, link, image and video publish only to the saved destination',async()=>{
 const page=resolveFacebookPage(connectors,'987');
 for(const [mediaType,mediaUrl,endpoint] of [['none',null,'feed'],['none','https://example.test/page','feed'],['image','https://example.test/photo.png','photos'],['video','https://example.test/video.mp4','videos']]){
  const calls=[];
  const result=await publishFacebookPost({targets:{facebook:'987'},content:'Test message',mediaType,mediaUrl},page,'page-token','v27.0',async(url,opts)=>{calls.push({url,opts});return {ok:true,json:async()=>({id:'post123'})};});
  assert.equal(calls.length,1);assert.equal(calls[0].url,'https://graph.facebook.com/v27.0/987/'+endpoint);assert.equal(calls[0].opts.body.get('access_token'),'page-token');
  assert.deepEqual(result,{id:'post123',pageId:'987',pageName:'opensource Networks'});
 }
});
test('missing or mismatched target and missing token cannot send a request',async()=>{
 const page=resolveFacebookPage(connectors,'987'),send=async()=>{throw Error('unexpected request');};
 await assert.rejects(publishFacebookPost({targets:{facebook:'123'}},page,'token','v27.0',send),/unavailable/);
 await assert.rejects(publishFacebookPost({targets:{}},page,'token','v27.0',send),/unavailable/);
 await assert.rejects(publishFacebookPost({targets:{facebook:'987'}},page,null,'v27.0',send),/unavailable/);
});
