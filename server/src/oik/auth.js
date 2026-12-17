import bcrypt from 'bcryptjs';
import {createHash,randomBytes} from 'node:crypto';
import User from '../models/User.js';
import {OikSession,audit} from './models.js';
import {newSecret,matchStep} from './totp.js';
import {encryptSecret,decryptSecret} from '../services/crypto.js';
import {issueSession} from '../middleware/session.js';
import {roleFor,accountRoleFor} from './policy.js';
import {DomainError} from '../services/domainError.js';
export const passwordValid=p=>typeof p==='string'&&p.length>=12&&Buffer.byteLength(p)<=72&&/[a-z]/.test(p)&&/[A-Z]/.test(p)&&/\d/.test(p)&&/[^a-zA-Z0-9]/.test(p);
export const hashToken=t=>createHash('sha256').update(t).digest('hex');
export const invitation=()=>randomBytes(32).toString('base64url');
const hidden='+passwordHash +mfaSecret +mfaPending +mfaLastStep +loginFailures +loginLockedUntil +passwordHistory +inviteHash +inviteExpiresAt';
const dummy=bcrypt.hashSync('not-a-valid-password',12);
async function failure(user,req){
 if(user){const count=(user.loginFailures||0)+1;await User.updateOne({_id:user._id},{$inc:{loginFailures:1},...(count>=5?{$set:{loginLockedUntil:new Date(Date.now()+15*60000)}}:{})});}
 await audit(req,'login','users',user?._id,{result:'blocked',reason:'Invalid credentials or authentication code'});
}
export async function loginOik(req,res){
 if(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)throw new DomainError(503,'Authentication secret is not configured');
 const {email,password,otp}=req.body||{};
 if(typeof email!=='string'||typeof password!=='string'||password.length>200)throw new DomainError(400,'Email and password required');
 const user=await User.findOne({email:email.trim().toLowerCase(),active:true}).select(hidden);
 const correct=await bcrypt.compare(password,user?.passwordHash||dummy);
 if(!user||!correct||user.mustSetPassword||user.passwordResetRequired||user.loginLockedUntil>new Date()){await failure(user,req);throw new DomainError(401,'Invalid credentials or authentication code');}
 if(!user.mfaSecret){
   if(!user.mfaPending){
     const encrypted=encryptSecret(newSecret());
     if(!encrypted?.startsWith('enc:'))throw new DomainError(503,'Authenticator encryption key must be configured');
     await User.updateOne({_id:user._id,mfaSecret:{$exists:false},mfaPending:{$exists:false}},{$set:{mfaPending:encrypted}});
     // Reload after the conditional write so simultaneous enrollment uses one key.
     const fresh=await User.findById(user._id).select('+mfaPending +mfaSecret');user.mfaPending=fresh.mfaPending;user.mfaSecret=fresh.mfaSecret;
   }
   if(!user.mfaSecret&&!otp)return res.json({mfaRequired:true,setupKey:decryptSecret(user.mfaPending)});
 }
 if(!otp)return res.json({mfaRequired:true});
 const step=matchStep(decryptSecret(user.mfaSecret||user.mfaPending),otp,Date.now(),user.mfaLastStep??-1);
 if(step==null){await failure(user,req);throw new DomainError(401,'Invalid credentials or authentication code');}
 const set={mfaLastStep:step,loginFailures:0,loginLockedUntil:null};
 if(!user.mfaSecret)set.mfaSecret=user.mfaPending;
 const result=await User.updateOne({_id:user._id,active:true,$and:[{$or:[{sessionVersion:user.sessionVersion||0},{sessionVersion:{$exists:false}}]},{$or:[{mfaLastStep:{$lt:step}},{mfaLastStep:{$exists:false}}]}]},{$set:set,$unset:{mfaPending:1}});
 // Old accounts may not have sessionVersion stored yet; normalize during migration.
 if(!result.modifiedCount)throw new DomainError(401,'Code already used or account changed. Try again.');
 await issueSession(res,req,user);
 await audit({ip:req.ip,user:{id:user.id,role:accountRoleFor(user.role)}},'login','users',user.id);
 res.json({user,oikMode:true});
}
export async function acceptInvite(req,res){
 const {token,password}=req.body||{};
 if(typeof token!=='string'||token.length!==43||!passwordValid(password))throw new DomainError(400,'A valid invitation and strong password (12+ characters, upper/lowercase, digit, symbol) are required');
 const user=await User.findOne({inviteHash:hashToken(token),inviteExpiresAt:{$gt:new Date()},active:true,mustSetPassword:true}).select(hidden);
 if(!user)throw new DomainError(400,'Invitation is invalid or expired');
 for(const hash of [user.passwordHash,...(user.passwordHistory||[])])if(await bcrypt.compare(password,hash))throw new DomainError(400,'Choose a password you have not used before');
 const hash=await bcrypt.hash(password,12);
 const result=await User.updateOne({_id:user._id,active:true,mustSetPassword:true,inviteHash:hashToken(token),inviteExpiresAt:{$gt:new Date()}},{$set:{passwordHash:hash,passwordHistory:[user.passwordHash,...(user.passwordHistory||[])].slice(0,5),mustSetPassword:false,passwordResetRequired:false,superAdminBootstrapPending:false,loginFailures:0,loginLockedUntil:null},$unset:{inviteHash:1,inviteExpiresAt:1,resetHash:1,resetExpiresAt:1},$inc:{sessionVersion:1}});
 if(!result.modifiedCount)throw new DomainError(409,'Invitation has already been used');
 await OikSession.deleteMany({user:user._id});
 await audit({ip:req.ip,user:{id:user.id,role:accountRoleFor(user.role)}},'password_set','users',user.id);
 res.json({ok:true});
}

export async function changePassword(req,res){
 const {currentPassword,password,otp}=req.body||{};
 if(typeof currentPassword!=='string'||currentPassword.length>200||!passwordValid(password))throw new DomainError(400,'Enter your current password and a strong new password');
 const user=await User.findOne({_id:req.user.id,active:true}).select(hidden);
 if(!user||!user.mfaSecret||user.loginLockedUntil>new Date()||!await bcrypt.compare(currentPassword,user.passwordHash)){await failure(user,req);throw new DomainError(401,'Current credentials or code invalid');}
 const step=matchStep(decryptSecret(user.mfaSecret),otp,Date.now(),user.mfaLastStep??-1);
 if(step==null){await failure(user,req);throw new DomainError(401,'Current credentials or code invalid');}
 for(const hash of [user.passwordHash,...(user.passwordHistory||[])])if(await bcrypt.compare(password,hash))throw new DomainError(400,'Choose a password you have not used before');
 const hash=await bcrypt.hash(password,12);
 const changed=await User.updateOne({_id:user._id,passwordHash:user.passwordHash,mfaLastStep:{$lt:step},active:true},{$set:{passwordHash:hash,passwordHistory:[user.passwordHash,...(user.passwordHistory||[])].slice(0,5),mfaLastStep:step,loginFailures:0,loginLockedUntil:null},$unset:{inviteHash:1,inviteExpiresAt:1,resetHash:1,resetExpiresAt:1},$inc:{sessionVersion:1}});
 if(!changed.modifiedCount)throw new DomainError(409,'Account changed; try again');
 await OikSession.deleteMany({user:user._id});
 await audit(req,'password_changed','users',user.id);
 res.json({ok:true});
}

// A signing action requires fresh password + a not-yet-used authenticator code,
// even if a normal browser session is already active. No credential enters the audit trail.
export async function verifySigningIdentity(req,input){
 const {password,otp,name,consent}=input||{};
 if(consent!==true||typeof password!=='string'||Buffer.byteLength(password)>72||typeof otp!=='string'||typeof name!=='string'||name.length>200)throw new DomainError(422,'Confirm consent, your full registered name, password and fresh authenticator code');
 const user=await User.findOne({_id:req.user.id,active:true}).select(hidden);
 if(!user||!user.mfaSecret||user.mustSetPassword||user.loginLockedUntil>new Date()||!await bcrypt.compare(password,user.passwordHash)){await failure(user,req);throw new DomainError(403,'Signing authentication failed');}
 const step=matchStep(decryptSecret(user.mfaSecret),otp,Date.now(),user.mfaLastStep??-1);
 if(step==null){await failure(user,req);throw new DomainError(403,'Enter a fresh authenticator code');}
 const normalize=s=>s.trim().replace(/\s+/g,' ').toLowerCase();
 if(normalize(name)!==normalize(user.name))throw new DomainError(422,'Signature name must match your registered account name');
 if(roleFor(user.role)!==req.user.role)throw new DomainError(403,'Account role changed; sign in again');
 const result=await User.updateOne({_id:user._id,active:true,mustSetPassword:{$ne:true},passwordHash:user.passwordHash,role:user.role,$or:[{sessionVersion:user.sessionVersion||0},{sessionVersion:{$exists:false}}],mfaLastStep:{$lt:step}},{$set:{mfaLastStep:step,loginFailures:0,loginLockedUntil:null}});
 if(!result.modifiedCount)throw new DomainError(409,'Authenticator code already used or account changed');
 return {userId:user.id,name:user.name,role:accountRoleFor(user.role),signedAt:new Date(),ip:req.ip,consentVersion:'oik-electronic-signature-v1'};
}
