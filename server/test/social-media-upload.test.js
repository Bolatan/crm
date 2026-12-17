import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mediaTypes,mediaError,cloudinaryConfig,uploadSignature,verifiedAsset,lookupAsset,MEDIA_LIMITS} from '../src/oik/socialMediaUpload.js';
const config={cloud:'example',key:'key',secret:'testsecret'};
const signed=uploadSignature(config,'staff','facebook','image',1700000000000,'fixed-id');
const asset={asset_id:'a'.repeat(32),resource_type:'image',type:'upload',public_id:signed.params.public_id,version:1700000000,format:'jpg',width:100,height:100,bytes:500};
asset.secure_url='https://res.cloudinary.com/example/image/upload/v'+asset.version+'/'+asset.public_id+'.jpg';
const expected={assetId:asset.asset_id,type:'image',version:asset.version,url:asset.secure_url,platform:'facebook'};
test('platform-specific optional media and URL rules',()=>{
 assert.deepEqual(mediaTypes('facebook'),['none','image','video']);
 assert.equal(mediaError('facebook','none',undefined),null);
 assert.equal(mediaError('facebook','image','https://example.com/photo.jpg'),null);
 assert.ok(mediaError('facebook','video',undefined));
 assert.ok(mediaError('instagram','none',undefined));
 assert.ok(mediaError('tiktok','image','https://example.com/photo.jpg'));
 assert.ok(mediaError('tiktok','video','https://example.com/v.mp4','a'.repeat(2201)));
 assert.ok(mediaError('linkedin','image','https://example.com/photo.jpg'));
 assert.ok(mediaError('whatsapp','none','https://example.com/photo.jpg'));
 assert.ok(mediaError('facebook','image','https://user:password@example.com/a.jpg'));
});
test('signature signs only server-selected upload parameters, not secret or unrelated parameters',()=>{
 const input=Object.keys(signed.params).sort().map(k=>k+'='+signed.params[k]).join('&');
 assert.equal(signed.signature,createHash('sha256').update(input+config.secret).digest('hex'));
 assert.equal(signed.params.overwrite,'false');
 assert.equal(signed.params.allowed_formats,'jpg,jpeg,png');
 assert.equal(uploadSignature(config,'staff','instagram','image').params.allowed_formats,'jpg,jpeg');
 assert.equal(uploadSignature(config,'staff','tiktok','video').params.allowed_formats,'mp4');
 assert.equal(JSON.stringify(signed).includes(config.secret),false);
 assert.throws(()=>uploadSignature(config,'staff','linkedin','video'));
 assert.equal(cloudinaryConfig({CLOUDINARY_CLOUD_NAME:'example'}),null);
});
test('verified assets match owner, provider type, format, version, URL and maximum size',()=>{
 assert.equal(verifiedAsset(config,asset,expected,'staff').url,asset.secure_url);
 assert.equal(verifiedAsset(config,asset,expected,'other'),null);
 assert.equal(verifiedAsset(config,{...asset,version:1700000001},expected,'staff'),null);
 assert.equal(verifiedAsset(config,{...asset,bytes:MEDIA_LIMITS.image+1},expected,'staff'),null);
 assert.equal(verifiedAsset(config,{...asset,resource_type:'raw'},expected,'staff'),null);
 assert.equal(verifiedAsset(config,{...asset,secure_url:'https://evil.example/a.jpg'},expected,'staff'),null);
 assert.equal(verifiedAsset(config,{...asset,format:'png'},{...expected,platform:'instagram'},'staff'),null);
});
test('asset lookup uses fixed Cloudinary endpoint; no caller-provided network URL',async()=>{
 let count=0;
 const result=await lookupAsset(config,expected,'staff',async(url,opts)=>{
  count++;assert.equal(url,'https://api.cloudinary.com/v1_1/example/resources/'+asset.asset_id);
  assert.equal(opts.redirect,'error');assert.ok(opts.headers.Authorization.startsWith('Basic '));
  return {ok:true,json:async()=>asset};
 });
 assert.equal(result.assetId,asset.asset_id);assert.equal(count,1);
 assert.equal(await lookupAsset(config,{...expected,assetId:'https://evil.example'},'staff',async()=>{throw Error('not called')}),null);
});
