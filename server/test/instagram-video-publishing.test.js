import test from 'node:test';
import assert from 'node:assert/strict';
import {instagramVideo,instagramContinuation} from '../src/services/instagramVideoPublishing.js';
const base={graphVersion:'v27.0',accountId:'123',token:'secret',mediaUrl:'https://example.com/video.mp4',caption:'Text'};
test('creates one video container without prematurely publishing',async()=>{
 let calls=0;
 const result=await instagramVideo(base,async(url,options)=>{calls++;assert.match(url,/\/123\/media$/);assert.equal(options.body.get('media_type'),'REELS');assert.equal(options.body.get('video_url'),base.mediaUrl);return {ok:true,json:async()=>({id:'456'})};});
 assert.deepEqual(result,{containerId:'456',status:'processing'});assert.equal(calls,1);
});
test('ready container publishes once; in-progress and already-published do not dispatch',async()=>{
 for(const [providerStatus,expectedStatus,expectedCalls] of [['IN_PROGRESS','processing',1],['FINISHED','published',2],['PUBLISHED','published',1],['EXPIRED','failed',1],['ERROR','failed',1]]){
  let calls=0;
  const result=await instagramVideo({...base,containerId:'456'},async(url,opts)=>{
   calls++;if(calls===1){assert.match(url,/\/456\?fields=status_code$/);return {ok:true,json:async()=>({status_code:providerStatus})};}
   assert.match(url,/\/123\/media_publish$/);assert.equal(opts.body.get('creation_id'),'456');return {ok:true,json:async()=>({id:'789'})};
  });
  assert.equal(result.status,expectedStatus);assert.equal(calls,expectedCalls);
 }
});
test('continuation limited to known Instagram video container and one-minute cooldown',()=>{
 const timestamp='2026-12-17T10:00:00Z',now=Date.parse(timestamp)+60000;
 assert.equal(instagramContinuation('processing','instagram','video',{containerId:'456'},timestamp,now),null);
 assert.ok(instagramContinuation('processing','instagram','video',{containerId:'456'},timestamp,now-1));
 assert.ok(instagramContinuation('approved','instagram','video',{containerId:'456'},timestamp,now));
 assert.ok(instagramContinuation('processing','tiktok','video',{containerId:'456'},timestamp,now));
});
