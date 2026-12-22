import {Router} from 'express';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import {checkEstate} from './workflow.js';
import {EmailCampaign,EmailTemplate,EmailSuppression,EmailDelivery} from './emailMarketingModels.js';
import {allowed,fail,idValid} from './access.js';
import {audit} from './models.js';
import {runInTransaction} from '../services/tx.js';
import {campaignInput,templateInput,consentInput,audienceInput,eligibleLead,campaignSchedule,marketingEmail,regex,MAX_CAMPAIGN_RECIPIENTS} from './emailMarketingRules.js';
import {audienceRecipients,campaignReports,recordConsent,scheduleCampaign,cancelCampaign} from './emailMarketingService.js';
import {drainMarketing,marketingConfigured} from './emailMarketingWorker.js';
const router=Router();
const valid=(fn,v)=>{try{return fn(v);}catch(e){fail(422,e.message);}};
const id=req=>{if(!idValid(req.params.id))fail(400,'Invalid record reference');return req.params.id;};
async function permit(req,action='read',leadAction){
 const p=await allowed(req,'email_marketing',action);
 if(p.scope!=='all')fail(403,'Campaigns require all-campaign access');
 if(leadAction&&(await allowed(req,'lead',leadAction)).scope!=='all')fail(403,'Campaign audiences require all-lead access');
}
router.get('/',async(req,res)=>{
 await permit(req);
 const campaigns=await EmailCampaign.find().sort({createdAt:-1}).limit(200).lean();
 res.json({campaigns:await campaignReports(campaigns),configured:marketingConfigured(),maxRecipients:MAX_CAMPAIGN_RECIPIENTS});
});
router.get('/campaigns/:id/deliveries',async(req,res)=>{await permit(req,'read','read');const campaign=id(req);if(!await EmailCampaign.exists({_id:campaign}))fail(404,'Campaign not found');const page=Math.max(0,Math.min(19,Number.parseInt(String(req.query.page||'0'),10)||0));const deliveries=await EmailDelivery.find({campaign}).sort({_id:1}).skip(page*100).limit(100).select('email status sentAt bouncedAt unsubscribedAt lastError').lean();res.json({deliveries,page});});
router.get('/templates',async(req,res)=>{await permit(req);res.json({templates:await EmailTemplate.find().sort({name:1}).limit(200).lean()});});
router.post('/templates',async(req,res)=>{await permit(req,'create');const input=valid(templateInput,req.body);let template;await runInTransaction(async session=>{[template]=await EmailTemplate.create([{...input,createdBy:req.user.id}],{session});await audit(req,'email_template_created','email_marketing',template.id,{},session);});res.status(201).json({template});});
router.patch('/templates/:id',async(req,res)=>{await permit(req,'edit');const input=valid(templateInput,req.body);let template;await runInTransaction(async session=>{template=await EmailTemplate.findByIdAndUpdate(id(req),{$set:input},{new:true,session});if(!template)fail(404,'Template not found');await audit(req,'email_template_updated','email_marketing',template.id,{},session);});res.json({template});});
router.post('/audience/preview',async(req,res)=>{await permit(req,'read','read');const audience=valid(audienceInput,req.body);res.json({count:(await audienceRecipients(audience)).length,maxRecipients:MAX_CAMPAIGN_RECIPIENTS});});
router.get('/estates',async(req,res)=>{await permit(req,'read','read');res.json({estates:await EnterpriseRecord.find({kind:'estate',deletedAt:null}).select('title').sort({title:1}).limit(500).lean()});});
router.get('/staff',async(req,res)=>{await permit(req,'read','read');res.json({users:await User.find({active:true,$or:[{role:{$in:['admin','super_admin','sales_head','manager','telesales_supervisor','telesales','rep','field_sales']}},{assignedRoles:{$in:['sales_head','telesales_supervisor','telesales','field_sales']}}]}).select('name role assignedRoles').sort({name:1}).lean()});});
router.get('/consents',async(req,res)=>{
 await permit(req,'edit','edit');
 const q=String(req.query.q||'').trim().slice(0,200);if(!q)return res.json({leads:[]});
 const leads=await Lead.find({deletedAt:null,$or:[{email:regex(q)},{name:regex(q)}]}).select('name email consent_email consent_marketing emailMarketingConsent').limit(50).lean();
 const blocked=await EmailSuppression.find({email:{$in:leads.map(l=>marketingEmail(l.email)).filter(Boolean)},active:true}).select('email reason blockedAt').lean();
 const map=new Map(blocked.map(s=>[s.email,s]));
 res.json({leads:leads.map(l=>({...l,eligible:Boolean(eligibleLead(l)&&!map.has(marketingEmail(l.email))),suppression:map.get(marketingEmail(l.email))?.reason||null}))});
});
router.post('/consents/:id',async(req,res)=>{await permit(req,'edit','edit');await recordConsent(req,id(req),valid(consentInput,req.body));res.json({ok:true});});
router.post('/campaigns',async(req,res)=>{await permit(req,'create','read');const input=valid(campaignInput,req.body);let campaign;await runInTransaction(async session=>{[campaign]=await EmailCampaign.create([{...input,createdBy:req.user.id}],{session});await audit(req,'email_campaign_created','email_marketing',campaign.id,{},session);});res.status(201).json({campaign});});
router.patch('/campaigns/:id',async(req,res)=>{
 await permit(req,'edit','read');const input=valid(campaignInput,req.body);let campaign;
 await runInTransaction(async session=>{campaign=await EmailCampaign.findOneAndUpdate({_id:id(req),status:{$in:['draft','rejected']}},{$set:{...input,status:'draft'},$unset:{approvedBy:1,approvedAt:1,rejectionReason:1}},{new:true,session});if(!campaign)fail(409,'Only draft or rejected campaigns can be edited');await audit(req,'email_campaign_updated','email_marketing',campaign.id,{},session);});res.json({campaign});
});
async function transition(req,from,to,action,extra={}){
 let campaign;await runInTransaction(async session=>{
  campaign=await EmailCampaign.findOneAndUpdate({_id:id(req),status:{$in:from}},{$set:{...extra,status:to},...(to==='submitted'?{$unset:{rejectionReason:1,approvedAt:1,approvedBy:1}}:{})},{new:true,session});
  if(!campaign)fail(409,'Campaign status changed or action is not available');
  if(to==='submitted'||to==='approved'){if(campaign.category==='property_advertisement'&&!await checkEstate(campaign.estateId,session,true))fail(409,'Estate is locked by title due diligence');if(to==='approved'&&campaign.category==='general'&&req.body?.nonPropertyConfirmed!==true)fail(422,'Confirm that general marketing contains no property-specific claims');}
  await audit(req,action,'email_marketing',campaign.id,{after:{status:to,...extra}},session);
 });return campaign;
}
router.post('/campaigns/:id/submit',async(req,res)=>{await permit(req,'edit','read');res.json({campaign:await transition(req,['draft','rejected'],'submitted','email_campaign_submitted')});});
router.post('/campaigns/:id/approve',async(req,res)=>{await permit(req,'approve');if(req.body?.confirm!==true)fail(422,'Confirm review of campaign content, claims, audience and links');res.json({campaign:await transition(req,['submitted'],'approved','email_campaign_approved',{approvedBy:req.user.id,approvedAt:new Date()})});});
router.post('/campaigns/:id/reject',async(req,res)=>{await permit(req,'approve');const reason=req.body?.reason;if(typeof reason!=='string'||!reason.trim()||reason.length>2000)fail(422,'Enter a rejection reason');res.json({campaign:await transition(req,['submitted'],'rejected','email_campaign_rejected',{rejectionReason:reason.trim()})});});
router.post('/campaigns/:id/send',async(req,res)=>{await permit(req,'edit','read');if(!marketingConfigured())fail(503,'SMTP and unsubscribe signing must be configured');const date=valid(campaignSchedule,req.body);const result=await scheduleCampaign(req,id(req),date);let delivery=null;if(req.body.when==='now'){try{delivery=await drainMarketing(id(req));}catch{delivery={queued:true};}}res.json({...result,delivery});});
router.post('/campaigns/:id/cancel',async(req,res)=>{await permit(req,'edit');await cancelCampaign(req,id(req));res.json({ok:true});});
export default router;
