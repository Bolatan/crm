import {randomUUID} from 'node:crypto';
import Lead from '../models/Lead.js';
import {checkEstate} from './workflow.js';
import User from '../models/User.js';
import {OikConfig} from './models.js';
import {EmailCampaign,EmailDelivery,EmailSuppression} from './emailMarketingModels.js';
import {eligibleLead,audienceFilter,renderMarketingMail,unsubscribeToken,classifySmtpError} from './emailMarketingRules.js';
import {blockAddress,finishCampaign} from './emailMarketingService.js';
import {runInTransaction} from '../services/tx.js';
import {smtpConfigured,transport} from './mailer.js';
import {accountOrigin} from './onboarding.js';
import {enabled,effective,roleFor} from './policy.js';
export const signingKey=()=>process.env.OIK_EMAIL_UNSUBSCRIBE_SECRET||process.env.JWT_SECRET||'';
export function marketingConfigured(){try{return smtpConfigured()&&signingKey().length>=32&&Boolean(accountOrigin());}catch{return false;}}
const bounded=(value,fallback,max)=>Math.min(max,Math.max(1,Number.isInteger(Number(value))&&Number(value)>0?Number(value):fallback));
async function takeDailySlot(){
 const key='email-marketing-rate:'+new Date().toISOString().slice(0,10),limit=bounded(process.env.OIK_MARKETING_EMAILS_PER_DAY,100,2000);
 // Atomic cap across concurrent requests; counters count attempts, not successful delivery.
 const existing=await OikConfig.findOneAndUpdate({key,value:{$lt:limit}},{$inc:{value:1}},{new:true});
 if(existing)return true;
 try{await OikConfig.create({key,value:1});return true;}catch(e){if(e.code!==11000)throw e;return false;}
}
const deadline=async promise=>{let t;return Promise.race([promise,new Promise((_,reject)=>{t=setTimeout(()=>reject(Object.assign(Error('SMTP deadline'),{code:'SMTP_TIMEOUT'})),4500);})]).finally(()=>clearTimeout(t));};
export async function drainMarketing(campaignId=null){
 const result={configured:marketingConfigured(),sent:0,failed:0,bounced:0,skipped:0,rateLimited:false};
 if(!enabled()||!result.configured)return result;
 const start=Date.now(),scope=campaignId?{campaign:campaignId}:{};
 // Never retry a lease that might already have delivered a message.
 await EmailDelivery.updateMany({...scope,status:'sending',lockedUntil:{$lte:new Date()}},{$set:{status:'failed',lastError:'DELIVERY_UNCERTAIN'},$unset:{lockId:1,lockedUntil:1}});
 for(let i=0;i<bounded(process.env.OIK_MARKETING_BATCH_SIZE,8,20)&&Date.now()-start<14000;i++){
  const now=new Date(),lockId=randomUUID();
  const job=await EmailDelivery.findOneAndUpdate({...scope,status:'pending',scheduledAt:{$lte:now}},{$set:{status:'sending',lockId,lockedUntil:new Date(+now+120000)}},{new:true,sort:{scheduledAt:1,_id:1}});
  if(!job)break;
  const patch=async data=>EmailDelivery.updateOne({_id:job._id,status:'sending',lockId},{$set:data,$unset:{lockId:1,lockedUntil:1}});
  let smtp;
  try{
   const c=await EmailCampaign.findOne({_id:job.campaign,status:{$in:['scheduled','sending']}}).lean();
   const lead=c?await Lead.findOne({_id:job.leadId,...audienceFilter(c.audience)}).lean():null;
   const actor=c?await User.findOne({_id:c.scheduledBy,active:true,mustSetPassword:{$ne:true}}).select('role').lean():null;
   const config=actor?await OikConfig.findOne({key:'permissions'}).lean():null;
   const p=actor?effective(roleFor(actor.role),'email_marketing',config?.value?.[roleFor(actor.role)]?.email_marketing):null;
   const lp=actor?effective(roleFor(actor.role),'lead',config?.value?.[roleFor(actor.role)]?.lead):null;
   if(!c||!lead||eligibleLead(lead)!==job.email||!p?.edit||p.scope!=='all'||lp?.scope!=='all'||await EmailSuppression.exists({email:job.email,active:true})){
    await patch({status:'skipped',lastError:'NO_LONGER_ELIGIBLE'});result.skipped++;continue;
   }
   if(c.category==='property_advertisement'&&!await checkEstate(c.estateId)){await patch({status:'skipped',lastError:'ESTATE_TITLE_LOCKED'});result.skipped++;continue;}
   if(!await takeDailySlot()){await patch({status:'pending'});result.rateLimited=true;break;}
   const started=await EmailCampaign.updateOne({_id:c._id,status:{$in:['scheduled','sending']}},{$set:{status:'sending'}});
   if(!started.matchedCount||await EmailSuppression.exists({email:job.email,active:true})||eligibleLead(await Lead.findOne({_id:job.leadId,...audienceFilter(c.audience)}).lean())!==job.email){
    await patch({status:'skipped',lastError:'NO_LONGER_ELIGIBLE'});result.skipped++;continue;
   }
   const domain=/^[a-z0-9.-]+$/i.test(process.env.OIK_MAIL_MESSAGE_DOMAIN||'')?process.env.OIK_MAIL_MESSAGE_DOMAIN:'oik-crm.local';
   const messageId='<oik-marketing-'+job.id+'@'+domain+'>';
   const persisted=await EmailDelivery.updateOne({_id:job._id,status:'sending',lockId},{$set:{messageId}});
   if(!persisted.matchedCount)continue;
   const link=accountOrigin()+'/backend/v1/oik/public/email-unsubscribe/'+unsubscribeToken(job.id,signingKey());
   smtp=await transport(true);
   const info=await deadline(smtp.sendMail({from:process.env.SMTP_FROM||process.env.REPORT_FROM_EMAIL||process.env.SMTP_USER,to:{address:job.email},...renderMarketingMail(c.content,lead,link),messageId,headers:{'List-Unsubscribe':'<'+link+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}}));
   if(!info.accepted?.length)throw Object.assign(Error('Not accepted'),{code:'SMTP_REJECTED'});
   await patch({status:'sent',sentAt:new Date()});result.sent++;
  }catch(error){
   const classification=classifySmtpError(error);
   await patch({status:classification.status,lastError:classification.code,...(classification.hard?{bouncedAt:new Date()}:{})});
   result[classification.status]++;
   if(classification.hard)await runInTransaction(session=>blockAddress(job.email,'hard_bounce',session));
  }finally{smtp?.close();await finishCampaign(job.campaign);}
 }
 const candidates=await EmailCampaign.find({...(campaignId?{_id:campaignId}:{}),status:{$in:['scheduled','sending']},scheduledAt:{$lte:new Date()}}).select('_id').limit(100).lean();
 for(const c of candidates)await finishCampaign(c._id);
 return result;
}
