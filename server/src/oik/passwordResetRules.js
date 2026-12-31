import {DAY} from './policy.js';
import {RESET_TTL_MS} from './onboarding.js';
import {privilegedRole} from './superAdminPolicy.js';
// Pure reset contract shared by the recovery service and regression tests.
export const validRecoveryToken=token=>typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token);
export const resetFilter=(hash,now=new Date())=>({resetHash:hash,resetExpiresAt:{$gt:now},active:true,mustSetPassword:{$ne:true}});
export const resetClaimFilter=(user,hash,now=new Date())=>({...resetFilter(hash,now),_id:user._id,passwordHash:user.passwordHash,role:user.role});
export function resetPasswordUpdate(user,passwordHash){
 return {$set:{passwordHash,passwordHistory:[user.passwordHash,...(user.passwordHistory||[])].slice(0,5),passwordResetRequired:false,mustChangePassword:false,loginFailures:0,loginLockedUntil:null},$unset:{resetHash:1,resetExpiresAt:1,inviteHash:1,inviteExpiresAt:1,temporaryPasswordExpiresAt:1},$inc:{sessionVersion:1}};
}

// Password-reset requests never carry unrelated account changes. The route also
// applies canManageUser and rechecks the actor inside the transaction.
export function adminResetRequest(input){
 if(!Object.hasOwn(input,'resetPassword')&&!Object.hasOwn(input,'resetDelivery'))return null;
 if(input.resetPassword!==true||Object.keys(input).some(k=>!['resetPassword','resetDelivery'].includes(k)))throw Error('Reset password separately from other account changes');
 const delivery=Object.hasOwn(input,'resetDelivery')?input.resetDelivery:'email';
 if(!['email','manual'].includes(delivery))throw Error('Invalid password reset delivery method');
 return delivery;
}
export function adminResetPlan(user,delivery,smtpAvailable,tokenHash,now=new Date()){
 if(!user.active)return {status:409,error:'Restore this suspended account before resetting its password'};
 const pending=user.mustSetPassword===true;
 if(delivery==='manual'&&(privilegedRole(user.role)||pending))return {status:403,error:'Use the registered email address for privileged or pending accounts'};
 if(delivery==='email'&&!pending&&!smtpAvailable)return {status:503,error:'SMTP is unavailable. Generate a secure reset link for an eligible user or configure SMTP.'};
 const kind=pending?'invite':'reset',expiresAt=new Date(+now+(pending?DAY:RESET_TTL_MS));
 const changes=pending?{inviteHash:tokenHash,inviteExpiresAt:expiresAt}:{passwordResetRequired:true,resetHash:tokenHash,resetExpiresAt:expiresAt,inviteHash:undefined,inviteExpiresAt:undefined};
 if(user.mustChangePassword){changes.mustChangePassword=false;changes.temporaryPasswordExpiresAt=undefined;}
 return {kind,expiresAt,changes};
}

export const TEMPORARY_PASSWORD_TTL_MS=DAY;
// Direct resets are for existing non-privileged accounts only. The admin never
// bypasses MFA; the temporary credential expires and cannot establish a session.
export function temporaryPasswordError({actor,user,self}){
 if(self||!privilegedRole(actor))return {status:403,error:'Administrator access is required to reset another account'};
 if(privilegedRole(user.role)||(user.assignedRoles||[]).some(privilegedRole)||user.mustSetPassword)return {status:403,error:'Use the existing email or invitation flow for privileged or pending accounts'};
 if(!user.active||user.deletedAt)return {status:409,error:'Restore this suspended account before resetting its password'};
 return null;
}
export function temporaryPasswordUpdate(user,passwordHash,now=new Date()){
 const update=resetPasswordUpdate(user,passwordHash);
 update.$set.mustChangePassword=true;
 update.$set.temporaryPasswordExpiresAt=new Date(+now+TEMPORARY_PASSWORD_TTL_MS);
 delete update.$unset.temporaryPasswordExpiresAt;
 return update;
}
export function temporaryPasswordExpired(user,now=new Date()){
 return user.mustChangePassword===true&&(!user.temporaryPasswordExpiresAt||!(+new Date(user.temporaryPasswordExpiresAt)>+now));
}
export function temporaryPasswordClaim(user,step,now=new Date()){
 return {_id:user._id,active:true,deletedAt:null,passwordHash:user.passwordHash,role:user.role,mustSetPassword:{$ne:true},passwordResetRequired:{$ne:true},mustChangePassword:true,temporaryPasswordExpiresAt:{$gt:now},$and:[{$or:[{sessionVersion:user.sessionVersion||0},{sessionVersion:{$exists:false}}]},{$or:[{mfaLastStep:{$lt:step}},{mfaLastStep:{$exists:false}}]}]};
}
export function temporaryPasswordRotation(user,passwordHash,step){
 const update=resetPasswordUpdate(user,passwordHash);
 update.$set.mfaLastStep=step;
 if(!user.mfaSecret)update.$set.mfaSecret=user.mfaPending;
 update.$unset.mfaPending=1;
 return update;
}
