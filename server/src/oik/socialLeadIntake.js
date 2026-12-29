import {Router} from 'express';
import Lead from '../models/Lead.js';
import Connector from '../models/Connector.js';
import WebhookEvent from '../models/WebhookEvent.js';
import FieldMapping from '../models/FieldMapping.js';
import {getConnectorAdapter} from '../connectors/registry.js';
import {linkedinChallenge} from '../connectors/linkedin.js';
import {verifyHmacSignature} from '../services/crypto.js';
import {recordWebhookEvent} from '../services/ingestion.js';
import {normaliseEmail,normalisePhone} from '../services/normalize.js';
import {findDuplicate} from '../services/duplicates.js';
import {connectDB} from '../db.js';
import {runInTransaction} from '../services/tx.js';
import {audit} from './models.js';
import {enabled} from './policy.js';
import {metaCaptureRepairs} from './leadCaptureRules.js';
import {assignCapturedLeads} from './leadAutomation.js';
import {leadSyncSince,processLeadBatch} from './realtimeLeadRules.js';
import {autoFormPage,newMetaForms,discoveryPages,pendingInitialSync} from './metaFormDiscoveryRules.js';
import {META_INTEREST_RECOVERY_VERSION,LEAD_PROVIDERS,usableConnection,selectedLeadForm,controlledLeadFields,leadEventIdentity,metaInterestRepair,needsMetaInterestRecovery,scheduledLeadSyncDays,recoveryBackfillCheckpoint,dueLeadForms,recoveryFailureReason} from './socialLeadRules.js';
const system={user:{role:'system'},ip:null};
const prefix='oik:';
const active={status:{$in:['connected','expiring']},accessToken:{$ne:null}};
const eventFilter={provider:{$in:LEAD_PROVIDERS},externalId:/^oik:/};
const hookFor=(provider,id,pageId,formId)=>provider==='meta'?{leadgen_id:id,page_id:pageId,form_id:formId}:{linkedinResponseId:id,pageId,formId};
async function persistEvent(connector,identity,awaitingFormDiscovery=false){
 const {id,pageId,formId}=identity;
 const event=await recordWebhookEvent({provider:connector.provider,externalId:prefix+id,payload:{...hookFor(connector.provider,id,pageId,formId),id,pageId,formId},connectorId:connector._id,formId,eventType:'lead',awaitingFormDiscovery});
 if(event.status!=='processed'&&String(event.connectorId)!==String(connector._id)&&event.payload?.pageId===pageId&&event.payload?.formId===formId){
  return await WebhookEvent.findOneAndUpdate({_id:event._id,status:{$ne:'processed'},connectorId:event.connectorId},{$set:{connectorId:connector._id,attempts:0,deadLetter:false,nextRetryAt:null,status:'received',awaitingFormDiscovery}},{new:true})||await WebhookEvent.findById(event._id);
 }
 if(!awaitingFormDiscovery&&event.awaitingFormDiscovery&&event.status!=='processed'&&event.payload?.pageId===pageId&&event.payload?.formId===formId){
  return await WebhookEvent.findOneAndUpdate({_id:event._id,status:{$ne:'processed'},awaitingFormDiscovery:true,connectorId:connector._id},{$set:{awaitingFormDiscovery:false,nextRetryAt:null}},{new:true})||event;
 }
 return event;
}
// Release held identifiers only for forms now explicitly enabled by discovery
// or the admin. No lead is created outside the existing verified intake.
export async function releaseDiscoveredLeadReceipts(connector){
 const allowed=(connector.pages||[]).flatMap(p=>(p.forms||[]).filter(f=>selectedLeadForm(connector,p.pageId,f.formId)).map(f=>({'payload.pageId':p.pageId,'payload.formId':f.formId})));
 if(!allowed.length)return 0;
 const r=await WebhookEvent.updateMany({...eventFilter,provider:connector.provider,connectorId:connector._id,status:'received',awaitingFormDiscovery:true,$or:allowed},{$set:{awaitingFormDiscovery:false,nextRetryAt:null}});
 return r.modifiedCount||0;
}
async function discoverMetaForms(connector,pageId,{formId=null,deadline=Date.now()+6000,now=new Date()}={}){
 const page=autoFormPage(connector,pageId,now);if(!page)return {added:0,connector};
 let added=0;
 const pageFilter={pageId,enabled:true,pageAccessToken:page.pageAccessToken,autoImportNewLeadForms:{$ne:false}};
 const accountFilter={_id:connector._id,...active,accessToken:connector.accessToken,$or:[{tokenExpiresAt:null},{tokenExpiresAt:{$gt:now}}]};
 try{
  const result=await getConnectorAdapter('meta').discoverPageLeadForms({page,formId,deadline});
  for(const form of newMetaForms(connector,pageId,result.forms,now)){
   // Atomic append only: do not replace forms, resurrect disabled forms or
   // override a Page/token/auto-import setting changed during the API request.
   const r=await Connector.updateOne({...accountFilter,pages:{$elemMatch:{...pageFilter,forms:{$not:{$elemMatch:{formId:form.formId}}}}}},{$push:{'pages.$.forms':form}},{runValidators:true});
   added+=r.modifiedCount||0;
  }
  if(!formId)await Connector.updateOne({...accountFilter,pages:{$elemMatch:pageFilter}},{$set:{'pages.$.lastFormDiscoveryAt':now,'pages.$.lastFormDiscoveryError':result.complete?null:'Provider form pagination incomplete; will retry'}});
 }catch(error){
  if(!formId)await Connector.updateOne({...accountFilter,pages:{$elemMatch:pageFilter}},{$set:{'pages.$.lastFormDiscoveryAt':now,'pages.$.lastFormDiscoveryError':recoveryFailureReason(error)}});
  throw error;
 }
 const current=await Connector.findById(connector._id);
 if(current&&usableConnection(current,now))await releaseDiscoveredLeadReceipts(current);
 return {added,connector:current};
}
async function formMapping(connector,form,formId){
 let mapping=null;
 if(form.mappingId)mapping=await FieldMapping.findById(form.mappingId);
 if(!mapping)mapping=await FieldMapping.findOne({provider:connector.provider,formId});
 if(!mapping&&connector.defaultMappingId)mapping=await FieldMapping.findById(connector.defaultMappingId);
 return mapping;
}
function mapVerifiedLead(connector,identity,page,form,raw,mapping){
 if(String(raw?.id)!==identity.id||connector.provider==='meta'&&raw.form_id&&String(raw.form_id)!==identity.formId)throw Error('LEAD_IDENTITY_MISMATCH');
 const hook={...hookFor(connector.provider,identity.id,identity.pageId,identity.formId),pageId:identity.pageId,formId:identity.formId,pageName:page.pageName,formName:form.formName};
 const mapped=getConnectorAdapter(connector.provider).mapLead(raw,{hook,mapping});
 return controlledLeadFields(mapped,connector.provider,identity.id,page,form);
}
async function processEvent(event,rawOverride=null,createdIds=[]){
 if(event.status==='processed')return 'duplicate';
 let outcome='duplicate',createdId=null;
 try{
  const identity={id:event.payload.id,pageId:event.payload.pageId,formId:event.payload.formId};
  const connector=await Connector.findById(event.connectorId);
  const binding=selectedLeadForm(connector,identity.pageId,identity.formId);
  if(!binding)throw Error('LEAD_FORM_NOT_ENABLED');
  const adapter=getConnectorAdapter(connector.provider);
  const {page,form}=binding;
  const raw=rawOverride||await adapter.fetchLead({externalId:identity.id,connector,payload:hookFor(connector.provider,identity.id,identity.pageId,identity.formId)});
  const mapping=await formMapping(connector,form,identity.formId);
  const data=mapVerifiedLead(connector,identity,page,form,raw,mapping);
  const em=normaliseEmail(data.email),ph=normalisePhone(data.phone);
  const duplicate=await findDuplicate({email:em,phone:ph});
  await runInTransaction(async session=>{
   outcome='duplicate';createdId=null;
   // Serialize receipt and lead creation for the same provider identity.
   const locked=await WebhookEvent.findOneAndUpdate({_id:event._id,status:{$ne:'processed'}},{$inc:{attempts:1}},{new:true,session});
   if(!locked)return;
   const current=await Connector.findById(event.connectorId).session(session);
   if(!selectedLeadForm(current,identity.pageId,identity.formId))throw Error('LEAD_FORM_NOT_ENABLED');
   const old=await Lead.findOne({platform:{$in:connector.provider==='meta'?['facebook','instagram']:['linkedin']},platform_lead_id:identity.id}).session(session);
   let lead=old;
   if(!lead){
    lead=new Lead({...data,email:em,phone:ph||data.phone,normalised_email:em,normalised_phone:ph,validation_flags:[...(data.email&&!em?['invalid_email']:[]),...(data.phone&&!ph?['invalid_phone']:[])],is_duplicate:Boolean(duplicate),duplicate_of:duplicate?._id||null,duplicate_resolution:duplicate?'pending':null});
    lead.$locals.skipAutomation=true;await lead.save({session});
    await audit(system,'social_lead_received','lead',lead.id,{after:{provider:connector.provider,pageId:identity.pageId,formId:identity.formId}},session);
    outcome='created';createdId=lead.id;
   }else if(connector.provider==='meta'){
    const repairs=metaCaptureRepairs(identity,data,old._id);
    if(repairs.length)await Lead.bulkWrite(repairs,{ordered:false,session});
   }
   await WebhookEvent.updateOne({_id:event._id},{$set:{status:'processed',leadId:lead._id,processedAt:new Date(),deadLetter:false,nextRetryAt:null,awaitingFormDiscovery:false},$unset:{error:1}},{session});
  });
  if(createdId)createdIds.push(createdId);
  return outcome;
 }catch(error){
  const code=['LEAD_IDENTITY_MISMATCH','LEAD_FORM_NOT_ENABLED'].includes(error.message)?error.message:recoveryFailureReason(error);
  const latest=await WebhookEvent.findOneAndUpdate({_id:event._id,status:{$ne:'processed'}},{$inc:{attempts:1},$set:{status:'failed',error:code,lastAttemptAt:new Date(),nextRetryAt:new Date(Date.now()+5*60*1000)}},{new:true});
  if(latest?.attempts>=6)await WebhookEvent.updateOne({_id:event._id,status:'failed'},{$set:{deadLetter:true,nextRetryAt:null}});
  return latest?'failed':'duplicate';
 }
}
export function controlledSocialWebhook(provider){
 const router=Router();
 router.use((req,res,next)=>enabled()?next():next('router'));
 router.get('/',(req,res)=>{
  if(provider==='meta')return process.env.META_VERIFY_TOKEN&&req.query['hub.mode']==='subscribe'&&req.query['hub.verify_token']===process.env.META_VERIFY_TOKEN?res.type('text/plain').send(String(req.query['hub.challenge']||'')):res.sendStatus(403);
  const response=linkedinChallenge(req.query.challengeCode,req.query.applicationId);return response?res.json(response):res.sendStatus(400);
 });
 router.post('/',async(req,res)=>{
  const adapter=getConnectorAdapter(provider);
  const verified=provider==='meta'?Boolean(process.env.META_APP_SECRET&&verifyHmacSignature(req.rawBody,req.get('x-hub-signature-256'),process.env.META_APP_SECRET,{prefix:'sha256='})):adapter.verifyWebhook(req);
  if(!verified)return res.sendStatus(401);
  const items=adapter.parseWebhookEvents(req.body);if(!items.length)return res.sendStatus(200);
  await connectDB();const events=new Map(),held=new Map(),bindings=new Map(),received=new Set(),unmatched=new Set();
  // Persist each authorized identity before doing any provider I/O. Cache the
  // connector candidates per page, not across requests or tenants.
  for(const item of items){
   const identity=leadEventIdentity(provider,item);if(!identity)continue;
   if(!bindings.has(identity.pageId)){
    const candidates=await Connector.find({provider,...active,pages:{$elemMatch:{pageId:identity.pageId,enabled:true}}}).sort({updatedAt:-1}).limit(20);
    bindings.set(identity.pageId,candidates);
   }
   const candidates=bindings.get(identity.pageId);
   const c=candidates.find(c=>selectedLeadForm(c,identity.pageId,identity.formId));
   if(!c){
    // An unknown form on an already authorized, usable Meta Page is held
    // durably before discovery. Existing intentionally disabled forms remain
    // excluded. Only provider IDs are stored, never unverified lead answers.
    const known=candidates.find(c=>usableConnection(c)&&c.pages.some(p=>p.pageId===identity.pageId&&p.enabled&&(provider!=='meta'||p.pageAccessToken)));
    if(known){
     received.add(String(known._id));unmatched.add(String(known._id));
     const page=known.pages.find(p=>p.pageId===identity.pageId);
     if(provider==='meta'&&!page.forms.some(f=>f.formId===identity.formId)){
      const event=await persistEvent(known,identity,true);
      if(event.status!=='processed'&&event.awaitingFormDiscovery)held.set(String(event._id),{event,connector:known,identity});
     }
    }
    continue;
   }
   const event=await persistEvent(c,identity);
   events.set(String(event._id),event);received.add(String(c._id));
  }
  const at=new Date();
  // Diagnostic writes must not prevent a durable lead receipt being processed.
  await Promise.allSettled([...received].map(id=>Connector.updateOne({_id:id},{$max:{lastWebhookAt:at,...(unmatched.has(id)?{lastUnmatchedWebhookAt:at}:{})}})));
  const createdIds=[],deadline=Date.now()+10000;
  // Process known forms first so new-form discovery cannot delay a normal lead.
  const result=await processLeadBatch([...events.values()],e=>processEvent(e,null,createdIds),{deadline});
  // Discover unknown forms through the provider Page, only while budget
  // remains. A subsequent valid webhook or daily discovery can release holds.
  const resolved=new Map(),released=[];
  for(const [key,{event,connector,identity}] of held){
   if(Date.now()>=deadline)break;
   const formKey=String(connector._id)+':'+identity.pageId+':'+identity.formId;
   if(!resolved.has(formKey)){
    try{const found=await discoverMetaForms(connector,identity.pageId,{formId:identity.formId,deadline});resolved.set(formKey,found.connector);}catch{resolved.set(formKey,null);}
   }
   if(selectedLeadForm(resolved.get(formKey),identity.pageId,identity.formId)){
    const fresh=await WebhookEvent.findById(event._id);
    if(fresh&&!fresh.awaitingFormDiscovery){events.set(key,fresh);released.push(fresh);held.delete(key);}
   }
  }
  if(released.length){
   const more=await processLeadBatch(released,e=>processEvent(e,null,createdIds),{deadline});
   for(const k of ['created','duplicate','failed','queued'])result[k]+=more[k];
  }
  // New webhook traffic also helps drain older durable receipts. Work is
  // restricted to the same matched connectors and only due, non-dead events.
  if(events.size&&Date.now()<deadline){
   const connectorIds=[...new Set([...events.values()].map(e=>String(e.connectorId)))];
   const backlog=await WebhookEvent.find({...eventFilter,provider,connectorId:{$in:connectorIds},_id:{$nin:[...events.values()].map(e=>e._id)},status:{$in:['received','failed']},awaitingFormDiscovery:{$ne:true},deadLetter:{$ne:true},attempts:{$lt:6},$or:[{nextRetryAt:null},{nextRetryAt:{$lte:at}}]}).sort({createdAt:1}).limit(6);
   await processLeadBatch(backlog,e=>processEvent(e,null,createdIds),{deadline});
  }
  if(createdIds.length)await assignCapturedLeads(createdIds,{budgetMs:6000});
  // Acknowledgement means durably accepted, not necessarily fully processed.
  res.status(200).json({ok:true,received:events.size+held.size,awaitingFormDiscovery:held.size,...result});
 });
 return router;
}
const stats=()=>({created:0,duplicate:0,failed:0,fetched:0});
export async function syncLeadForm(connector,pageId,formId,{days=0,today=false,now=new Date()}={}){
 const binding=selectedLeadForm(connector,pageId,formId);if(!binding)throw Error('Lead form is not enabled or account is disconnected');
 const {page,form}=binding;
 const since=leadSyncSince(form,{days,today,now});
 const recovery=days===90&&needsMetaInterestRecovery(connector,form);
 const result={...stats(),queued:0,interestUpdated:0,recoveryCompleted:false};const createdIds=[];
 const formPath='pages.$[p].forms.$[f].';
 const attemptFilter={_id:connector._id,...active,accessToken:connector.accessToken};
 const formFilters=[{'p.pageId':pageId,'p.enabled':true},{'f.formId':formId,'f.enabled':true}];
 const attemptUpdate=await Connector.updateOne({...attemptFilter,pages:{$elemMatch:{pageId,enabled:true,forms:{$elemMatch:{formId,enabled:true,...(recovery?{$or:[{recoveryAttemptState:{$ne:'running'}},{recoveryBackfillAttemptAt:{$lte:new Date(+now-120000)}}],$and:[{$or:[{recoveryBackfillVersion:{$lt:META_INTEREST_RECOVERY_VERSION}},{recoveryBackfillVersion:{$exists:false}}]}]}:{})}}}}},{$set:{[formPath+'lastAttemptAt']:now,...(recovery?{[formPath+'recoveryBackfillAttemptAt']:now,[formPath+'recoveryAttemptState']:'running',[formPath+'recoveryLastError']:null}:{})},...(recovery?{$inc:{[formPath+'recoveryAttemptCount']:1}}:{})},{arrayFilters:formFilters});
 if(!attemptUpdate.matchedCount)return {...result,failed:1,incomplete:true};
 const recordOutcome=async(state,error=null)=>{
  await Connector.updateOne(attemptFilter,{$set:{[formPath+'lastSyncError']:error,...(recovery?{[formPath+'recoveryAttemptState']:state,[formPath+'recoveryLastError']:error}:{})}},{arrayFilters:[formFilters[0],{...formFilters[1],'f.lastAttemptAt':now}]});
 };
 try{
 const items=await getConnectorAdapter(connector.provider).pollLeads({connector,page,form,since,strictComplete:true});
 // Store verified identifiers in bulk so a large provider response cannot starve on its first items.
 const accepted=[];
 for(const item of items){
  const identity=leadEventIdentity(connector.provider,{...item,payload:{linkedinResponseId:item.externalId}});
  if(!identity||identity.pageId!==pageId||identity.formId!==formId){result.failed++;continue;}
  accepted.push({identity,raw:item.raw});
 }
 result.fetched=accepted.length;
 if(accepted.length){
  const keys=accepted.map(({identity})=>prefix+identity.id);
  const operations=accepted.map(({identity:{id,pageId,formId}})=>({updateOne:{filter:{provider:connector.provider,externalId:prefix+id},update:{$setOnInsert:{provider:connector.provider,externalId:prefix+id,payload:{...hookFor(connector.provider,id,pageId,formId),id,pageId,formId},connectorId:connector._id,formId,eventType:'lead',status:'received',attempts:0,deadLetter:false,nextRetryAt:null}},upsert:true}}));
  try{await WebhookEvent.bulkWrite(operations,{ordered:false});}catch(error){if(!error.writeErrors?.length||error.writeErrors.some(e=>e.code!==11000))throw error;}
  const events=await WebhookEvent.find({provider:connector.provider,externalId:{$in:keys}});
  const byId=new Map(events.map(event=>[event.externalId,event]));
  // Repeated Meta backfills may repair previously processed leads without reopening events.
  // Batch exact-identity updates and never create or overwrite a lead.
  if(connector.provider==='meta'&&days){
   const mapping=await formMapping(connector,form,formId);
   const repairs=[],captureRepairs=[];
   for(const {identity,raw} of accepted){
    const event=byId.get(prefix+identity.id);
    if(event?.status!=='processed'||!event.leadId||event.payload?.pageId!==identity.pageId||event.payload?.formId!==identity.formId)continue;
    if(String(raw?.id)!==identity.id||(raw.form_id&&String(raw.form_id)!==identity.formId)){result.failed++;continue;}
    const data=mapVerifiedLead(connector,identity,page,form,raw,mapping);
    const repair=metaInterestRepair(identity,data.custom_fields.interest,event.leadId);
    if(repair)repairs.push(repair);
    captureRepairs.push(...metaCaptureRepairs(identity,data,event.leadId));
   }
   if(repairs.length||captureRepairs.length)await runInTransaction(async session=>{
    const current=await Connector.findById(connector._id).session(session);
    if(!selectedLeadForm(current,pageId,formId))throw Error('LEAD_FORM_NOT_ENABLED');
    if(repairs.length){const repaired=await Lead.bulkWrite(repairs,{ordered:false,session});result.interestUpdated=repaired.modifiedCount||0;}
    if(captureRepairs.length)await Lead.bulkWrite(captureRepairs,{ordered:false,session});
   });
  }
  const deadline=Date.now()+8000;
  for(const {identity,raw} of accepted){
   let event=byId.get(prefix+identity.id);
   if(!event||event.payload?.pageId!==identity.pageId||event.payload?.formId!==identity.formId){result.failed++;continue;}
   if(event.status==='processed'){result.duplicate++;continue;}
   if(String(event.connectorId)!==String(connector._id))event=await persistEvent(connector,identity);
   if(Date.now()>deadline){if(event.deadLetter||event.attempts>=6)result.failed++;else result.queued++;continue;}
   result[await processEvent(event,raw,createdIds)]++;
  }
 }
 // An advanced cursor means every result was durably stored, not necessarily processed yet.
 if(!result.failed){
  const checkpoint=recoveryBackfillCheckpoint(connector,form,days,result,now);
  const updated=await Connector.updateOne({_id:connector._id,...active,accessToken:connector.accessToken,pages:{$elemMatch:{pageId,enabled:true,forms:{$elemMatch:{formId,enabled:true,...(recovery?{recoveryBackfillAttemptAt:now,recoveryAttemptState:'running'}:{})}}}}},{$set:{...(!today?{'pages.$[p].forms.$[f].lastSyncedAt':now}:{}),[formPath+'lastSyncError']:null,...(days?{'pages.$[p].forms.$[f].lastBackfillAt':now}:{}),lastPollAt:now,...Object.fromEntries(Object.entries(checkpoint).map(([key,value])=>['pages.$[p].forms.$[f].'+key,value])),...(checkpoint.recoveryBackfillVersion?{[formPath+'recoveryAttemptState']:'complete',[formPath+'recoveryLastError']:null}:{})}},{arrayFilters:[formFilters[0],{...formFilters[1],...(recovery?{'f.recoveryBackfillAttemptAt':now}:{})}]});
  if(!updated.matchedCount)result.failed++;
  else result.recoveryCompleted=Boolean(checkpoint.recoveryBackfillVersion);
 }
 if(result.failed)await recordOutcome('failed',result.failed+' lead record(s) could not be safely stored or processed; retry required');
 if(createdIds.length)await assignCapturedLeads(createdIds,{budgetMs:6000});
 return result;
 }catch(error){
  await recordOutcome('failed',recoveryFailureReason(error));
  throw error;
 }
}
export async function syncNewlyDiscoveredForms(connectors,now=new Date(),{deadline=Date.now()+8000,limit=6}={}){
 const result={...stats(),queued:0,forms:0,errors:0,interestUpdated:0,recoveryCompleted:0};
 const due=dueLeadForms(connectors,now).filter(({f})=>pendingInitialSync(f)).slice(0,limit);
 await processLeadBatch(due,async({c,p,f})=>{
  try{const r=await syncLeadForm(c,p.pageId,f.formId,{now,days:0});for(const k of ['created','duplicate','failed','fetched','queued','interestUpdated'])result[k]+=r[k];result.forms++;if(r.failed||r.incomplete)result.errors++;return 'created';}
  catch{result.errors++;return 'failed';}
 },{deadline,concurrency:3});
 return result;
}
export async function retrySocialLeadQueue(connector,now=new Date()){
 if(!LEAD_PROVIDERS.includes(connector.provider))throw Error('Unsupported lead provider');
 const events=await WebhookEvent.find({...eventFilter,provider:connector.provider,connectorId:connector._id,status:{$in:['received','failed']},awaitingFormDiscovery:{$ne:true},deadLetter:{$ne:true},attempts:{$lt:6},$or:[{nextRetryAt:null},{nextRetryAt:{$lte:now}}]}).sort({createdAt:1}).limit(20);
 const createdIds=[],result=await processLeadBatch(events,e=>processEvent(e,null,createdIds),{deadline:Date.now()+10000});
 if(createdIds.length)await assignCapturedLeads(createdIds,{budgetMs:6000});
 return {...result,picked:events.length};
}
export async function runSocialLeadSync(now=new Date()){
 const total={...stats(),queued:0,forms:0,errors:0,retried:0,interestUpdated:0,recoveryCompleted:0,recoveryAttempted:0,newForms:0,pagesDiscovered:0};
 const start=Date.now(),createdIds=[];
 const discover=async()=>{
  const initial=await Connector.find({provider:'meta',...active}).limit(100);
  const pages=discoveryPages(initial,now).slice(0,6);
  const discoveryDeadline=start+6000;
  await Promise.allSettled(pages.map(async({c,p})=>{
   if(Date.now()>=discoveryDeadline)return;
   try{const r=await discoverMetaForms(c,p.pageId,{now,deadline:discoveryDeadline});total.newForms+=r.added;total.pagesDiscovered++;}
   catch{total.errors++;}
  }));
 };
 const retry=async()=>{
  const events=await WebhookEvent.find({...eventFilter,status:{$in:['received','failed']},awaitingFormDiscovery:{$ne:true},deadLetter:{$ne:true},attempts:{$lt:6},$or:[{nextRetryAt:null},{nextRetryAt:{$lte:now}}]}).sort({createdAt:1}).limit(20);
  const recovered=await processLeadBatch(events,e=>processEvent(e,null,createdIds),{deadline:start+12000});
  for(const k of ['created','duplicate','failed','queued'])total[k]+=recovered[k];total.retried=recovered.created+recovered.duplicate+recovered.failed;
 };
 await Promise.all([discover(),retry()]);
 const connectors=await Connector.find({provider:{$in:LEAD_PROVIDERS},...active}).limit(100);
 const due=dueLeadForms(connectors,now);
 const newForms=due.filter(({f})=>pendingInitialSync(f));
 const otherForms=due.filter(({f})=>!pendingInitialSync(f));
 const selected=[...newForms.slice(0,otherForms.length?2:3),...otherForms].slice(0,3);
 for(const {c,p,f} of selected){
  if(Date.now()-start>15000)break;
  const days=scheduledLeadSyncDays(c,f);if(days)total.recoveryAttempted++;
  try{const result=await syncLeadForm(c,p.pageId,f.formId,{now,days});for(const k of ['created','duplicate','failed','fetched','queued','interestUpdated'])total[k]+=result[k];total.forms++;if(result.recoveryCompleted)total.recoveryCompleted++;if(result.incomplete||result.failed)total.errors++;}
  catch{total.errors++;}
 }
 if(createdIds.length)await assignCapturedLeads(createdIds,{budgetMs:6000});
 return total;
}

