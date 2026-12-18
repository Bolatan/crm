import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {OikSocialMedia,OikSocialMediaChunk} from './socialMediaModels.js';
import {OikConfig,audit} from './models.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import {allowed,load,fail} from './access.js';
import {runInTransaction} from '../services/tx.js';
import {connectDB} from '../db.js';
import {enabled} from './policy.js';
import {accountOrigin} from './onboarding.js';
import {MEDIA_CHUNK_BYTES,validMediaId,validPublicToken,validUpload,chunkLength,decodeMediaChunk,matchesMediaMagic,mediaRange,chunkSlices,mediaPreviewPath,publicMediaUrl,publicAssetMatches,attachedMedia,galleryError} from './socialMediaUpload.js';
const DAY=86400000;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const chunkKey=(id,index)=>id+':'+index;
const draftQuery=(id,owner)=>({_id:id,owner:String(owner),status:{$in:['uploading','ready']},expiresAt:{$gt:new Date()}});
const meta=asset=>({storage:'mongodb',assetId:asset.id,sha256:asset.sha256,size:asset.size,mime:asset.mime});
async function readChunk(id,index,session=null){
 const chunk=await OikSocialMediaChunk.findById(chunkKey(id,index)).session(session);
 return chunk?.bytes||null;
}
async function atomic(fn){
 let result;await runInTransaction(async session=>{result=await fn(session);});return result;
}
export async function startMedia(req,d,v){
 await allowed(req,'marketing_item','create');
 if(!validUpload(d.platform,v.mediaType,v.mime,v.size))fail(422,'File format or size is not supported for this destination');
 const day=new Date().toISOString().slice(0,10),prefix='capture:social-upload:'+req.user.id+':'+day;
 return atomic(async session=>{
  let count,bytes;
  try{
   count=await OikConfig.findOneAndUpdate({key:prefix+':count'},{$inc:{value:1}},{upsert:true,new:true,session});
   bytes=await OikConfig.findOneAndUpdate({key:prefix+':bytes'},{$inc:{value:v.size}},{upsert:true,new:true,session});
  }catch(e){if(e?.code===11000)fail(429,'Retry upload authorization');throw e;}
  if(count.value>20||bytes.value>250*1024*1024)fail(429,'Daily media upload limit reached (20 files or 250 MB per user)');
  const [asset]=await OikSocialMedia.create([{_id:randomUUID(),owner:String(req.user.id),platform:d.platform,destination:d.key,mediaType:v.mediaType,mime:v.mime,size:v.size,chunkCount:Math.ceil(v.size/MEDIA_CHUNK_BYTES),publicToken:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+DAY)}],{session});
  await audit(req,'social_media_upload_started','marketing_item',null,{after:{assetId:asset.id,mediaType:v.mediaType,size:v.size}},session);
  return {assetId:asset.id,chunkBytes:MEDIA_CHUNK_BYTES,chunkCount:asset.chunkCount};
 });
}
export async function appendMedia(req,id,index,data){
 await allowed(req,'marketing_item','create');if(!validMediaId(id))fail(404,'Media not found');
 return atomic(async session=>{
  const asset=await OikSocialMedia.findOne(draftQuery(id,req.user.id)).session(session);
  if(!asset)fail(404,'Media upload not available');
  const bytes=decodeMediaChunk(data,chunkLength(asset.size,index));if(!bytes)fail(422,'Invalid media chunk length or encoding');
  if(index===0&&!matchesMediaMagic(asset.mime,bytes))fail(422,'File contents do not match the selected media format');
  if(index<asset.nextIndex){
   const existing=await readChunk(id,index,session);
   if(!existing||sha(existing)!==sha(bytes))fail(409,'Chunk already exists with different contents');
   return {nextIndex:asset.nextIndex};
  }
  if(asset.status!=='uploading'||index!==asset.nextIndex)fail(409,'Upload chunks sequentially');
  const update=await OikSocialMedia.updateOne({_id:id,status:'uploading',nextIndex:index},{$inc:{nextIndex:1}},{session});
  if(!update.modifiedCount)fail(409,'Upload changed; retry this chunk');
  await OikSocialMediaChunk.create([{_id:chunkKey(id,index),assetId:id,index,bytes}],{session});
  return {nextIndex:index+1};
 });
}
export async function finishMedia(req,id){
 await allowed(req,'marketing_item','create');if(!validMediaId(id))fail(404,'Media not found');
 const asset=await OikSocialMedia.findOne(draftQuery(id,req.user.id));
 if(!asset)fail(404,'Media upload not available');
 if(asset.nextIndex!==asset.chunkCount)fail(409,'Upload all chunks before submitting');
 if(asset.status==='ready')return {...meta(asset),previewUrl:mediaPreviewPath(id)};
 const hash=createHash('sha256');
 for(let i=0;i<asset.chunkCount;i++){
  const bytes=await readChunk(id,i);
  if(!bytes||bytes.length!==chunkLength(asset.size,i))fail(409,'Media chunk missing or invalid');
  if(i===0&&!matchesMediaMagic(asset.mime,bytes))fail(422,'Invalid media format');
  hash.update(bytes);
 }
 const digest=hash.digest('hex');
 return atomic(async session=>{
  const updated=await OikSocialMedia.findOneAndUpdate({...draftQuery(id,req.user.id),status:'uploading',nextIndex:asset.chunkCount},{$set:{status:'ready',sha256:digest}},{new:true,session});
  if(!updated)fail(409,'Upload changed; try again');
  await audit(req,'social_media_upload_completed','marketing_item',null,{after:meta(updated)},session);
  return {...meta(updated),previewUrl:mediaPreviewPath(id)};
 });
}
export async function readyMedia(req,id,d,type,session){
 const asset=await OikSocialMedia.findOne({...draftQuery(id,req.user.id),status:'ready',destination:d.key,platform:d.platform,mediaType:type}).session(session);
 if(!asset||!asset.sha256||asset.nextIndex!==asset.chunkCount)fail(422,'Upload a complete media file for the chosen destination');
 return meta(asset);
}
export async function bindMedia(req,id,postId,session){
 const updated=await OikSocialMedia.updateOne({...draftQuery(id,req.user.id),status:'ready'},{$set:{status:'bound',postId:String(postId)},$unset:{expiresAt:1}},{session});
 if(!updated.modifiedCount)fail(409,'Media already attached or expired; upload again');
}
export async function approvedMedia(doc,session=null){
 const s=doc.details.socialPublication,attachments=attachedMedia(s);
 if(s.mediaAssets!==undefined&&galleryError(doc.details.channel,s.mediaType,null,s.mediaAsset,s.mediaAssets))fail(409,'Approved photo gallery is invalid');
 if(!attachments.length)fail(409,'This legacy attachment is not stored in MongoDB. Upload it again and submit a new approval.');
 const urls=[];
 for(const a of attachments){
  if(!a||a.storage!=='mongodb'||!validMediaId(a.assetId))fail(409,'Approved media is not stored in MongoDB');
  const asset=await OikSocialMedia.findOne({_id:a.assetId,status:'bound',postId:doc.id,sha256:a.sha256,platform:doc.details.channel,destination:s.destination.key,mediaType:s.mediaType,size:a.size,mime:a.mime}).select('+publicToken').session(session);
  if(!asset||asset.nextIndex!==asset.chunkCount)fail(409,'Approved media is unavailable');
  urls.push(publicMediaUrl(accountOrigin(),asset.publicToken,asset.mime));
 }
 return s.mediaAssets?urls:urls[0];
}
export async function previewMedia(req,res){
 const id=req.params.id;if(!validMediaId(id))return res.sendStatus(404);
 const asset=await OikSocialMedia.findById(id);
 if(!asset||asset.status==='uploading')return res.sendStatus(404);
 if(asset.status==='bound'){
  const row=await load(req,'marketing_item',asset.postId);
  const a=attachedMedia(row.details?.socialPublication).find(a=>a.assetId===id);
  if(a?.storage!=='mongodb'||a.sha256!==asset.sha256)return res.sendStatus(404);
 }else{
  await allowed(req,'marketing_item','create');
  if(asset.owner!==String(req.user.id)||asset.expiresAt<=new Date())return res.sendStatus(404);
 }
 return serveMedia(req,res,asset,false);
}
export async function publicMedia(req,res){
 if(!enabled())return res.sendStatus(404);
 const match=/^([a-f0-9]{64})\.(jpg|png|mp4)$/.exec(req.params.file||'');
 if(!match||!validPublicToken(match[1]))return res.sendStatus(404);
 await connectDB();
 const asset=await OikSocialMedia.findOne({publicToken:match[1],status:'bound'});
 if(!asset||!asset.postId||({'jpg':'image/jpeg','png':'image/png','mp4':'video/mp4'})[match[2]]!==asset.mime)return res.sendStatus(404);
 const record=await EnterpriseRecord.findOne({_id:asset.postId,kind:'marketing_item',deletedAt:null});
 if(!publicAssetMatches(asset,record))return res.sendStatus(404);
 return serveMedia(req,res,asset,true);
}
async function serveMedia(req,res,asset,isPublic){
 const range=mediaRange(req.get('range'),asset.size);
 res.set({'Accept-Ranges':'bytes','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
 if(!range)return res.status(416).set('Content-Range','bytes */'+asset.size).end();
 res.set({'Content-Type':asset.mime,'Content-Length':String(range.end-range.start+1),'Content-Disposition':'inline',...(isPublic?{'Cross-Origin-Resource-Policy':'cross-origin'}:{})});
 if(range.partial)res.status(206).set('Content-Range','bytes '+range.start+'-'+range.end+'/'+asset.size);
 if(req.method==='HEAD')return res.end();
 async function* bytes(){
  for(const slice of chunkSlices(range)){
   const data=await readChunk(asset.id,slice.index);
   if(!data||data.length!==chunkLength(asset.size,slice.index))throw Error('Stored media chunk missing');
   yield data.subarray(slice.from,slice.to);
  }
 }
 try{await pipeline(Readable.from(bytes()),res);}catch{if(!res.destroyed)res.destroy();}
}
export async function cleanupDraftMedia(now=new Date()){
 const rows=await OikSocialMedia.find({status:{$in:['uploading','ready']},expiresAt:{$lte:now}}).select('_id').limit(100);
 let removed=0;
 for(const row of rows)await atomic(async session=>{
  const deleted=await OikSocialMedia.deleteOne({_id:row.id,status:{$in:['uploading','ready']},expiresAt:{$lte:now}},{session});
  if(deleted.deletedCount){await OikSocialMediaChunk.deleteMany({assetId:row.id},{session});removed++;}
 });
 return removed;
}
