import {randomUUID,createHash} from 'node:crypto';
import {OikMail,OikSignature,OikFile} from './artifactModels.js';
import {roleFor,hasAnyRole} from './policy.js';
import {assignmentRecipientAllowed,assignmentStillRelevant} from './leadAssignmentNoticeRules.js';
import {followupStillRelevant,eligibleSalesStaff} from './leadAutomationRules.js';
import {managementDigestForDelivery} from './followupOversight.js';
import {OikConfig} from './models.js';
import {normaliseEmail} from '../services/normalize.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import User from '../models/User.js';
import Lead from '../models/Lead.js';
import {transactionStillRelevant,hasRecordedBasis} from './transactionNoticeRules.js';
import {documentFor} from './documentMail.js';
import {unpaidSchedule} from './artifacts.js';
import {internal} from './access.js';
import {decryptSecret} from '../services/crypto.js';
import {accountOrigin,credentialLink} from './onboarding.js';
import {tokenDigest} from './credentialMail.js';
import {deliverTestMessage,testRecipient} from './smtpTestRules.js';
import {watDay} from './followupOversightRules.js';
import {deliverDigestNow} from './followupDigestEmail.js';

export function smtpConfigured(){
 return process.env.OIK_SMTP_ENABLED==='true'&&Boolean(process.env.SMTP_HOST&&process.env.SMTP_USER&&process.env.SMTP_PASS&&(process.env.SMTP_FROM||process.env.REPORT_FROM_EMAIL||process.env.SMTP_USER));
}
export async function transport(fast=false){
 const port=Number(process.env.SMTP_PORT||587);
 if(![465,587,2525,25].includes(port))throw Object.assign(Error('Invalid SMTP port'),{code:'INVALID_SMTP_PORT'});
 const {default:nodemailer}=await import('nodemailer');
 return nodemailer.createTransport({host:process.env.SMTP_HOST,port,secure:port===465,requireTLS:port!==465,auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASS},connectionTimeout:fast?2000:7000,greetingTimeout:fast?2000:7000,socketTimeout:fast?3000:10000,tls:{rejectUnauthorized:true},disableFileAccess:true,disableUrlAccess:true});
}
// A diagnostic is deliberately synchronous and never enters the retry queue.
export async function sendSmtpTest(recipient){
 const smtp=await transport(true);
 try{return await deliverTestMessage(smtp,process.env.SMTP_FROM||process.env.REPORT_FROM_EMAIL||process.env.SMTP_USER,recipient);}
 finally{smtp.close();}
}
async function recipient(job){
 if(job.credential?.kind){
  const user=await User.findOne({_id:job.recipientId,active:true}).select('email mustSetPassword +inviteHash +inviteExpiresAt +resetHash +resetExpiresAt').lean();
  if(!user||!job.credentialToken||new Date(job.credential.expiresAt)<=new Date())return null;
  const invite=job.credential.kind==='invite';
  const hash=invite?user.inviteHash:user.resetHash,expires=invite?user.inviteExpiresAt:user.resetExpiresAt;
  if((invite&&!user.mustSetPassword)||hash!==job.credential.tokenHash||!expires||new Date(expires)<=new Date())return null;
  return normaliseEmail(user.email);
 }
 if(job.kind==='password_changed_notice'){
  const user=await User.findOne({_id:job.recipientId,active:true}).select('email').lean();
  return user?normaliseEmail(user.email):null;
 }
 if(job.recipientType==='user'){
  const user=await User.findOne({_id:job.recipientId,active:true,mustSetPassword:{$ne:true}}).select('email role assignedRoles active mustSetPassword passwordResetRequired deletedAt').lean();
  if(!user||['agent','buyer'].includes(roleFor(user.role)))return null;
  if(job.kind==='lead_assignment'){const config=await OikConfig.findOne({key:'permissions'}).lean();if(!assignmentRecipientAllowed(user,config?.value))return null;}
  if(job.reminder?.type==='lead_followup'){const config=await OikConfig.findOne({key:'permissions'}).lean();if(!eligibleSalesStaff(user,config?.value))return null;}
  if(job.reminder?.type==='complaint'&&!hasAnyRole(user,['sales_head','cx']))return null;
  if(job.reminder?.type==='signature'&&!hasAnyRole(user,['legal'])&&user.role!=='super_admin')return null;
  return normaliseEmail(user.email);
 }
 if(job.recipientType==='lead'){
  if(job.kind!=='inspection_notice'||job.module!=='inspection')return null;
  const lead=await Lead.findOne({_id:job.recipientId,deletedAt:null}).select('email consent_basis consent_date consent_text consent_evidence_file').lean();
  if(!lead)return null;
  const uploaded=lead.consent_evidence_file&&await OikFile.exists({_id:lead.consent_evidence_file,module:'lead',recordId:String(lead._id),category:'consent_evidence'});
  return hasRecordedBasis(lead.consent_basis,lead.consent_date,lead.consent_text||(uploaded?'Verified stored evidence reference':null))?normaliseEmail(lead.email):null;
 }
 const client=await EnterpriseRecord.findOne({_id:job.recipientId,kind:'client',deletedAt:null}).select('details.email details.consentBasis details.consentDate details.consentEvidence').lean();
 if(job.kind==='transaction_notice'&&!hasRecordedBasis(client?.details?.consentBasis,client?.details?.consentDate,client?.details?.consentEvidence))return null;
 return client?.details?.consentBasis?normaliseEmail(client.details.email):null;
}
async function reminderStillDue(job,now){
 if(!job.reminder)return true;
 if(job.reminder.type==='lead_management_digest')return true; // Revalidated and rendered below, against live scope.
 if(job.reminder.type==='lead_assignment'){const lead=await Lead.findById(job.recordId).select('owner assignment_notice_revision deletedAt').lean();return assignmentStillRelevant(lead,job);}
 if(job.reminder.type==='lead_followup'){const lead=await Lead.findById(job.recordId).lean(),config=await OikConfig.findOne({key:'lead-automation-settings'}).lean();return config?.value?.followups!==false&&followupStillRelevant(lead,job,now);}
 if(job.reminder.type==='signature')return Boolean(await OikSignature.exists({_id:job.reminder.signatureId,status:job.reminder.status,expiresAt:{$gt:now}}));
 let source;try{source=await internal(job.module,job.recordId);}catch(e){if([404,422].includes(e?.status))return false;throw e;}
 const r=job.reminder,x=source.details;
 if(['inspection','transaction'].includes(r.type))return transactionStillRelevant(job,source,now);
 if(r.type==='lease_renewal')return ['active','renewal_due','arrears'].includes(source.status)&&String(x.leaseEnd)===r.leaseEnd;
 if(r.type==='complaint')return !['resolved','closed'].includes(source.status);
 if(r.type==='payment'){
  if(job.module==='payment_plan'){
   if(source.status!=='active')return false;
   const sub=await internal('subscription',x.subscriptionId);if(!['reserved','claimed','subscribed','allocated','sold_documented'].includes(sub.status))return false;
   const due=unpaidSchedule(x.schedule,sub.paidMinor,now);return due?.dueAt===r.dueAt&&due?.index===r.index&&due?.band===r.band;
  }
  if(!['active','renewal_due','arrears'].includes(source.status))return false;
  const due=unpaidSchedule(x.rentSchedule,Math.max(0,source.paidMinor-(x.depositMinor||0)),now);return due?.dueAt===r.dueAt&&due?.index===r.index&&due?.band===r.band;
 }
 return true;
}
const messageId=job=>'<oik-'+createHash('sha256').update(job.key).digest('hex')+'@'+(process.env.OIK_MAIL_MESSAGE_DOMAIN||'oik-crm.local')+'>';
export async function drainMail(now=new Date(),limit=8,key=null,reminderType=null,budgetMs=25000){
 if(!smtpConfigured())return {configured:false,sent:0,failed:0,skipped:0};
 const fast=Boolean(key)||budgetMs<=10000;const smtp=await transport(fast);let sent=0,failed=0,skipped=0;
 const start=Date.now();
 try{
  for(let i=0;i<limit&&Date.now()-start<budgetMs;i++){
   const at=new Date(),lockId=randomUUID();
   const job=await OikMail.findOneAndUpdate({...(key?{key:Array.isArray(key)?{$in:key}:key}:{}),...(reminderType?{'reminder.type':reminderType}:{}),$or:[{status:{$in:['pending','retry']},nextAt:{$lte:at}},{status:'sending',lockedUntil:{$lte:at}}],attempts:{$lt:6}},{$set:{status:'sending',lockedUntil:new Date(+at+120000),lockId},$inc:{attempts:1}},{new:true,sort:{nextAt:1,createdAt:1}}).select('+credentialToken');
   if(!job)break;
   const patch=async update=>OikMail.updateOne({_id:job._id,status:'sending',lockId},{$set:update,$unset:{lockedUntil:1,lockId:1,...(['sent','skipped'].includes(update.status)?{credentialToken:1}:{})}});
   try{
    const to=await recipient(job);
    if(!to||!await reminderStillDue(job,now)){await patch({status:'skipped',lastError:!to?'No eligible registered email address':'Reminder no longer applicable'});skipped++;continue;}
    const attachments=[];
    if(['receipt','allocation'].includes(job.kind)){
     const doc=await documentFor(job.module,job.recordId);
     if(String(doc.clientId)!==job.recipientId)throw Error('Document owner mismatch');
     attachments.push({filename:doc.name,content:doc.bytes,contentType:doc.mime});
    }
    let text=job.text,html;
    if(job.reminder?.type==='lead_management_digest'){
     const user=await User.findById(job.recipientId).select('role assignedRoles team active deletedAt mustSetPassword passwordResetRequired email').lean();
     const digest=await managementDigestForDelivery(user,job,new Date());
     if(!digest||normaliseEmail(user?.email)!==to){await patch({status:'skipped',lastError:'No eligible management digest for today'});skipped++;continue;}
     ({text,html}=digest);
    }
    if(job.credential?.kind){const token=decryptSecret(job.credentialToken);if(!token||tokenDigest(token)!==job.credential.tokenHash)throw Error('Credential integrity check failed');text+='\n\n'+credentialLink(accountOrigin(),job.credential.kind,token);}
    const delivery=smtp.sendMail({from:process.env.SMTP_FROM||process.env.REPORT_FROM_EMAIL||process.env.SMTP_USER,to,subject:job.subject,text,...(html?{html}:{}),attachments,messageId:messageId(job)});
    let timer;const info=fast?await Promise.race([delivery,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(Error('SMTP deadline'),{code:'SMTP_TIMEOUT'})),4500);})]).finally(()=>clearTimeout(timer)):await delivery;
    if(!info.accepted?.length)throw Error('SMTP recipient not accepted');
    await patch({status:'sent',sentAt:new Date(),messageId:info.messageId||messageId(job),lastError:null});sent++;
   }catch(e){
    // SMTP errors can include addresses or credentials; persist only safe error classes.
    const code=String(e?.code||'DELIVERY_ERROR').replace(/[^A-Z0-9_]/g,'').slice(0,40)||'DELIVERY_ERROR';
    await patch({status:job.attempts>=6?'failed':'retry',lastError:code,nextAt:new Date(Date.now()+Math.min(24*3600000,Math.pow(2,job.attempts)*60000))});failed++;
   }
  }
  await OikMail.updateMany({'credential.expiresAt':{$lte:new Date()},credentialToken:{$exists:true}},{$unset:{credentialToken:1}});
  // A final attempt interrupted after acquiring a lease must become visible for review.
  await OikMail.updateMany({status:'sending',attempts:{$gte:6},lockedUntil:{$lte:new Date()}},{$set:{status:'failed',lastError:'DELIVERY_UNCERTAIN'},$unset:{lockedUntil:1,lockId:1}});
 }finally{smtp.close();}
 return {configured:true,sent,failed,skipped};
}

// Authenticated, rate-limited callers can test the current report immediately.
 // No arbitrary recipient and no retry queue: a timed-out SMTP acceptance may
 // already have reached the receiving server.
export async function sendManagementDigestNow(userId,now=new Date()){
 const user=await User.findById(userId).select('role assignedRoles team active deletedAt mustSetPassword passwordResetRequired email').lean();
 const digest=await managementDigestForDelivery(user,{reminder:{type:'lead_management_digest',day:watDay(now),manual:true}},now);
 if(!digest)return {accepted:false,reason:'scope'};
 let recipient;
 try{recipient=testRecipient({recipient:normaliseEmail(user.email)});}catch{return {accepted:false,reason:'email'};}
 const smtp=await transport(true);
 try{
  await deliverDigestNow(smtp,{from:process.env.SMTP_FROM||process.env.REPORT_FROM_EMAIL||process.env.SMTP_USER,to:{address:recipient,name:''},subject:'Lead follow-up management report (on demand) — '+watDay(now),...digest});
  return {accepted:true,recipient};
 }finally{smtp.close();}
}

// Only attempt the particular account message, not unrelated queued client mail.
export async function deliverAccountMail(key){
 if(!key)return 'not_requested';
 if(!smtpConfigured())return 'queued';
 try{const result=await drainMail(new Date(),1,key);return result.sent===1?'sent':'queued';}catch{return 'queued';}
}


// Only drain the committed assignment notices, not unrelated queued mail.
// A bounded attempt keeps large bulk assignments responsive; the normal queue retries the rest.
export async function deliverLeadAssignmentEmails(keys,budgetMs=25000){
 const unique=[...new Set(keys.filter(Boolean))];if(!unique.length)return {queued:0,sent:0};
 try{const result=await drainMail(new Date(),Math.min(unique.length,20),unique,null,budgetMs);return {queued:unique.length,sent:result.sent,skipped:result.skipped,failed:result.failed};}
 catch{return {queued:unique.length,sent:0};}
}
