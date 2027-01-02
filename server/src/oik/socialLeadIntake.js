import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import {LEASE_MS,freeLease,dueLeadReceipts,claimLeadReceipt,receiptFailure,historicalWindow,historyProgress,incrementalWindow,reduceWindow,initialScanCoversForm} from './leadCpuRules.js';
import Lead from '../models/Lead.js';
import Connector from '../models/Connector.js';
import WebhookEvent from '../models/WebhookEvent.js';
import FieldMapping from '../models/FieldMapping.js';
import {getConnectorAdapter} from '../connectors/registry.js';
import {linkedinChallenge} from '../connectors/linkedin.js';
import {verifyHmacSignature} from '../services/crypto.js';
import {recordWebhookEvent} from '../services/ingestion.js';
import {normaliseEmail,normalisePhone} from '../services/normalize.js';
import {findDuplicate,preloadDuplicateIds,knownDuplicate} from '../services/duplicates.js';
import {connectDB} from '../db.js';
import {runInTransaction} from '../services/tx.js';
import {audit} from './models.js';
import {enabled} from './policy.js';
import {metaCaptureRepairs} from './leadCaptureRules.js';
import {captureSortExpression} from './cpuReadRules.js';
import {assignCapturedLeads} from './leadAutomation.js';
import {leadSyncSince,processLeadBatch} from './realtimeLeadRules.js';
import {autoFormPage,newMetaForms,discoveryPages,pendingInitialSync} from './metaFormDiscoveryRules.js';
import {META_INTEREST_RECOVERY_VERSION,LEAD_PROVIDERS,usableConnection,selectedLeadForm,controlledLeadFields,leadEventIdentity,metaInterestRepair,needsMetaInterestRecovery,dueLeadForms,recoveryFailureReason} from './socialLeadRules.js';
const system={user:{role:'system'},ip:null};
const prefix='oik:';
const active={status:{$in:['connected','expiring']},accessToken:{$ne:null}};
const eventFilter={provider:{$in:LEAD_PROVIDERS},externalId:/^oik:/};
const hookFor=(provider,id,pageId,formId)=>provider==='meta'?{leadgen_id:id,page_id:pageId,form_id:formId}:{linkedinResponseId:id,pageId,formId};
async function persistEvent(connector,identity,awaitingFormDiscovery=false){
 const {id,pageId,formId}=identity;
 const event=await WebhookEvent.findOne({provider:connector.provider,externalId:prefix+id})||await recordWebhookEvent({provider:connector.provider,externalId:prefix+id,payload:{...hookFor(connector.provider,id,pageId,formId),id,pageId,formId},connectorId:connector._id,formId,eventType:'lead',awaitingFormDiscovery});
 if(event.status!=='processed'&&String(event.connectorId)!==String(connector._id)&&event.payload?.pageId===pageId&&event.payload?.formId===formId){
  return await WebhookEvent.findOneAndUpdate({_id:event._id,status:{$ne:'processed'},connectorId:event.connectorId,...freeLease()},{$set:{connectorId:connector._id,attempts:0,deadLetter:false,nextRetryAt:null,status:'received',awaitingFormDiscovery}},{new:true})||await WebhookEvent.findById(event._id);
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
async function discoverMetaForms(connector,pageId,{targeted=false,deadline=Date.now()+6000,now=new Date()}={}){
 const page=autoFormPage(connector,pageId,now);if(!page)return {added:0,connector};
 let added=0;const lease=randomUUID(),at=new Date();
 const pageFilter={pageId,enabled:true,pageAccessToken:page.pageAccessToken,autoImportNewLeadForms:{$ne:false}};
 const accountFilter={_id:connector._id,...active,accessToken:connector.accessToken,$or:[{tokenExpiresAt:null},{tokenExpiresAt:{$gt:now}}]};
 const claim=await Connector.updateOne({...accountFilter,pages:{$elemMatch:{...pageFilter,$or:[{discoveryLeaseUntil:null},{discoveryLeaseUntil:{$lte:at}}],...(targeted?{}:{$and:[{$or:[{lastFormDiscoveryAt:null},{lastFormDiscoveryAt:{$lte:new Date(+now-20*3600000)}}]}]})}}},{$set:{'pages.$.discoveryLeaseToken':lease,'pages.$.discoveryLeaseUntil':new Date(+at+LEASE_MS)}});
 if(!claim.matchedCount){const current=await Connector.findById(connector._id);if(current)await releaseDiscoveredLeadReceipts(current);return {added:0,connector:current};}
 const owned={...pageFilter,discoveryLeaseToken:lease};
 try{
  // One authorized Page listing handles every unknown form in this batch.
  const result=await getConnectorAdapter('meta').discoverPageLeadForms({page,deadline});
  for(const form of newMetaForms(connector,pageId,result.forms,now)){
   const r=await Connector.updateOne({...accountFilter,pages:{$elemMatch:{...owned,forms:{$not:{$elemMatch:{formId:form.formId}}}}}},{$push:{'pages.$.forms':form}},{runValidators:true});
   added+=r.modifiedCount||0;
  }
  if(!targeted||result.complete)await Connector.updateOne({...accountFilter,pages:{$elemMatch:owned}},{$set:{'pages.$.lastFormDiscoveryAt':now,'pages.$.lastFormDiscoveryError':result.complete?null:'Provider form pagination incomplete; will retry'}});
 }catch(error){
  if(!targeted)await Connector.updateOne({...accountFilter,pages:{$elemMatch:owned}},{$set:{'pages.$.lastFormDiscoveryAt':now,'pages.$.lastFormDiscoveryError':recoveryFailureReason(error)}});
  throw error;
 }finally{
  await Connector.updateOne({_id:connector._id,pages:{$elemMatch:{pageId,discoveryLeaseToken:lease}}},{$unset:{'pages.$.discoveryLeaseToken':1,'pages.$.discoveryLeaseUntil':1}});
 }
 const current=await Connector.findById(connector._id);
 if(current&&usableConnection(current,now))await releaseDiscoveredLeadReceipts(current);
 return {added,connector:current};
}
async function formMapping(connector,form,formId,cache=null){
 const key=String(connector._id)+':'+formId+':'+String(form.mappingId||'')+':'+String(connector.defaultMappingId||'');
 if(cache){if(!cache.has(key))cache.set(key,formMapping(connector,form,formId));return cache.get(key);}
 let mapping=null;
 if(form.mappingId)mapping=await FieldMapping.findById(form.mappingId);
 if(!mapping)mapping=await FieldMapping.findOne({provider:connector.provider,formId});
 if(!mapping&&connector.defaultMappingId)mapping=await FieldMapping.findById(connector.defaultMappingId);
 return mapping;
}
function mapVerifiedLead(connector,identity,page,form,raw,mapping){
 if(!raw?.id||String(raw.id)!==identity.id||connector.provider==='meta'&&raw.form_id&&String(raw.form_id)!==identity.formId)throw Error('LEAD_IDENTITY_MISMATCH');
 const hook={...hookFor(connector.provider,identity.id,identity.pageId,identity.formId),pageId:identity.pageId,formId:identity.formId,pageName:page.pageName,formName:form.formName};
 const mapped=getConnectorAdapter(connector.provider).mapLead(raw,{hook,mapping});
 return controlledLeadFields(mapped,connector.provider,identity.id,page,form);
}
async function processEvent(event,rawOverride=null,createdIds=[],{mappingCache=null,duplicateCache=null,prepared=null,manual=false}={}){
 if(event.status==='processed')return 'duplicate';
 if(event.awaitingFormDiscovery||event.processingUntil&&+new Date(event.processingUntil)>Date.now()||!manual&&(event.deadLetter||event.attempts>=6||event.nextRetryAt&&+new Date(event.nextRetryAt)>Date.now()))return 'queued';
 const token=randomUUID(),claim=claimLeadReceipt(event,token,new Date(),{manual:Boolean(manual&&rawOverride)});
 const locked=await WebhookEvent.findOneAndUpdate(claim.filter,claim.update,{new:true});
 if(!locked)return 'queued'; // another invocation owns it, or backoff/hold is active
 let outcome='duplicate',createdId=null;
 const owned={_id:locked._id,connectorId:locked.connectorId,status:{$ne:'processed'},processingToken:token};
 try{
  const identity={id:locked.payload.id,pageId:locked.payload.pageId,formId:locked.payload.formId};
  const connector=await Connector.findById(locked.connectorId);
  const binding=selectedLeadForm(connector,identity.pageId,identity.formId);
  if(!binding)throw Error('LEAD_FORM_NOT_ENABLED');
  const adapter=getConnectorAdapter(connector.provider);
  const {page,form}=binding;
  // Only a claimed, authorized receipt may result in a Graph request.
  const raw=rawOverride||await adapter.fetchLead({externalId:identity.id,connector,payload:hookFor(connector.provider,identity.id,identity.pageId,identity.formId)});
  const mapping=await formMapping(connector,form,identity.formId,mappingCache);
  const data=prepared&&prepared.mappingId===String(form.mappingId||'')&&prepared.defaultMappingId===String(connector.defaultMappingId||'')?prepared.data:mapVerifiedLead(connector,identity,page,form,raw,mapping);
  const em=normaliseEmail(data.email),ph=normalisePhone(data.phone);
  const duplicate=knownDuplicate(duplicateCache,em,ph)||await findDuplicate({email:em,phone:ph,identityOnly:true});
  await runInTransaction(async session=>{
   outcome='duplicate';createdId=null;
   // Write the owned receipt before creating a lead; the lease token fences out
   // a timed-out worker that has lost ownership. Transaction retries stay safe.
   const stillOwned=await WebhookEvent.findOneAndUpdate(owned,{$set:{lastAttemptAt:new Date()}},{new:true,session});
   if(!stillOwned){outcome='queued';return;}
   const current=await Connector.findById(locked.connectorId).session(session);
   if(!selectedLeadForm(current,identity.pageId,identity.formId))throw Error('LEAD_FORM_NOT_ENABLED');
   const old=await Lead.findOne({platform:{$in:connector.provider==='meta'?['facebook','instagram']:['linkedin']},platform_lead_id:identity.id}).session(session);
   let lead=old;
   if(!lead){
    lead=new Lead({...data,email:em,phone:ph||data.phone,normalised_email:em,normalised_phone:ph,validation_flags:[...(data.email&&!em?['invalid_email']:[]),...(data.phone&&!ph?['invalid_phone']:[])],is_duplicate:Boolean(duplicate),duplicate_of:duplicate?._id||null,duplicate_resolution:duplicate?'pending':null});
    lead.$locals.skipAutomation=true;await lead.save({session});
    await audit(system,'social_lead_received','lead',lead.id,{after:{provider:connector.provider,pageId:identity.pageId,formId:identity.formId}},session);
    outcome='created';createdId=lead.id;
   }else if(connector.provider==='meta'){
    const repairs=metaCaptureRepairs(identity,data,old._id),interest=metaInterestRepair(identity,data.custom_fields.interest,old._id);
    if(interest)repairs.push(interest);
    if(repairs.length)await Lead.bulkWrite(repairs,{ordered:false,session});
   }
   await WebhookEvent.updateOne(owned,{$set:{status:'processed',leadId:lead._id,processedAt:new Date(),deadLetter:false,nextRetryAt:null,awaitingFormDiscovery:false},$unset:{error:1,processingToken:1,processingUntil:1}},{session});
  });
  if(createdId)createdIds.push(createdId);
  return outcome;
 }catch(error){
  const code=['LEAD_IDENTITY_MISMATCH','LEAD_FORM_NOT_ENABLED'].includes(error.message)?error.message:recoveryFailureReason(error);
  const latest=await WebhookEvent.findOneAndUpdate(owned,{$set:receiptFailure(locked.attempts,code),$unset:{processingToken:1,processingUntil:1}},{new:true});
  return latest?'failed':'queued';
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
  await connectDB();const events=new Map(),held=new Map(),bindings=new Map(),received=new Set(),unmatched=new Set(),seen=new Set(),mappingCache=new Map();
  // Persist each authorized identity before doing any provider I/O. Cache the
  // connector candidates per page, not across requests or tenants.
  for(const item of items){
   const identity=leadEventIdentity(provider,item);if(!identity)continue;
   const receiptKey=identity.pageId+':'+identity.formId+':'+identity.id;if(seen.has(receiptKey))continue;seen.add(receiptKey);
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
  const result=await processLeadBatch([...events.values()],e=>processEvent(e,null,createdIds,{mappingCache}),{deadline});
  // Discover unknown forms through the provider Page, only while budget
  // remains. A subsequent valid webhook or daily discovery can release holds.
  const resolved=new Map(),released=[];
  for(const [key,{event,connector,identity}] of held){
   if(Date.now()>=deadline)break;
   const formKey=String(connector._id)+':'+identity.pageId;
   if(event.nextRetryAt&&+new Date(event.nextRetryAt)>Date.now())continue;
   if(!resolved.has(formKey)){
    try{const found=await discoverMetaForms(connector,identity.pageId,{targeted:true,deadline});resolved.set(formKey,found.connector);}catch{resolved.set(formKey,null);}
   }
   if(selectedLeadForm(resolved.get(formKey),identity.pageId,identity.formId)){
    const fresh=await WebhookEvent.findById(event._id);
    if(fresh&&!fresh.awaitingFormDiscovery){events.set(key,fresh);released.push(fresh);held.delete(key);}
   }else{
    // Avoid replaying the same unresolved notification continuously. Daily
    // discovery and other new-form IDs remain eligible immediately.
    await WebhookEvent.updateOne({_id:event._id,status:'received',awaitingFormDiscovery:true},{$set:{nextRetryAt:new Date(Date.now()+5*60000)}});
   }
  }
  if(released.length){
   const more=await processLeadBatch(released,e=>processEvent(e,null,createdIds,{mappingCache}),{deadline});
   for(const k of ['created','duplicate','failed','queued'])result[k]+=more[k];
  }
  // New webhook traffic also helps drain older durable receipts. Work is
  // restricted to the same matched connectors and only due, non-dead events.
  if(events.size&&(result.created||result.failed)&&Date.now()<deadline){
   const connectorIds=[...new Set([...events.values()].map(e=>String(e.connectorId)))];
   const backlog=await WebhookEvent.find({...eventFilter,provider,connectorId:{$in:connectorIds},_id:{$nin:[...events.values()].map(e=>e._id)},...dueLeadReceipts(at)}).sort({createdAt:1}).limit(6);
   await processLeadBatch(backlog,e=>processEvent(e,null,createdIds,{mappingCache}),{deadline});
  }
  if(createdIds.length)await assignCapturedLeads(createdIds,{budgetMs:6000});
  // Acknowledgement means durably accepted, not necessarily fully processed.
  res.status(200).json({ok:true,received:events.size+held.size,awaitingFormDiscovery:held.size,...result});
 });
 return router;
}
const stats=()=>({created:0,duplicate:0,failed:0,fetched:0});
export async function syncLeadForm(connector,pageId,formId,{days=0,today=false,now=new Date(),manual=false}={}){
 const binding=selectedLeadForm(connector,pageId,formId);if(!binding)throw Error('Lead form is not enabled or account is disconnected');
 const {page,form}=binding,meta=connector.provider==='meta';
 const recovery=days===90&&needsMetaInterestRecovery(connector,form),incremental=meta&&!days&&!today;
 const history=recovery?historicalWindow(form,now):null;
 const since=history?.since||leadSyncSince(form,{days,today,now});
 const window=incremental?incrementalWindow(since,now,form.incrementalWindowMs):null;
 const until=history?.until||window?.until||null;
 const result={...stats(),queued:0,interestUpdated:0,recoveryCompleted:false},createdIds=[],mappingCache=new Map();
 if(until&&+until<=+since)return {...result,skipped:true};
 const formPath='pages.$[p].forms.$[f].',lease=randomUUID(),at=new Date();
 const account={_id:connector._id,...active,accessToken:connector.accessToken};
 const pageFilter={pageId,enabled:true,...(meta?{pageAccessToken:page.pageAccessToken}:{})};
 const formFilter={formId,enabled:true,$or:[{syncLeaseUntil:null},{syncLeaseUntil:{$lte:at}}],...(recovery?{$and:[{$or:[{recoveryBackfillVersion:{$lt:META_INTEREST_RECOVERY_VERSION}},{recoveryBackfillVersion:{$exists:false}}]}]}:{})};
 const filters=[{'p.pageId':pageId,'p.enabled':true},{'f.formId':formId,'f.enabled':true}];
 const fields={syncLeaseToken:lease,syncLeaseUntil:new Date(+at+LEASE_MS),...(!days&&!today?{lastAttemptAt:now}:{}),...(recovery?{recoveryBackfillAttemptAt:now,recoveryAttemptState:'running',recoveryLastError:null,recoveryRangeEnd:history.end,recoveryCursorAt:history.since,recoveryWindowMs:history.span}:{})};
 const atPath=values=>Object.fromEntries(Object.entries(values).map(([key,value])=>[formPath+key,value]));
 const attempt=await Connector.updateOne({...account,pages:{$elemMatch:{...pageFilter,forms:{$elemMatch:formFilter}}}},{$set:atPath(fields),...(recovery?{$inc:{[formPath+'recoveryAttemptCount']:1}}:{})},{arrayFilters:filters});
 if(!attempt.matchedCount)return {...result,skipped:true};
 const owned={...account,pages:{$elemMatch:{...pageFilter,forms:{$elemMatch:{formId,enabled:true,syncLeaseToken:lease}}}}};
 const ownedFilters=[filters[0],{...filters[1],'f.syncLeaseToken':lease}];
 const recordOutcome=async(error,shrink=false)=>{
  const values=recovery?{recoveryAttemptState:'failed',recoveryLastError:error,...(shrink?{recoveryWindowMs:reduceWindow(history.span)}:{})}:{lastSyncError:error,...(shrink&&incremental?{incrementalWindowMs:reduceWindow(form.incrementalWindowMs||3*86400000)}:{})};
  await Connector.updateOne(owned,{$set:atPath(values)},{arrayFilters:ownedFilters});
 };
 let storageErrors=0;
 try{
  const items=await getConnectorAdapter(connector.provider).pollLeads({connector,page,form,since,until,strictComplete:true,...(meta&&(recovery||incremental)?{deadline:Date.now()+10000}:{})});
  const accepted=new Map();
  for(const item of items){
   const identity=leadEventIdentity(connector.provider,{...item,payload:{linkedinResponseId:item.externalId}});
   if(!identity||identity.pageId!==pageId||identity.formId!==formId||!item.raw?.id||String(item.raw.id)!==identity.id||(meta&&item.raw.form_id&&String(item.raw.form_id)!==identity.formId)){storageErrors++;continue;}
   accepted.set(prefix+identity.id,{identity,raw:item.raw});
  }
  result.fetched=accepted.size;
  if(accepted.size){
   const keys=[...accepted.keys()],byId=new Map();
   // Skip writes for receipts that already exist. Pending receipts stay durable
   // even if the execution budget ends before their individual transactions.
   for(const event of await WebhookEvent.find({provider:connector.provider,externalId:{$in:keys}}))byId.set(event.externalId,event);
   const missing=keys.filter(key=>!byId.has(key));
   if(missing.length){
    const operations=missing.map(key=>{const {identity:{id,pageId,formId}}=accepted.get(key);return {updateOne:{filter:{provider:connector.provider,externalId:key},update:{$setOnInsert:{provider:connector.provider,externalId:key,payload:{...hookFor(connector.provider,id,pageId,formId),id,pageId,formId},connectorId:connector._id,formId,eventType:'lead',status:'received',attempts:0,deadLetter:false,nextRetryAt:null}},upsert:true}};});
    try{await WebhookEvent.bulkWrite(operations,{ordered:false});}catch(error){if(!error.writeErrors?.length||error.writeErrors.some(e=>e.code!==11000))throw error;}
    for(const event of await WebhookEvent.find({provider:connector.provider,externalId:{$in:missing}}))byId.set(event.externalId,event);
   }
   const work=[],repairs=[],captureRepairs=[];
   let mapping;
   const map=async(identity,raw)=>{mapping??=await formMapping(connector,form,formId,mappingCache);return mapVerifiedLead(connector,identity,page,form,raw,mapping);};
   for(const [key,{identity,raw}] of accepted){
    let event=byId.get(key);
    if(!event||event.payload?.pageId!==identity.pageId||event.payload?.formId!==identity.formId){storageErrors++;continue;}
    if(event.status==='processed'){
     result.duplicate++;
     if(meta&&days&&event.leadId){
      const data=await map(identity,raw);
      const repair=metaInterestRepair(identity,data.custom_fields.interest,event.leadId);
      if(repair)repairs.push(repair);
      captureRepairs.push(...metaCaptureRepairs(identity,data,event.leadId));
     }
     continue;
    }
    if(String(event.connectorId)!==String(connector._id)||event.awaitingFormDiscovery)event=await persistEvent(connector,identity);
    if(!event||String(event.connectorId)!==String(connector._id)||event.awaitingFormDiscovery){storageErrors++;continue;}
    work.push({event,raw,identity});
   }
   if(repairs.length||captureRepairs.length)await runInTransaction(async session=>{
    const current=await Connector.findOne(owned).session(session);
    if(!selectedLeadForm(current,pageId,formId))throw Error('LEAD_FORM_NOT_ENABLED');
    if(repairs.length){const repaired=await Lead.bulkWrite(repairs,{ordered:false,session});result.interestUpdated=repaired.modifiedCount||0;}
    if(captureRepairs.length)await Lead.bulkWrite(captureRepairs,{ordered:false,session});
   });
   const deadline=Date.now()+8000;
   const batch=work.slice(0,40);result.queued+=work.length-batch.length;
   for(const item of batch){
    try{const data=await map(item.identity,item.raw);item.prepared={data,mappingId:String(form.mappingId||''),defaultMappingId:String(connector.defaultMappingId||'')};}catch{/* receipt is durable; the individual attempt reports a safe error */}
   }
   let duplicateCache=null;
   try{duplicateCache=await preloadDuplicateIds(batch.filter(item=>item.prepared).map(({prepared:{data}})=>({email:normaliseEmail(data.email),phone:normalisePhone(data.phone)})));}catch{/* individual lookup remains available */}
   for(const {event,raw,prepared} of batch){
    if(Date.now()>=deadline){result.queued++;continue;}
    result[await processEvent(event,raw,createdIds,{mappingCache,duplicateCache,prepared,manual})]++;
   }
  }
  // Advance only after every verified provider ID is stored, not after every
  // asynchronous receipt finishes. Failures remain independently retryable.
  if(storageErrors){
   result.failed+=storageErrors;result.incomplete=true;
   await recordOutcome(storageErrors+' lead record(s) could not be safely stored; retry required');
  }else{
   const checkpoint=recovery?historyProgress(history,META_INTEREST_RECOVERY_VERSION,now):{};
   if(recovery)checkpoint.recoveryInterestsRestored=(form.recoveryInterestsRestored||0)+result.interestUpdated;
   if(incremental&&needsMetaInterestRecovery(connector,form)&&!form.recoveryRangeEnd&&form.initialSyncFrom&&initialScanCoversForm(form,new Date(form.initialSyncFrom),until)){
    Object.assign(checkpoint,{recoveryBackfillVersion:META_INTEREST_RECOVERY_VERSION,recoveryBackfillAt:now,recoveryAttemptState:'complete',recoveryLastError:null});
   }
   const values={...checkpoint,...(!days&&!today?{lastSyncedAt:until||now,lastSyncError:null}:{}),...(days?{lastBackfillAt:now}:{}),...(incremental?{incrementalWindowMs:form.incrementalWindowMs||3*86400000}:{}),...(!recovery&&!incremental?{lastSyncError:null}:{})};
   const updated=await Connector.updateOne(owned,{$set:{...atPath(values),lastPollAt:now}},{arrayFilters:ownedFilters});
   if(!updated.matchedCount){result.failed++;result.incomplete=true;}
   else{result.recoveryCompleted=Boolean(checkpoint.recoveryBackfillVersion);if(recovery)result.recoveryProgress={through:history.until,end:history.end};}
  }
  if(createdIds.length)await assignCapturedLeads(createdIds,{budgetMs:6000});
  return result;
 }catch(error){
  await recordOutcome(recoveryFailureReason(error),/pagination limit/i.test(error?.message)||['TimeoutError','AbortError'].includes(error?.name));
  throw error;
 }finally{
  await Connector.updateOne({_id:connector._id},{$unset:{[formPath+'syncLeaseToken']:1,[formPath+'syncLeaseUntil']:1}},{arrayFilters:[{'p.pageId':pageId},{'f.formId':formId,'f.syncLeaseToken':lease}]});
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
 const events=await WebhookEvent.find({...eventFilter,provider:connector.provider,connectorId:connector._id,...dueLeadReceipts(now)}).sort({createdAt:1}).limit(20);
 const createdIds=[],mappingCache=new Map(),result=await processLeadBatch(events,e=>processEvent(e,null,createdIds,{mappingCache}),{deadline:Date.now()+10000});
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
  const events=await WebhookEvent.find({...eventFilter,...dueLeadReceipts(now)}).sort({createdAt:1}).limit(20);
  const mappingCache=new Map(),recovered=await processLeadBatch(events,e=>processEvent(e,null,createdIds,{mappingCache}),{deadline:start+12000});
  for(const k of ['created','duplicate','failed','queued'])total[k]+=recovered[k];total.retried=recovered.created+recovered.duplicate+recovered.failed;
 };
 await Promise.all([discover(),retry()]);
 const connectors=await Connector.find({provider:{$in:LEAD_PROVIDERS},...active}).limit(100);
 const due=dueLeadForms(connectors,now);
 const newForms=due.filter(({f})=>pendingInitialSync(f));
 const otherForms=due.filter(({f})=>!pendingInitialSync(f));
 const history=connectors.filter(c=>usableConnection(c,now)).flatMap(c=>c.pages.flatMap(p=>p.forms.filter(f=>selectedLeadForm(c,p.pageId,f.formId,now)&&needsMetaInterestRecovery(c,f)&&!pendingInitialSync(f)&&(!f.syncLeaseUntil||+new Date(f.syncLeaseUntil)<=+now)&&(!f.recoveryBackfillAttemptAt||+now-+new Date(f.recoveryBackfillAttemptAt)>=20*3600000)).map(f=>({c,p,f})))).sort((a,b)=>+new Date(a.f.recoveryBackfillAttemptAt||0)-+new Date(b.f.recoveryBackfillAttemptAt||0));
 const regular=[...newForms.slice(0,otherForms.length?2:3),...otherForms].slice(0,history.length?2:3);
 const accumulate=result=>{for(const k of ['created','duplicate','failed','fetched','queued','interestUpdated'])total[k]+=result[k];if(!result.skipped)total.forms++;if(result.recoveryCompleted)total.recoveryCompleted++;if(result.incomplete||result.failed)total.errors++;};
 for(const {c,p,f} of regular){
  if(Date.now()-start>15000)break;
  try{accumulate(await syncLeadForm(c,p.pageId,f.formId,{now,days:0}));}catch{total.errors++;}
 }
 // Historical repair is independent of the current lead watermark. Allow
 // one bounded historical slice per daily invocation, with fair rotation.
 if(history.length&&Date.now()-start<=15000){
  const {c,p,f}=history[0];
  try{const fresh=await Connector.findById(c._id),binding=selectedLeadForm(fresh,p.pageId,f.formId,now);if(binding&&needsMetaInterestRecovery(fresh,binding.form)){total.recoveryAttempted++;accumulate(await syncLeadForm(fresh,p.pageId,f.formId,{now,days:90}));}}catch{total.errors++;}
 }
 if(createdIds.length)await assignCapturedLeads(createdIds,{budgetMs:6000});
 // Bounded maintenance only after ingestion/recovery. Unmigrated rows remain visible.
 if(Date.now()-start<20000){
  try{
   const legacy=await Lead.find({capture_sort_at:null}).sort({_id:1}).limit(500).select('_id').maxTimeMS(2000).lean();
   if(legacy.length)await Lead.updateMany({_id:{$in:legacy.map(l=>l._id)},capture_sort_at:null},[{$set:{capture_sort_at:captureSortExpression}}],{timestamps:false,maxTimeMS:2000});
  }catch{total.errors++;}
 }
 return total;
}

