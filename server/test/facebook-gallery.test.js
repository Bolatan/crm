import {test} from 'node:test';
import assert from 'node:assert/strict';
import {galleryError,attachedMedia,publicAssetMatches} from '../src/oik/socialMediaUpload.js';
import {publishFacebookPost} from '../src/services/facebookPublishing.js';
const page={pageId:'12',pageName:'Example'};
const first={assetId:'11111111-1111-4111-8111-111111111111',storage:'mongodb',sha256:'hash-one'};
const second={assetId:'22222222-2222-4222-8222-222222222222',storage:'mongodb',sha256:'hash-two'};
const gallery=[first,second];
const post={targets:{facebook:'12'},mediaType:'image',content:'Property photos',mediaUrls:['https://example.com/a.jpg','https://example.com/b.jpg']};
test('gallery accepts distinct photos only for Facebook and rejects competing media',()=>{
 assert.equal(galleryError('facebook','image',undefined,undefined,gallery),null);
 for(const args of [['instagram','image',null,null,gallery],['facebook','video',null,null,gallery],['facebook','image','https://example.com',null,gallery],['facebook','image',null,first,gallery],['facebook','image',null,null,[first,first]],['facebook','image',null,null,[first]],['facebook','image',null,null,Array(11).fill(first)]])assert.ok(galleryError(...args));
 assert.deepEqual(attachedMedia({mediaAsset:first}),[first]);
});
test('only bound approved gallery members can be fetched by provider',()=>{
 const rec={id:'post',kind:'marketing_item',status:'publishing',details:{channel:'facebook',approvalReference:'ref',reviewerId:'reviewer',socialPublication:{mediaType:'image',destination:{key:'page'},mediaAssets:gallery}}};
 const asset={id:second.assetId,status:'bound',postId:'post',sha256:second.sha256,mediaType:'image',platform:'facebook',destination:'page'};
 assert.equal(publicAssetMatches(asset,rec),true);
 assert.equal(publicAssetMatches({...asset,sha256:'different'},rec),false);
 assert.equal(publicAssetMatches({...asset,id:'other'},rec),false);
 assert.equal(publicAssetMatches(asset,{...rec,status:'submitted'}),false);
});
test('stages photos, then publishes exactly one ordered feed post',async()=>{
 const calls=[];const result=await publishFacebookPost(post,page,'fake','v27.0',async(url,init)=>{
  calls.push({url,body:init.body});
  return {ok:true,json:async()=>({id:calls.length===3?'12_456':String(100+calls.length)})};
 });
 assert.equal(calls.length,3);
 for(const c of calls.slice(0,2)){assert.ok(c.url.endsWith('/12/photos'));assert.equal(c.body.get('published'),'false');assert.equal(c.body.get('temporary'),'true');}
 assert.ok(calls[2].url.endsWith('/12/feed'));assert.equal(calls[2].body.get('message'),post.content);
 assert.deepEqual(JSON.parse(calls[2].body.get('attached_media[0]')),{media_fbid:'101'});
 assert.deepEqual(JSON.parse(calls[2].body.get('attached_media[1]')),{media_fbid:'102'});
 assert.equal(result.id,'12_456');assert.equal(result.photoCount,2);
});
test('failed stage does not publish a partial gallery; invalid attachments never call Meta',async()=>{
 let calls=0;
 await assert.rejects(publishFacebookPost(post,page,'fake','v27.0',async()=>{calls++;return {ok:calls===1,json:async()=>({id:'101'})};}),/upload was not confirmed/);
 assert.equal(calls,2);
 await assert.rejects(publishFacebookPost({...post,mediaType:'video'},page,'fake','v27.0',async()=>{calls++;}),/Invalid/);assert.equal(calls,2);
});
