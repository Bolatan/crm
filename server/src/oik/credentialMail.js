import {encryptSecret} from '../services/crypto.js';
import {createHash} from 'node:crypto';
import {accountOrigin,onboardingMessage} from './onboarding.js';
import {queueMail} from './queue.js';
export const tokenDigest=token=>createHash('sha256').update(token).digest('hex');
export async function queueCredential(user,kind,token,expiresAt,session){
 const credentialToken=encryptSecret(token);
 if(!credentialToken?.startsWith('enc:'))throw Error('Credential mail encryption is not configured');
 const origin=accountOrigin(),tokenHash=tokenDigest(token);
 const key='credential:'+kind+':'+user.id+':'+tokenHash;
 await queueMail({key,recipientType:'user',recipientId:user.id,kind:kind==='invite'?'user_onboarding':'password_reset',module:'users',recordId:user.id,
  subject:kind==='invite'?'Welcome to OiK Investments CRM — your invitation':'OiK Investments CRM — reset your password',
  text:kind==='invite'?onboardingMessage(user,origin):'A password reset was requested for your OiK CRM account. Use the single-use link below within 30 minutes. Your existing authenticator remains required. If you did not request this, contact your administrator.',
  credential:{kind,expiresAt,tokenHash},credentialToken},session);
 return key;
}
export async function queuePasswordNotice(user,session){
 const key='password-changed:'+user.id+':'+String(user.sessionVersion||0);
 await queueMail({key,recipientType:'user',recipientId:user.id,kind:'password_changed_notice',module:'users',recordId:user.id,subject:'OiK CRM password changed',text:'Your OiK CRM password was changed. If you did not make this change, contact your administrator immediately. Your existing authenticator remains required.'},session);
 return key;
}
