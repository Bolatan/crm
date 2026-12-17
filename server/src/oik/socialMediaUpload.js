import {createHash,createHmac,randomUUID} from 'node:crypto';

const MiB=1024*1024;
export const MEDIA_LIMITS={image:8*MiB,video:50*MiB};
export function mediaTypes(platform){
 return platform==='facebook'?['none','image','video']:platform==='instagram'?['image','video']:platform==='tiktok'?['video']:['none'];
}
export function mediaError(platform,type,url,content=''){
 if(!mediaTypes(platform).includes(type))return platform==='linkedin'?'The existing LinkedIn connector supports text only':platform==='whatsapp'?'WhatsApp uses approved templates rather than free-form media':platform==='tiktok'?'TikTok requires a video':'Choose an image or video for Instagram';
 if(url){try{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password)throw Error();}catch{return 'Use a public HTTPS media URL';}}
 if(type!=='none'&&!url)return 'Upload a file or enter a public HTTPS media URL';
 if(['linkedin','whatsapp'].includes(platform)&&url)return 'This destination does not support free-form media or links in the current connector';
 if(platform==='tiktok'&&content.length>2200)return 'TikTok captions must be 2,200 characters or fewer';
 return null;
}
export function cloudinaryConfig(env=process.env){
 const cloud=env.CLOUDINARY_CLOUD_NAME?.trim(),key=env.CLOUDINARY_API_KEY?.trim(),secret=env.CLOUDINARY_API_SECRET?.trim();
 return cloud&&/^[a-zA-Z0-9_-]+$/.test(cloud)&&key&&secret?{cloud,key,secret}:null;
}
export function allowedFormats(platform,type){
 return type==='video'?['mp4']:type==='image'?(platform==='instagram'?['jpg','jpeg']:['jpg','jpeg','png']):[];
}
const ownerPrefix=(owner,config)=>'oik-social/'+createHmac('sha256',config.secret).update(String(owner)).digest('hex').slice(0,24)+'/';
export function uploadSignature(config,owner,platform,type,now=Date.now(),id=randomUUID()){
 if(!mediaTypes(platform).includes(type)||!MEDIA_LIMITS[type])throw Error('Unsupported media type');
 const params={allowed_formats:allowedFormats(platform,type).join(','),overwrite:'false',public_id:ownerPrefix(owner,config)+id,timestamp:String(Math.floor(now/1000)),type:'upload'};
 const payload=Object.keys(params).sort().map(k=>k+'='+params[k]).join('&');
 return {url:'https://api.cloudinary.com/v1_1/'+config.cloud+'/'+type+'/upload',apiKey:config.key,params,signature:createHash('sha256').update(payload+config.secret).digest('hex'),maxBytes:MEDIA_LIMITS[type]};
}
export function verifiedAsset(config,asset,expected,owner){
 if(!asset||asset.asset_id!==expected.assetId||asset.resource_type!==expected.type||asset.type!=='upload'||!Number.isSafeInteger(asset.version)||asset.version!==expected.version||
  typeof asset.public_id!=='string'||!asset.public_id.startsWith(ownerPrefix(owner,config))||
  !allowedFormats(expected.platform,expected.type).includes(asset.format)||!Number.isSafeInteger(asset.bytes)||asset.bytes<=0||asset.bytes>MEDIA_LIMITS[expected.type]||
  !Number.isFinite(asset.width)||asset.width<=0||!Number.isFinite(asset.height)||asset.height<=0||
  (expected.type==='video'&&asset.duration!==undefined&&(!Number.isFinite(asset.duration)||asset.duration<=0)))return null;
 const canonical='https://res.cloudinary.com/'+config.cloud+'/'+expected.type+'/upload/v'+asset.version+'/'+asset.public_id+'.'+asset.format;
 if(asset.secure_url!==canonical||(expected.url&&expected.url!==canonical))return null;
 return {assetId:asset.asset_id,version:asset.version,url:canonical,type:asset.resource_type,owner:String(owner)};
}
export async function lookupAsset(config,expected,owner,fetcher=fetch){
 if(!config||!expected||!(/^[a-f0-9]{32}$/i.test(expected.assetId||'')))return null;
 const response=await fetcher('https://api.cloudinary.com/v1_1/'+config.cloud+'/resources/'+expected.assetId,{headers:{Authorization:'Basic '+Buffer.from(config.key+':'+config.secret).toString('base64')},redirect:'error',signal:AbortSignal.timeout(8000)});
 if(response.status===404)return null;
 if(!response.ok)throw Error('Media verification service unavailable');
 return verifiedAsset(config,await response.json(),expected,owner);
}
