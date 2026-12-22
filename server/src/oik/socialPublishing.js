import {Router} from 'express';
import {z} from 'zod';
import Connector from '../models/Connector.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import {runInTransaction} from '../services/tx.js';
import {getApprovedWhatsAppTemplates,selectVerifiedTemplate} from '../services/whatsappTemplates.js';
import {decryptSecret} from '../services/crypto.js';
import {resolveFacebookPage} from '../services/facebookPublishing.js';
import {publishToPlatform} from '../routes/marketing.js';
import {instagramVideo,instagramContinuation} from '../services/instagramVideoPublishing.js';
import {audit} from './models.js';
import {mediaTypes,mediaError,MAX_CHUNK_BASE64,mediaPreviewPath,galleryError,FACEBOOK_GALLERY_LIMIT} from './socialMediaUpload.js';
import {startMedia,appendMedia,finishMedia,readyMedia,bindMedia,approvedMedia,previewMedia} from './socialMediaStorage.js';
import {allowed,scoped,load,fail,hardRole,role,serialize,grants,permittedRole} from './access.js';
import {create,checkMarketingProperty} from './workflow.js';
import {dispatchPlan,scheduledSnapshotFilter} from './socialDispatchRules.js';
import {accountRolesFor,roleFor,accountRoleFor} from './policy.js';
import {CONTENT_CATEGORIES,PROPERTY_CATEGORY,marketingScope} from './marketingContentRules.js';
import {getSocialChannelSettings} from './socialConnections.js';
import {enabledDestinations} from './socialConnectionRules.js';
import {destinations,sameDestination,publicationStatus,SOCIAL_PUBLISH_ROLES,SOCIAL_REVIEW_ROLES,socialPublisherAuthority} from './socialPublishingRules.js';

const router=Router();
const activeConnectors=()=>Connector.find({provider:{$in:['meta','linkedin']},status:{$in:['connected','expiring']}}).sort({updatedAt:-1,_id:-1});
const atomic=async fn=>{let value;await runInTransaction(async session=>{value=await fn(session);});return value;};
const schema=z.object({
 title:z.string().trim().min(1).max(200),category:z.enum(CONTENT_CATEGORIES.map(c=>c.id)).default(PROPERTY_CATEGORY),estateId:z.string().optional(),unitId:z.string().optional(),
 destination:z.string().min(1).max(300),content:z.string().trim().min(1).max(3000).optional(),
 mediaUrl:z.string().url().max(2000).optional(),mediaType:z.enum(['none','image','video']).default('none'),
 mediaAsset:z.object({assetId:z.string().uuid()}).strict().optional(),
 mediaAssets:z.array(z.object({assetId:z.string().uuid()}).strict()).min(2).max(FACEBOOK_GALLERY_LIMIT).optional(),
 scheduledAt:z.string().datetime().optional(),
 recipients:z.array(z.string().regex(/^\+[1-9]\d{7,14}$/)).max(50).optional(),
 templateId:z.string().regex(/^\d{1,64}$/).optional(),templateFingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();
async function consent(req,recipients,session=null,action='edit'){
 // The Social Media Manager can validate explicitly entered recipient numbers without browsing lead records.
 const filter=(await grants(req,'marketing_item',action,['social_media_manager'])).some(g=>g.role==='social_media_manager')?{deletedAt:null}:await scoped(req,'lead',session);
 const rows=await Lead.find({...filter,consent_whatsapp:true,$and:[{$or:[{normalised_phone:{$in:recipients}},{phone:{$in:recipients}}]}]}).select('phone normalised_phone').session(session).lean();
 const numbers=new Set(rows.flatMap(l=>[l.phone,l.normalised_phone].filter(Boolean).map(v=>String(v).replace(/\D/g,''))));
 if(recipients.some(n=>!numbers.has(n.replace(/\D/g,''))))fail(422,'Every WhatsApp recipient must be an accessible active CRM lead with recorded WhatsApp consent');
}
async function bound(saved){
 const connectors=await activeConnectors();
 const current=enabledDestinations(destinations(connectors),await getSocialChannelSettings()).find(x=>x.key===saved.key);
 if(!sameDestination(saved,current))fail(409,'Approved destination is no longer configured or has changed; submit a new approval');
 if(saved.platform==='facebook'){
  const page=resolveFacebookPage(connectors,saved.target);
  const token=decryptSecret(page.pageAccessToken);
  if(!token)fail(409,'Approved Facebook Page token is unavailable');
  return {facebook:{page,token}};
 }
 // TikTok uses the existing configured token, fingerprint-bound to its approval.
 if(saved.platform==='tiktok')return {connector:{provider:'tiktok'}};
 const connector=connectors.find(c=>String(c._id)===saved.connectorId);
 if(!connector)fail(409,'Approved connector is unavailable');
 return {connector};
}
async function discoverTemplates(d,connector){
 try{return await getApprovedWhatsAppTemplates({wabaId:connector.config?.whatsappBusinessAccountId||process.env.WHATSAPP_BUSINESS_ACCOUNT_ID,phoneId:d.target,token:process.env.WHATSAPP_ACCESS_TOKEN||decryptSecret(connector.accessToken),version:process.env.META_GRAPH_API_VERSION||'v27.0'});}
 catch(e){fail(e.status||502,e.status?e.message:'WhatsApp template discovery could not be verified');}
}
function verifiedTemplate(result,id,fingerprint){
 try{return selectVerifiedTemplate(result,id,fingerprint);}catch(e){fail(409,e.message);}
}
router.get('/whatsapp-templates',async(req,res)=>{
 await allowed(req,'marketing_item','create');
 const key=z.string().min(1).max(300).parse(req.query.destination);
 const d=enabledDestinations(destinations(await activeConnectors()),await getSocialChannelSettings()).find(x=>x.key===key&&x.platform==='whatsapp');
 if(!d)fail(422,'Choose an available WhatsApp destination');
 const {connector}=await bound(d);
 res.set('Cache-Control','no-store');res.json(await discoverTemplates(d,connector));
});
router.get('/',async(req,res)=>{
 const p=await allowed(req,'marketing_item');
 const filter=await scoped(req,'marketing_item');
 const rows=await EnterpriseRecord.find({...filter,'details.socialPublication':{$exists:true}}).sort({createdAt:-1}).limit(100);
 const choices=await activeConnectors(),channels=await getSocialChannelSettings();
 res.json({mediaUploadEnabled:p.create,contentCategories:CONTENT_CATEGORIES,records:rows.map(row=>serialize(req,'marketing_item',row)),channels,destinations:enabledDestinations(destinations(choices),channels).map(({version,...d})=>d),role:role(req),canManageConnections:role(req)==='admin',canSubmit:p.create,assignedRoles:accountRolesFor(req.user),canReview:(await grants(req,'marketing_item','approve',SOCIAL_REVIEW_ROLES)).length>0,canPublish:(await grants(req,'marketing_item','edit',SOCIAL_PUBLISH_ROLES)).length>0});
});
router.post('/media-upload',async(req,res)=>{
 await allowed(req,'marketing_item','create');
 const v=z.object({destination:z.string().min(1).max(300),mediaType:z.enum(['image','video']),mime:z.string().max(100),size:z.number().int().positive()}).strict().parse(req.body);
 const d=enabledDestinations(destinations(await activeConnectors()),await getSocialChannelSettings()).find(x=>x.key===v.destination);
 if(!d||!mediaTypes(d.platform).includes(v.mediaType))fail(422,'Choose an available destination that supports this media type');
 res.status(201).json(await startMedia(req,d,v));
});
router.post('/media/:id/chunk',async(req,res)=>{
 const v=z.object({index:z.number().int().nonnegative(),data:z.string().min(1).max(MAX_CHUNK_BASE64)}).strict().parse(req.body);
 res.json(await appendMedia(req,req.params.id,v.index,v.data));
});
router.post('/media/:id/finish',async(req,res)=>res.json(await finishMedia(req,req.params.id)));
router.get('/media/:id/preview',previewMedia);
router.post('/',async(req,res)=>{
 await allowed(req,'marketing_item','create');
 const v=schema.parse(req.body);
 const scope=marketingScope(v.category,v.estateId,v.unitId);if(scope.error)fail(422,scope.error);
 const d=enabledDestinations(destinations(await activeConnectors()),await getSocialChannelSettings()).find(x=>x.key===v.destination);
 if(!d)fail(422,'Choose an available connected destination');
 const recipients=Array.from(new Set(v.recipients||[]));
 if(v.scheduledAt&&new Date(v.scheduledAt)<=new Date())fail(422,'Choose a future scheduled time');
 const binding=await bound(d);
 let whatsapp,content=v.content;
 if(d.platform==='whatsapp'){
  if(!recipients.length||!v.templateId||!v.templateFingerprint)fail(422,'Select an approved WhatsApp template and recipients');
  const result=await discoverTemplates(d,binding.connector);
  const template=verifiedTemplate(result,v.templateId,v.templateFingerprint);
  content=template.preview;
  whatsapp={recipients,templateName:template.name,language:template.language,templateId:template.id,templateFingerprint:template.fingerprint,wabaId:result.wabaId,template};
 }
 if(!content)fail(422,'Enter post content');
 const galleryProblem=galleryError(d.platform,v.mediaType,v.mediaUrl,v.mediaAsset,v.mediaAssets);if(galleryProblem)fail(422,galleryProblem);
 const error=mediaError(d.platform,v.mediaType,v.mediaUrl,v.mediaAsset?.assetId||v.mediaAssets?.[0]?.assetId,content);if(error)fail(422,error);
 const row=await atomic(async session=>{
  if(d.platform==='whatsapp')await consent(req,recipients,session,'create');
  const attachments=[];
  for(const a of v.mediaAssets|| (v.mediaAsset?[v.mediaAsset]:[]))attachments.push(await readyMedia(req,a.assetId,d,v.mediaType,session));
  const asset=attachments[0];
  const mediaReference=asset?mediaPreviewPath(asset.assetId):v.mediaUrl;
  const created=await create(req,'marketing_item',{title:v.title,details:{...(v.estateId?{estateId:v.estateId}:{}),...(v.unitId?{unitId:v.unitId}:{}),channel:d.platform,content,...(mediaReference?{mediaReference}:{})}},session,{
   category:scope.id,destination:d,mediaType:v.mediaType,scheduledAt:v.scheduledAt||null,...(v.mediaAssets?{mediaAssets:attachments}:asset?{mediaAsset:asset}:{}),
   ...(whatsapp?{whatsapp}:{})
  });
  for(const a of attachments)await bindMedia(req,a.assetId,created.id,session);
  return created;
 });
 res.status(201).json({record:serialize(req,'marketing_item',row)});
});
async function checkReady(req,id,session,mode,scheduleAt,snapshot=null){
 hardRole(req,...SOCIAL_PUBLISH_ROLES);
 const doc=await load(req,'marketing_item',id,session,'edit',SOCIAL_PUBLISH_ROLES);
 const x=doc.details,s=x.socialPublication;
 if(!s||!x.approvalReference||!x.reviewerId)fail(409,'A current compliance approval is required');
 if(mode==='due'&&(!snapshot||String(s.publisherId)!==String(snapshot.details.socialPublication.publisherId)||s.scheduledAt!==snapshot.details.socialPublication.scheduledAt||+doc.updatedAt!==+snapshot.updatedAt))fail(409,'Scheduled post changed; the next due batch will recheck it');
 let plan;
 if(mode==='instagram_continue'){
  const error=instagramContinuation(doc.status,x.channel,s.mediaType,s.result,s.completedAt);if(error)fail(409,error);
  plan={status:'publishing',scheduledAt:s.scheduledAt||null,action:'social_instagram_continue'};
 }else{plan=dispatchPlan(doc.status,s.scheduledAt,mode,scheduleAt);if(plan.error)fail(409,plan.error);}
 if(!(await getSocialChannelSettings(session))[x.channel])fail(409,'This publishing channel is disabled by the administrator');
 const scope=await checkMarketingProperty(x,session);
 if(!scope.requiresEstate&&x.nonPropertyConfirmed!==true)fail(409,'Compliance must confirm the non-property classification');
 if(x.channel==='whatsapp'){if(!s.whatsapp?.templateFingerprint||!s.whatsapp?.templateId||!s.whatsapp?.wabaId)fail(409,'Legacy WhatsApp post: select the current Meta template and submit for approval again');await consent(req,s.whatsapp.recipients,session);}
 if(['image','video'].includes(s.mediaType))await approvedMedia(doc,session);
 return {doc,plan};
}
// Claim and audit BEFORE network IO. Never replay an ambiguous attempt automatically.
async function claim(req,id,mode='legacy',scheduleAt=null,snapshot=null){
 return atomic(async session=>{
  const {doc,plan}=await checkReady(req,id,session,mode,scheduleAt,snapshot);
  const s=doc.details.socialPublication;
  const before={status:doc.status,scheduledAt:s.scheduledAt||null,publisherAuthority:s.publisherAuthority||null};
  doc.status=plan.status;s.scheduledAt=plan.scheduledAt;s.publisherId=req.user.id;s.publisherAuthority=socialPublisherAuthority(await permittedRole(req,'marketing_item','edit',SOCIAL_PUBLISH_ROLES));s.requestedAt=new Date().toISOString();
  doc.updatedBy=req.user.id;doc.markModified('details');await doc.save({session});
  await audit(req,plan.action,'marketing_item',id,{before,after:{status:doc.status,scheduledAt:s.scheduledAt,destination:s.destination.key,publisherAuthority:s.publisherAuthority}},session);
  return doc;
 });
}
async function deliver(req,doc,continueInstagram=false){
 if(doc.status==='scheduled')return doc;
 const x=doc.details,s=x.socialPublication;
 let status,result=null,message=null;
 try{
  const binding=await bound(s.destination);
  const mediaUrl=['image','video'].includes(s.mediaType)?await approvedMedia(doc):(x.mediaReference||null);
  // Consent was checked in the claim transaction and is checked again immediately before sending.
  if(x.channel==='whatsapp'){
   await consent(req,s.whatsapp.recipients);
   const result=await discoverTemplates(s.destination,binding.connector);
   if(result.wabaId!==s.whatsapp.wabaId)fail(409,'WhatsApp account changed');
   const template=verifiedTemplate(result,s.whatsapp.templateId,s.whatsapp.templateFingerprint);
   if(template.name!==s.whatsapp.templateName||template.language!==s.whatsapp.language||template.preview!==x.content)fail(409,'WhatsApp approval changed');
  }
  try{
   const post={content:x.content,...(Array.isArray(mediaUrl)?{mediaUrls:mediaUrl}:{mediaUrl}),mediaType:s.mediaType,targets:{[x.channel]:s.destination.target},whatsapp:s.whatsapp};
   if(x.channel==='instagram'&&s.mediaType==='video'){
    const connector=binding.connector,page=connector.pages?.find(p=>p.instagramAccountId===s.destination.target);
    const token=decryptSecret(page?.pageAccessToken)||decryptSecret(connector.accessToken);
    result=await instagramVideo({graphVersion:process.env.META_GRAPH_API_VERSION||'v27.0',accountId:s.destination.target,token,mediaUrl:post.mediaUrl,caption:post.content,...(continueInstagram?{containerId:s.result.containerId}:{})});
    status=result.status;
    if(status==='processing')message='Instagram is processing this video. Wait at least one minute, then use Complete Instagram publication.';
    if(status==='failed')message='Instagram reports that this media container failed or expired. Check the provider before creating a new post.';
   }else{
    result=await publishToPlatform(post,x.channel,binding.facebook,binding.connector);
    status=publicationStatus(x.channel,result);
   }
  }catch{if(continueInstagram)result=s.result;status='delivery_uncertain';message='Provider request did not return a confirmed result. Check the destination before submitting again.';}
 }catch{if(continueInstagram)result=s.result;status='blocked';message='Destination, credentials, consent, approved template or approved media changed or could not be verified before dispatch. Submit a new approval after resolving the issue.';}
 return atomic(async session=>{
  const row=await EnterpriseRecord.findOne({_id:doc._id,kind:'marketing_item',status:'publishing'}).session(session);
  if(!row)fail(409,'Publishing state changed; check the destination');
  row.status=status;
  Object.assign(row.details.socialPublication,{result,message,completedAt:new Date().toISOString()});
  if(status==='published')row.details.publicationDate=new Date();
  row.markModified('details');await row.save({session});
  await audit(req,'social_result','marketing_item',row.id,{after:{status,result,message}},session);
  return row;
 });
}
router.post('/:id/publish',async(req,res)=>{
 const body=z.object({mode:z.enum(['now']).optional()}).strict().parse(req.body||{});
 const row=await deliver(req,await claim(req,req.params.id,body.mode||'legacy'));
 res.json({record:serialize(req,'marketing_item',row)});
});
router.post('/:id/complete-instagram',async(req,res)=>{
 const row=await deliver(req,await claim(req,req.params.id,'instagram_continue'),true);
 res.json({record:serialize(req,'marketing_item',row)});
});
router.post('/:id/schedule',async(req,res)=>{
 const body=z.object({scheduledAt:z.string().datetime()}).strict().parse(req.body||{});
 if(new Date(body.scheduledAt)<=new Date())fail(422,'Choose a future scheduled date and time');
 const row=await claim(req,req.params.id,'schedule',body.scheduledAt);
 res.json({record:serialize(req,'marketing_item',row)});
});
router.post('/:id/cancel',async(req,res)=>{
 const row=await atomic(async session=>{
  hardRole(req,...SOCIAL_PUBLISH_ROLES);
  const doc=await load(req,'marketing_item',req.params.id,session,'edit',SOCIAL_PUBLISH_ROLES);
  if(!doc.details.socialPublication||doc.status!=='scheduled')fail(409,'Only scheduled posts can be cancelled');
  doc.status='cancelled';doc.updatedBy=req.user.id;await doc.save({session});
  await audit(req,'social_cancel','marketing_item',doc.id,{after:{status:'cancelled',publisherAuthority:socialPublisherAuthority(await permittedRole(req,'marketing_item','edit',SOCIAL_PUBLISH_ROLES))}},session);
  return doc;
 });
 res.json({record:serialize(req,'marketing_item',row)});
});
export async function runScheduledSocialPosts(now=new Date()){
 const rows=await EnterpriseRecord.find({kind:'marketing_item',deletedAt:null,status:'scheduled','details.socialPublication.scheduledAt':{$lte:now.toISOString()}}).sort({'details.socialPublication.scheduledAt':1,_id:1}).limit(5);
 let processed=0,blocked=0,errors=0;
 for(const row of rows){
  try{
   const staff=await User.findOne({_id:row.details.socialPublication.publisherId,active:true,mustSetPassword:{$ne:true}});
   if(!staff)fail(403,'Scheduling staff account is no longer active');
   const req={user:{id:staff.id,role:roleFor(staff.role),accountRole:accountRoleFor(staff.role),assignedRoles:accountRolesFor(staff),team:staff.team,clientId:staff.clientId},ip:null};
   await deliver(req,await claim(req,row.id,'due',null,row));processed++;
  }catch(e){
   if(e.status&&e.status<500){
    try{await atomic(async session=>{
     const doc=await EnterpriseRecord.findOneAndUpdate(scheduledSnapshotFilter(row),{$set:{status:'blocked','details.socialPublication.message':'Scheduled post no longer satisfies permission, consent or property controls'}},{session,new:true});
     if(doc){await audit({user:{role:'system'},ip:null},'social_schedule_blocked','marketing_item',doc.id,{after:{status:'blocked'}},session);blocked++;}
    });}catch{errors++;}
   }else errors++;
  }
 }
 return {processed,blocked,errors};
}
export default router;
