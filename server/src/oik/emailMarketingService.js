import Lead from '../models/Lead.js';
import {checkEstate} from './workflow.js';
import {EmailCampaign,EmailDelivery,EmailSuppression} from './emailMarketingModels.js';
import {audit} from './models.js';
import {runInTransaction} from '../services/tx.js';
import {fail} from './access.js';
import {audienceFilter,eligibleRecipients,marketingEmail,MAX_SCAN,MAX_CAMPAIGN_RECIPIENTS} from './emailMarketingRules.js';
export async function audienceRecipients(a,session=null){
 const leads=await Lead.find(audienceFilter(a)).select('email emailMarketingConsent consent_email consent_marketing deletedAt').sort({_id:1}).limit(MAX_SCAN+1).session(session).lean();
 if(leads.length>MAX_SCAN)fail(422,'Narrow the audience filters before continuing');
 const addresses=[...new Set(leads.map(l=>marketingEmail(l.email)).filter(Boolean))];
 const blocked=await EmailSuppression.find({email:{$in:addresses},active:true}).select('email').session(session).lean();
 return eligibleRecipients(leads,new Set(blocked.map(s=>s.email)));
}
// Every preference update writes the same unique address row, so conflicting withdrawals
// and re-consents are retried by the MongoDB transaction instead of silently overwriting each other.
async function addressLock(email,session){
 return EmailSuppression.findOneAndUpdate({email},{$inc:{revision:1},$setOnInsert:{active:false}},{upsert:true,new:true,session});
}
export async function blockAddress(email,reason,session,now=new Date()){
 await addressLock(email,session);
 await EmailSuppression.updateOne({email},{$set:{active:true,reason,blockedAt:now}},{session});
 await Lead.updateMany({email},{$set:{consent_email:false}},{session});
 await EmailDelivery.updateMany({email,status:'pending'},{$set:{status:'skipped',lastError:reason==='unsubscribe'?'UNSUBSCRIBED':'ADDRESS_SUPPRESSED',...(reason==='unsubscribe'?{unsubscribedAt:now}:{})}},{session});
}
export async function recordConsent(req,id,input){
 await runInTransaction(async session=>{
  const lead=await Lead.findOne({_id:id,deletedAt:null}).session(session);
  const email=marketingEmail(lead?.email);if(!email)fail(422,'Lead must have a valid email address');
  const suppression=await addressLock(email,session);
  if(input.optIn){
   if(suppression.active&&(!suppression.blockedAt||input.consentedAt<=suppression.blockedAt))fail(422,'Record new consent obtained after the address was suppressed');
   await EmailSuppression.updateOne({email},{$set:{active:false,clearedAt:new Date()}},{session});
   await Lead.updateOne({_id:id,email},{$set:{consent_marketing:true,consent_email:true,emailMarketingConsent:{email,evidence:input.evidence,consentedAt:input.consentedAt,recordedAt:new Date(),recordedBy:req.user.id}}},{session});
  }else await blockAddress(email,'unsubscribe',session);
  await audit(req,input.optIn?'marketing_opt_in':'marketing_opt_out','lead',id,{after:{evidence:input.evidence,consentedAt:input.consentedAt}},session);
 });
}
export async function scheduleCampaign(req,id,date){
 let result;
 await runInTransaction(async session=>{
  const campaign=await EmailCampaign.findOneAndUpdate({_id:id,status:'approved'},{$set:{status:'scheduled',scheduledAt:date,scheduledBy:req.user.id}},{new:true,session});
  if(!campaign)fail(409,'Only an approved campaign can be scheduled');
  if(campaign.category==='property_advertisement'&&!await checkEstate(campaign.estateId,session,true))fail(409,'Estate is locked by title due diligence');
  const recipients=await audienceRecipients(campaign.audience,session);
  if(!recipients.length)fail(422,'No eligible recipients with verified marketing email consent');
  if(recipients.length>MAX_CAMPAIGN_RECIPIENTS)fail(422,'Narrow the audience to '+MAX_CAMPAIGN_RECIPIENTS+' recipients or fewer');
  await EmailDelivery.insertMany(recipients.map(r=>({...r,campaign:id,scheduledAt:date})),{session});
  await EmailCampaign.updateOne({_id:id},{$set:{recipientCount:recipients.length}},{session});
  await audit(req,'email_campaign_scheduled','email_marketing',id,{after:{scheduledAt:date,recipientCount:recipients.length}},session);
  result={recipientCount:recipients.length,scheduledAt:date};
 });return result;
}
export async function finishCampaign(id){
 if(!await EmailDelivery.exists({campaign:id,status:{$in:['pending','sending']}}))await EmailCampaign.updateOne({_id:id,status:{$in:['scheduled','sending']}},{$set:{status:'completed',completedAt:new Date()}});
}
export async function cancelCampaign(req,id){
 await runInTransaction(async session=>{
  const c=await EmailCampaign.findOneAndUpdate({_id:id,status:{$in:['draft','submitted','approved','rejected','scheduled','sending']}},{$set:{status:'cancelled',completedAt:new Date()}},{session});
  if(!c)fail(409,'Campaign cannot be cancelled');
  await EmailDelivery.updateMany({campaign:id,status:'pending'},{$set:{status:'cancelled'}},{session});
  await audit(req,'email_campaign_cancelled','email_marketing',id,{},session);
 });
}
export async function campaignReports(campaigns){
 const rows=await EmailDelivery.aggregate([{$match:{campaign:{$in:campaigns.map(c=>c._id)}}},{$group:{_id:{campaign:'$campaign',status:'$status'},count:{$sum:1},unsubscribed:{$sum:{$cond:[{$ifNull:['$unsubscribedAt',false]},1,0]}}}}]);
 const map=new Map();
 for(const r of rows){const key=String(r._id.campaign),counts=map.get(key)||{unsubscribed:0};counts[r._id.status]=r.count;counts.unsubscribed+=r.unsubscribed;map.set(key,counts);}
 return campaigns.map(c=>({...c,report:map.get(String(c._id))||{}}));
}
