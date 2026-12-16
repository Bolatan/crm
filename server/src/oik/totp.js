import {randomBytes,createHmac,timingSafeEqual} from 'node:crypto';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newSecret(){
 const bytes=randomBytes(20);let bits=0,value=0,out='';
 for(const b of bytes){value=(value<<8)|b;bits+=8;while(bits>=5){out+=alphabet[(value>>>(bits-5))&31];bits-=5;}}
 if(bits)out+=alphabet[(value<<(5-bits))&31];return out;
}
function decode(secret){let bits=0,value=0,bytes=[];for(const c of secret){const i=alphabet.indexOf(c);if(i<0)throw new Error('Invalid TOTP key');value=(value<<5)|i;bits+=5;if(bits>=8){bytes.push((value>>>(bits-8))&255);bits-=8;}}return Buffer.from(bytes);}
export function codeAt(secret,step){
 const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step));
 const digest=createHmac('sha1',decode(secret)).update(counter).digest(),off=digest[digest.length-1]&15;
 return String((digest.readUInt32BE(off)&0x7fffffff)%1000000).padStart(6,'0');
}
export function matchStep(secret,code,now=Date.now(),last=-1){
 if(!/^\d{6}$/.test(code||''))return null;
 const step=Math.floor(now/30000);
 for(const s of [step,step-1,step+1])if(s>last&&timingSafeEqual(Buffer.from(codeAt(secret,s)),Buffer.from(code)))return s;
 return null;
}
