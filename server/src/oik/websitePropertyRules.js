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
 const media=Array.isArray(p.media)?p.media.slice(0,50).flatMap(m=>{
  if(!m||typeof m!=='object')return [];
  const url=link(m.url),type=enumOf(m.type,['image','video']),id=trim(m.id,100);
  return url&&type&&id?[{id,type,url,name:trim(m.name,200),contentType:trim(m.contentType,100),size:num(m.size),uploadedAt:trim(m.uploadedAt,80)}]:[];
 }):[];
 return {sourceId,revision,operation,snapshot:{
  title,type,status,listingStatus,listingId:trim(p.listingId,200),location:trim(p.location,200),state:trim(p.state,100),
  priceMinor:p.priceMinor,currency:'NGN',priceLabel:trim(p.priceLabel,100),description:trim(p.description,6000),
  bedrooms:num(p.bedrooms),bqRooms:roomCount(p.bqRooms),bathrooms:num(p.bathrooms),parkingSpaces:num(p.parkingSpaces),areaSqm:num(p.areaSqm),
  featured:p.featured===true,verified:p.verified===true,verificationStatus:enumOf(p.verificationStatus,['pending','verified','rejected']),
  image:link(p.image),images:Array.isArray(p.images)?p.images.slice(0,50).map(link).filter(Boolean):[],virtualTourUrl:link(p.virtualTourUrl),media,
 }};
}
export const isNewRevision=(existing,incoming)=>!existing||incoming>existing.revision;
