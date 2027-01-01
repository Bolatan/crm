import {createHmac,timingSafeEqual} from 'node:crypto';
import {websiteAssetType} from './websiteUnitImportRules.js';
export function validSignature(raw,signature,secret){
 if(!Buffer.isBuffer(raw)||typeof signature!=='string'||! /^[a-f0-9]{64}$/.test(signature)||!secret||secret.length<32)return false;
 return timingSafeEqual(Buffer.from(signature,'hex'),createHmac('sha256',secret).update(raw).digest());
}
const trim=(v,n)=>typeof v==='string'?v.trim().slice(0,n):undefined;
const num=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:undefined;
const roomCount=v=>Number.isInteger(v)&&v>=0&&v<=1000?v:undefined;
const enumOf=(v,choices)=>choices.includes(v)?v:undefined;
export const validSourceId=v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
function link(v){
 if(typeof v!=='string'||v.length>2200)return undefined;
 try{const u=new URL(v);if(u.protocol==='https:'&&!u.username&&!u.password)return u.href;}catch{}
}
export const VARIANT_SYNC_VERSION=2;
function normalizeVariants(value,version){
 if(!Array.isArray(value)||value.length===1||value.length>20)return null;
 const variants=[];
 for(let i=0;i<value.length;i++){
  const v=value[i];
  if(!v||typeof v!=='object'||Array.isArray(v)||v.optionNumber!==i+1||!Number.isSafeInteger(v.priceMinor)||v.priceMinor<0)return null;
  for(const key of ['bedrooms','bathrooms','parkingSpaces','bqRooms'])if(v[key]!=null&&roomCount(v[key])===undefined)return null;
  if(v.areaSqm!=null&&num(v.areaSqm)===undefined)return null;
  for(const key of ['priceLabel','description'])if(v[key]!=null&&typeof v[key]!=='string')return null;
  const availabilityStatus=enumOf(v.availabilityStatus,['available','not available']);
  if(version===VARIANT_SYNC_VERSION&&!availabilityStatus)return null;
  variants.push({optionNumber:i+1,...(version===VARIANT_SYNC_VERSION?{availabilityStatus}:{}),priceMinor:v.priceMinor,priceLabel:trim(v.priceLabel,100),description:trim(v.description,6000),
   bedrooms:roomCount(v.bedrooms),bqRooms:roomCount(v.bqRooms),bathrooms:roomCount(v.bathrooms),parkingSpaces:roomCount(v.parkingSpaces),areaSqm:num(v.areaSqm)});
 }
 return variants;
}
export function normalizeWebsiteProperty(body){
 if(!body||!validSourceId(body.sourceId)||!Number.isSafeInteger(body.revision)||body.revision<0||!['upsert','delete'].includes(body.operation))return null;
 const {sourceId,revision,operation}=body;
 if(operation==='delete')return {sourceId,revision,operation};
 const p=body.snapshot;
 if(!p||typeof p!=='object'||Array.isArray(p))return null;
 const title=trim(p.title,200), type=websiteAssetType(p.type),status=enumOf(p.status,['for-sale','rent','sold','lease']);
 if(!title||!type||!status||!Number.isSafeInteger(p.priceMinor)||p.priceMinor<0||p.currency!=='NGN')return null;
 const listingStatus=enumOf(p.listingStatus,['draft','pending','available','sold','rented','withdrawn','suspended']);
 if(!listingStatus)return null;
 // Legacy senders omit variants; modern senders use [] to clear the array.
 const version=p.variantSyncVersion??1;
 if(version!==1&&version!==VARIANT_SYNC_VERSION)return null;
 const variants=Object.hasOwn(p,'variants')?normalizeVariants(p.variants,version):undefined;
 if(variants===null||(version===VARIANT_SYNC_VERSION&&!Array.isArray(variants)))return null;
 if(version===VARIANT_SYNC_VERSION&&variants.length){
  const parentAvailable=listingStatus==='available'&&status!=='sold';
  const hasAvailable=variants.some(option=>option.availabilityStatus==='available');
  if(parentAvailable!==hasAvailable)return null;
 }
 const media=Array.isArray(p.media)?p.media.slice(0,50).flatMap(m=>{
  if(!m||typeof m!=='object')return [];
  const url=link(m.url),type=enumOf(m.type,['image','video']),id=trim(m.id,100);
  return url&&type&&id?[{id,type,url,name:trim(m.name,200),contentType:trim(m.contentType,100),size:num(m.size),uploadedAt:trim(m.uploadedAt,80)}]:[];
 }):[];
 return {sourceId,revision,operation,snapshot:{
  title,type,status,listingStatus,listingId:trim(p.listingId,200),location:trim(p.location,200),state:trim(p.state,100),
  priceMinor:p.priceMinor,currency:'NGN',priceLabel:trim(p.priceLabel,100),description:trim(p.description,6000),
  bedrooms:num(p.bedrooms),bqRooms:roomCount(p.bqRooms),bathrooms:num(p.bathrooms),parkingSpaces:num(p.parkingSpaces),areaSqm:num(p.areaSqm),
  ...(variants!==undefined?{variants}:{}),
  ...(version===VARIANT_SYNC_VERSION?{variantSyncVersion:version}:{}),
  featured:p.featured===true,verified:p.verified===true,verificationStatus:enumOf(p.verificationStatus,['pending','verified','rejected']),
  image:link(p.image),images:Array.isArray(p.images)?p.images.slice(0,50).map(link).filter(Boolean):[],virtualTourUrl:link(p.virtualTourUrl),media,
 }};
}
export const isNewRevision=(existing,incoming)=>!existing||incoming>existing.revision;

// A rollout race can deliver a revision to an older receiver that stripped
// its options. Repair just those missing fields once, never a stale revision,
// a tombstone or an already option-aware snapshot.
export const canRepairVariants=(prior,event)=>Boolean(prior&&!prior.removed&&prior.revision===event.revision&&event.operation==='upsert'&&prior.snapshot&&Array.isArray(event.snapshot?.variants)&&
 (!Object.hasOwn(prior.snapshot,'variants')||(event.snapshot.variantSyncVersion===VARIANT_SYNC_VERSION&&prior.snapshot.variantSyncVersion!==VARIANT_SYNC_VERSION)));
export const variantReceiptVersion=event=>Array.isArray(event.snapshot?.variants)?event.snapshot.variantSyncVersion??1:undefined;
