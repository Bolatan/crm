const MiB=1024*1024;
export const FACEBOOK_GALLERY_LIMIT=10;
export function galleryError(platform,type,url,single,assets){
 if(assets===undefined)return null;
 if(platform!=='facebook'||type!=='image'||url||single)return 'Multiple attachments are supported only for Facebook photo posts';
 if(!Array.isArray(assets)||assets.length<2||assets.length>FACEBOOK_GALLERY_LIMIT||assets.some(a=>!validMediaId(a?.assetId))||new Set(assets.map(a=>a.assetId.toLowerCase())).size!==assets.length)return 'Choose 2–10 distinct uploaded photos';
 return null;
}
export function attachedMedia(s){
 if(Array.isArray(s?.mediaAssets))return s.mediaAssets;
 return s?.mediaAsset?[s.mediaAsset]:[];
}
export const MEDIA_LIMITS={image:8*MiB,video:50*MiB};
export const MEDIA_CHUNK_BYTES=2*MiB;
export const MAX_CHUNK_BASE64=4*Math.ceil(MEDIA_CHUNK_BYTES/3);
export const MEDIA_PUBLIC_STATES=['publishing','processing','published','delivery_uncertain','accepted'];
export const validMediaId=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
export const validPublicToken=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function mediaTypes(platform){
 return platform==='facebook'?['none','image','video']:platform==='instagram'?['image','video']:platform==='tiktok'?['video']:['none'];
}
export function mediaError(platform,type,url,assetId,content=''){
 if(!mediaTypes(platform).includes(type))return platform==='linkedin'?'The existing LinkedIn connector supports text only':platform==='whatsapp'?'WhatsApp uses approved templates rather than free-form media':platform==='tiktok'?'TikTok requires a video':'Choose an image or video for Instagram';
 if(type!=='none'){
  if(url)return 'Upload the image or video to MongoDB, rather than entering an external URL';
  if(!validMediaId(assetId))return 'Upload an image or video from your device first';
 }else{
  if(assetId)return 'Select the uploaded media type';
  if(url){try{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)throw Error();}catch{return 'Use a public HTTPS web link';}}
  if(['linkedin','whatsapp'].includes(platform)&&url)return 'This destination does not support free-form media or links in the current connector';
 }
 if(platform==='tiktok'&&content.length>2200)return 'TikTok captions must be 2,200 characters or fewer';
 return null;
}
export function allowedMime(platform,type){
 if(!mediaTypes(platform).includes(type))return [];
 return type==='video'?['video/mp4']:type==='image'?(platform==='instagram'?['image/jpeg']:['image/jpeg','image/png']):[];
}
export function validUpload(platform,type,mime,size){
 return allowedMime(platform,type).includes(mime)&&Number.isSafeInteger(size)&&size>0&&size<=MEDIA_LIMITS[type];
}
export function chunkLength(size,index){
 const count=Math.ceil(size/MEDIA_CHUNK_BYTES);
 return Number.isSafeInteger(index)&&index>=0&&index<count?Math.min(MEDIA_CHUNK_BYTES,size-index*MEDIA_CHUNK_BYTES):0;
}
export function decodeMediaChunk(data,expectedLength){
 if(!expectedLength||typeof data!=='string'||data.length!==4*Math.ceil(expectedLength/3)||data.length>MAX_CHUNK_BASE64||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))return null;
 const bytes=Buffer.from(data,'base64');
 return bytes.length===expectedLength&&bytes.toString('base64')===data?bytes:null;
}
export function matchesMediaMagic(mime,bytes){
 if(mime==='image/jpeg')return bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff;
 if(mime==='image/png')return bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 if(mime==='video/mp4')return bytes.length>=12&&bytes.toString('ascii',4,8)==='ftyp'&&bytes.readUInt32BE(0)>=8;
 return false;
}
export function mediaRange(header,size){
 if(!Number.isSafeInteger(size)||size<=0)return null;
 if(header===undefined)return {start:0,end:size-1,partial:false};
 const m=/^bytes=(\d*)-(\d*)$/.exec(header);
 if(!m||(!m[1]&&!m[2]))return null;
 const left=m[1]?Number(m[1]):null,right=m[2]?Number(m[2]):null;
 if((left!==null&&!Number.isSafeInteger(left))||(right!==null&&!Number.isSafeInteger(right)))return null;
 if(left===null){if(!right)return null;return {start:Math.max(0,size-right),end:size-1,partial:true};}
 if(left>=size||(right!==null&&right<left))return null;
 return {start:left,end:Math.min(right??size-1,size-1),partial:true};
}
export function chunkSlices(range){
 const slices=[];
 for(let n=Math.floor(range.start/MEDIA_CHUNK_BYTES);n<=Math.floor(range.end/MEDIA_CHUNK_BYTES);n++){
  const offset=n*MEDIA_CHUNK_BYTES;slices.push({index:n,from:Math.max(0,range.start-offset),to:Math.min(MEDIA_CHUNK_BYTES,range.end-offset+1)});
 }
 return slices;
}
export const mediaPreviewPath=id=>'/backend/v1/oik/social-publishing/media/'+id+'/preview';
export function publicMediaUrl(origin,token,mime){
 if(!validPublicToken(token))throw Error('Invalid media token');
 const ext={'image/jpeg':'jpg','image/png':'png','video/mp4':'mp4'}[mime];if(!ext)throw Error('Unsupported media type');
 return origin+'/backend/v1/oik/public/social-media/'+token+'.'+ext;
}
export function publicAssetMatches(asset,record){
 const s=record?.details?.socialPublication;
 return !!asset&&asset.status==='bound'&&!!record&&record.kind==='marketing_item'&&!record.deletedAt&&MEDIA_PUBLIC_STATES.includes(record.status)&&!!record.details.approvalReference&&!!record.details.reviewerId&&attachedMedia(s).some(a=>a.storage==='mongodb'&&a.assetId===asset.id&&a.sha256===asset.sha256)&&s.mediaType===asset.mediaType&&record.details.channel===asset.platform&&s.destination?.key===asset.destination&&String(asset.postId)===String(record.id);
}
