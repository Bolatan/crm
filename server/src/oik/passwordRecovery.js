import bcrypt from 'bcryptjs';
import {createHmac} from 'node:crypto';
import User from '../models/User.js';
import {OikRecoveryRate,OikSession,audit} from './models.js';
import {passwordValid,invitation,hashToken} from './auth.js';
import {DAY,accountRoleFor} from './policy.js';
import {RECOVERY_MESSAGE,RESET_TTL_MS} from './onboarding.js';
import {queueCredential,queuePasswordNotice} from './credentialMail.js';
import {smtpConfigured,deliverAccountMail} from './mailer.js';
import {runInTransaction} from '../services/tx.js';
import {validRecoveryToken,resetFilter,resetClaimFilter,resetPasswordUpdate} from './passwordResetRules.js';
import {DomainError} from '../services/domainError.js';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const digest=(value)=>createHmac('sha256',process.env.JWT_SECRET).update(value).digest('hex');
async function permitted(scope,value,limit){
 const hour=Math.floor(Date.now()/3600000);
 const key=scope+':'+hour+':'+digest(value);
 try{
  const row=await OikRecoveryRate.findOneAndUpdate({key},{$inc:{count:1},$setOnInsert:{expiresAt:new Date((hour+2)*3600000)}},{upsert:true,new:true});
  return row.count<=limit;
 }catch(err){if(err?.code===11000)return false;throw err;}
}
export async function requestPasswordRecovery(req,res){
 if(!smtpConfigured()||!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)throw new DomainError(503,'Email recovery is temporarily unavailable. Contact your administrator.');
 const email=typeof req.body?.email==='string'?req.body.email.trim().toLowerCase():'';
 if(email.length>320||!/^\S+@\S+\.\S+$/.test(email))throw new DomainError(400,'Enter a valid email address');
 const start=Date.now();
 try{
  const [ipAllowed,emailAllowed]=await Promise.all([permitted('ip',String(req.ip||'unknown'),60),permitted('account',email,3)]);
  if(ipAllowed&&emailAllowed){
   let key=null;
   await runInTransaction(async session=>{
    key=null;
    const user=await User.findOne({email,active:true}).session(session);
    if(!user)return;
    const token=invitation(),kind=user.mustSetPassword?'invite':'reset';
    const expiresAt=new Date(Date.now()+(kind==='invite'?DAY:RESET_TTL_MS));
    if(kind==='invite'){user.inviteHash=hashToken(token);user.inviteExpiresAt=expiresAt;}
    else{user.resetHash=hashToken(token);user.resetExpiresAt=expiresAt;}
    await user.save({session});
    key=await queueCredential(user,kind,token,expiresAt,session);
    await audit({ip:req.ip},'password_recovery_requested','users',user.id,{},session);
   });
   // Attempt immediately, independently of the once-daily mail worker.
   if(key)await deliverAccountMail(key);
  }
 }catch{
  // Fail generically for both known/unknown accounts; don't reveal email or credentials.
  console.error('Password recovery request could not be processed');
 }
 // Similar response timing for absent, throttled and eligible addresses.
 await delay(Math.max(0,5500-(Date.now()-start)));
 return res.json({ok:true,message:RECOVERY_MESSAGE});
}
export async function completePasswordRecovery(req,res){
 const {token,password}=req.body||{};
 if(!validRecoveryToken(token)||!passwordValid(password))throw new DomainError(400,'A valid reset link and strong password (12+ characters, upper/lowercase, digit, symbol) are required');
 const hash=hashToken(token);const user=await User.findOne(resetFilter(hash)).select('+passwordHash +passwordHistory');
 if(!user)throw new DomainError(400,'Reset link is invalid or expired. Request a new one.');
 for(const old of [user.passwordHash,...(user.passwordHistory||[])])if(await bcrypt.compare(password,old))throw new DomainError(400,'Choose a password you have not used before');
 const passwordHash=await bcrypt.hash(password,12);
 let key;
 await runInTransaction(async session=>{
  const changed=await User.findOneAndUpdate(resetClaimFilter(user,hash),resetPasswordUpdate(user,passwordHash),
   {new:true,session});
  if(!changed)throw new DomainError(409,'Reset link is no longer valid. Request a new one.');
  // MFA secret and last accepted TOTP are intentionally left untouched.
  await OikSession.deleteMany({user:user._id},{session});
  await audit({ip:req.ip,user:{id:user.id,role:accountRoleFor(user.role)}},'password_recovered','users',user.id,{},session);
  key=await queuePasswordNotice(changed,session);
 });
 await deliverAccountMail(key);
 return res.json({ok:true});
}
