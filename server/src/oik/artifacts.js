// Dependency-free security & schedule helpers shared by the protected services and tests.
import {createHash,createHmac,createCipheriv,createDecipheriv,randomBytes,timingSafeEqual} from 'node:crypto';
import {DAY} from './policy.js';
import {DomainError} from '../services/domainError.js';
export const MAX_FILE_BYTES=2_500_000;
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export function readKey(name){
 const value=process.env[name]||'';
 if(!/^[A-Za-z0-9+/]{43}=$/.test(value))throw new DomainError(503,name+' must be configured with a 32-byte base64 key');
 const key=Buffer.from(value,'base64');if(key.length!==32)throw new DomainError(503,name+' is invalid');return key;
}
export function parseFile({name,base64}={}){
 if(typeof base64!=='string'||base64.length>Math.ceil(MAX_FILE_BYTES/3)*4||base64.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64))throw new DomainError(422,'Use a PDF, PNG or JPEG file no larger than 2.5 MB');
 const bytes=Buffer.from(base64,'base64');if(!bytes.length||bytes.length>MAX_FILE_BYTES||bytes.toString('base64')!==base64)throw new DomainError(422,'Invalid file size or encoding');
 const pdf=bytes.subarray(0,5).equals(Buffer.from('%PDF-'));
 const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 const jpeg=bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 const mime=pdf?'application/pdf':png?'image/png':jpeg?'image/jpeg':null;
 if(!mime)throw new DomainError(422,'Only PDF, PNG and JPEG files are permitted');
 const stem=String(name||'document').split(/[\\/]/).pop().replace(/\.[^.]*$/,'').replace(/[^a-zA-Z0-9._ -]/g,'_').replace(/^\.+/,'').slice(0,100)||'document';
 return {bytes,mime,name:stem+(pdf?'.pdf':png?'.png':'.jpg'),sha256:digest(bytes),size:bytes.length};
}
export function sealFile(bytes,aad,key=readKey('OIK_FILE_ENCRYPTION_KEY')){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(Buffer.from(aad));
 const ciphertext=Buffer.concat([cipher.update(bytes),cipher.final()]);return {iv,tag:cipher.getAuthTag(),ciphertext};
}
export function openFile({iv,tag,ciphertext,sha256},aad,key=readKey('OIK_FILE_ENCRYPTION_KEY')){
 try{const d=createDecipheriv('aes-256-gcm',key,Buffer.from(iv));d.setAAD(Buffer.from(aad));d.setAuthTag(Buffer.from(tag));const b=Buffer.concat([d.update(Buffer.from(ciphertext)),d.final()]);if(digest(b)!==sha256)throw Error('Hash mismatch');return b;}catch(e){throw new DomainError(409,'Stored file failed integrity verification');}
}
export function signatureSeal(payload,key=readKey('OIK_SIGNATURE_SEAL_KEY')){
 // Seal only a fixed, ordered array of strings; no key-order ambiguity.
 return createHmac('sha256',key).update(JSON.stringify(payload)).digest('hex');
}
export function verifySeal(payload,seal,key=readKey('OIK_SIGNATURE_SEAL_KEY')){
 if(typeof seal!=='string'||!/^[a-f0-9]{64}$/.test(seal))return false;
 return timingSafeEqual(Buffer.from(signatureSeal(payload,key),'hex'),Buffer.from(seal,'hex'));
}
// Allocate confirmed funds chronologically; deposits are explicitly separate on a lease.
export function unpaidSchedule(schedule,paidMinor,now=new Date()){
 let remaining=Math.max(0,Number(paidMinor)||0);
 const rows=(schedule||[]).map((r,index)=>({...r,index})).sort((a,b)=>+new Date(a.dueAt)-+new Date(b.dueAt)||a.index-b.index);
 for(const r of rows){
  const amount=Number(r.amountMinor);if(!Number.isSafeInteger(amount)||amount<=0||!Number.isFinite(+new Date(r.dueAt)))continue;
  const credit=Math.min(remaining,amount);remaining-=credit;if(credit===amount)continue;
  const days=Math.floor((+now-+new Date(r.dueAt))/DAY);
  const band=[30,14,7,0,-7].find(n=>days>=n);
  return {index:r.index,dueAt:new Date(r.dueAt).toISOString(),balanceMinor:amount-credit,days,band};
 }
 return null;
}
