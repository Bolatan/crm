import {Router} from 'express';
import {DomainError} from '../services/domainError.js';
import {bulkLeadInput,deleteUserError} from './bulkLeadRules.js';
import emailMarketingRouter from './emailMarketingRoutes.js';
import {leadAutomationRouter,sendNearTermLeadReminder,getLeadAutomation,queueLeadAssignment} from './leadAutomation.js';
import websiteListingsRouter from './websiteProperties.js';
import socialPublishingRouter from './socialPublishing.js';
import socialConnectionsRouter from './socialConnections.js';
import {draftTemplates,renderDraft} from './templateDocuments.js';
import {batchItems} from './completionRules.js';
import {randomUUID,createHash} from 'node:crypto';
import {captureSortExpression,parseLeadPage,cursorClause,mergeLeadPages,escapeSearch,searchFields,dashboardPipeline,dashboardTotals} from './cpuReadRules.js';
import bcrypt from 'bcryptjs';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import Lead from '../models/Lead.js';
import {leadExportTable,buildLeadCsv,buildLeadXlsx} from './leadExport.js';
import Connector from '../models/Connector.js';
import {captureFormId,isMetaLead,matchingMetaFormName} from './leadCaptureRules.js';
import LeadActivity from '../models/LeadActivity.js';
import {contactCommentInput,publicContactComment,leadFollowupChanges} from './leadInteractionRules.js';
import {followupPopupFilter,followupPopup,popupRoleAllowed} from './leadFollowupPopupRules.js';
import {currentFollowup,outcomeDetails} from './followupOversightRules.js';
import {managementAlerts,managementSnapshot,managerRoles} from './followupOversight.js';
import {MANUAL_DIGEST_LIMIT,manualDigestRateKey} from './followupDigestEmail.js';
import User from '../models/User.js';
import {requireAuth,requirePassiveAuth} from '../middleware/session.js';
import {runInTransaction} from '../services/tx.js';
import {OikConfig,OikSession,OikAudit,OikNotice,OikRecoveryRate,audit} from './models.js';
import {ROLES,MODULES,effective,ceiling,roleFor,enabled,DAY,accountRoleFor,isSuperAdmin,accountRolesFor,operationalRoles,hasAnyRole,parseAssignedRoles} from './policy.js';
import {FIELDS,ACTIONS} from './fields.js';
import {role,allowed,permissions,scoped,serialize,load,internal,fail,hardRole,idValid,kindOf,bankAccounts,grants,permittedRole} from './access.js';
import {leadConsentPlan,hasConsentFields,ASSIGNABLE_MODULES,eligibleAssignee,isInternalTelesales,telesalesAvailability} from './leadConsentRules.js';
import {ownerChanged} from './leadAssignmentNoticeRules.js';
import {titleOverrideInput,hasUnitTitleOverride} from './unitTitleOverrideRules.js';
import {create,transition,validateFields,checkEstate,checkUnitTitle,touchEstate} from './workflow.js';
import {fileCapabilities,uploadFile,listFiles,downloadFile,sendAttachment,requireEvidence} from './files.js';
import {listSignatures,requestSignature,signAgreement,cancelSignature,signingDocument,signingCertificate} from './signatures.js';
import {downloadDocument} from './documentMail.js';
import {OikMail} from './artifactModels.js';
import {smtpConfigured,deliverAccountMail,sendSmtpTest,deliverLeadAssignmentEmails,sendManagementDigestNow} from './mailer.js';
import {testRecipient,TEST_LIMIT,testRateKey,testErrorCode} from './smtpTestRules.js';
import {REPORT_SOURCES,reportWindow,summarizeReport,rentRoll,GOVERNANCE_ITEMS,validateGovernance} from './reporting.js';
import {invitation,hashToken,passwordValid} from './auth.js';
import {queueCredential,queuePasswordNotice} from './credentialMail.js';
import {queueInspection} from './transactionNotices.js';
import {adminResetRequest,adminResetPlan,temporaryPasswordError,temporaryPasswordUpdate} from './passwordResetRules.js';
import {reportingAssignmentError,reportingTeamQuery,isSupervisorRole,isReportRole} from './reportingTeamRules.js';
import {teamInput,teamNameExists,teamDirectory,selectableTeam,teamEditPlan} from './teamRules.js';
import {reportingPerformance} from './reportingTeam.js';
import {canInviteRole,canManageUser,removesLastSuper} from './superAdminPolicy.js';
import {hrManagedRole,hrManagedRoles,hrStaffRole,hrAccountChangeError,hrTeamRenameAllowed,hrActivityModules,hrActivityEvent,hrPerformanceRows} from './hrRules.js';
import {oversightRole,staffIds,staffNames,staffName,attribution,activityModules,activityEvent} from './oversightRules.js';

const router=Router();
router.use((req,res,next)=>enabled()?next():res.status(404).json({error:'OiK controlled mode is not enabled'}));
router.use((req,res,next)=>req.method==='GET'&&(['/lead-followup-alerts','/lead-followup-management'].includes(req.path)||req.path==='/lead-page'&&req.query.passive==='1')?requirePassiveAuth(req,res,next):requireAuth(req,res,next));
router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.use('/email-marketing',emailMarketingRouter);
router.use('/lead-automation',leadAutomationRouter);
router.use('/social-publishing',socialPublishingRouter);
router.use('/website-listings',websiteListingsRouter);
router.use('/social-connections',socialConnectionsRouter);
const atomic=async fn=>{let result;await runInTransaction(async session=>{result=await fn(session);});return result;};
const safeUser=u=>({id:String(u._id),name:u.name,email:u.email,role:accountRoleFor(u.role),assignedRoles:accountRolesFor(u),active:u.active,team:u.team||'',supervisorId:u.supervisorId?String(u.supervisorId):null,supervisorConfigured:u.supervisorId!==undefined,clientId:u.clientId||null,pending:u.mustSetPassword||false,resetRequired:u.passwordResetRequired===true,temporaryPasswordPending:u.mustChangePassword===true,bootstrapPending:u.superAdminBootstrapPending===true});
const persistent=['estate','block','property_unit','lead','client','company','opportunity','referral','inspection','ticket','maintenance','privacy_request'];
async function namesFor(ids){
 const unique=staffIds(ids);
 return staffNames(unique.length?await User.find({_id:{$in:unique}}).select('name active').lean():[]);
}
async function addStaffAttribution(req,m,docs,records){
 if(!operationalRoles(req.user).some(oversightRole)||!['lead','inspection'].includes(m))return records;
 const names=await namesFor(docs.flatMap(doc=>m==='lead'?[doc.owner]:[doc.createdBy,doc.details?.ownerId]));
 const byId=new Map(docs.map(doc=>[String(doc._id),doc]));
 for(const record of records){const doc=byId.get(record.id);if(doc)Object.assign(record.details,attribution(m,doc,names));}
 return records;
}
async function addHistoricalFormNames(req,m,docs,records){
 if(m!=='lead'||role(req)==='agent')return;
 const byId=new Map(docs.map(doc=>[String(doc._id),doc]));
 const missing=records.filter(r=>!r.details.formName&&byId.has(r.id)&&isMetaLead(byId.get(r.id))&&captureFormId(byId.get(r.id)));
 if(!missing.length)return;
 const ids=[...new Set(missing.map(r=>captureFormId(byId.get(r.id))))];
 const connectors=await Connector.find({provider:'meta','pages.forms.formId':{$in:ids}}).select('provider pages.pageId pages.forms.formId pages.forms.formName').lean();
 for(const r of missing)r.details.formName=matchingMetaFormName(byId.get(r.id),connectors);
}
async function rows(req,m,limit=500,action='read'){
 if(!Object.hasOwn(FIELDS,m))fail(404,'Unknown record module');
 const filter=await scoped(req,m,null,action);
 // Cast the scoped filter just as find() does; aggregation does not cast ObjectIds.
 const docs=m==='lead'
  ?await Lead.aggregate([
   {$match:Lead.find(filter).cast(Lead)},
   {$set:{__captureSort:{$ifNull:[
    {$cond:[{$and:[{$eq:[{$type:'$submission_time'},'date']},{$gt:['$submission_time',new Date(0)]}]},'$submission_time',null]},
    {$cond:[{$and:[{$eq:[{$type:'$created_at'},'date']},{$gt:['$created_at',new Date(0)]}]},'$created_at',null]}
   ]}}},
   {$sort:{__captureSort:-1,_id:-1}},
   {$limit:limit},
   {$unset:'__captureSort'}
  ]).allowDiskUse(true)
  :await EnterpriseRecord.find(filter).sort({createdAt:-1}).limit(limit).lean();
 const records=[];
 for(const doc of docs){
  if(['estate','property_unit'].includes(m)){
   const estateId=m==='estate'?String(doc._id):doc.details?.estateId;
   const title=m==='property_unit'?await checkUnitTitle(doc).catch(()=>({titleLocked:true,legalTitleClear:false,titleOverrideActive:false})):{titleLocked:!(estateId?await checkEstate(estateId).catch(()=>false):false)};
   if(role(req)==='agent'){
    if(title.titleLocked)continue;
    const estate=m==='estate'?doc:await EnterpriseRecord.findById(estateId).lean();
    if(!['Selling','Letting & Resale'].includes(estate?.details?.lifecycle))continue;
    if(m==='property_unit'&&await EnterpriseRecord.exists({kind:'maintenance',deletedAt:null,'details.unitId':String(doc._id),'details.priority':{$in:['high','critical']},status:{$ne:'closed'}}))continue;
   }
   const r=serialize(req,m,doc,action);Object.assign(r.details,title);records.push(r);
  }else records.push(serialize(req,m,doc,action));
 }
 await addHistoricalFormNames(req,m,docs,records);
 return addStaffAttribution(req,m,docs,records);
}
router.get('/meta',async(req,res)=>{
 const p=await permissions(req);
 const fields=Object.fromEntries(Object.entries(FIELDS).filter(([m])=>p[m]?.scope!=='none'));
 // Agents do not receive bank details or other modules in their metadata.
 // Strip bank picklist from accounts without permission to record payments.
 res.json({role:role(req),accountRole:req.user.accountRole||role(req),assignedRoles:accountRolesFor(req.user),roles:ROLES,modules:MODULES,permissions:p,fields,actions:ACTIONS,banks:p.purchase_receipt.create?bankAccounts():[],fileCapabilities:Object.fromEntries(Object.keys(fields).map(m=>[m,fileCapabilities(isSuperAdmin(req)?'super_admin':operationalRoles(req.user),m)])),privacyNotice:process.env.OIK_PRIVACY_NOTICE_URL||null});
});
router.get('/draft-templates/:module/:id',async(req,res)=>res.json({templates:await draftTemplates(req,req.params.module,req.params.id)}));
router.get('/draft-templates/:module/:id/:templateId/pdf',async(req,res)=>{
 const pdf=await renderDraft(req,req.params.templateId,req.params.module,req.params.id);sendAttachment(res,pdf,pdf.bytes);
});
// Cursor pagination is independent of exports and the legacy record API.
router.get('/lead-page',async(req,res)=>{
 let options;try{options=parseLeadPage(req.query);}catch(e){fail(422,e.message);}
 const {limit,q,cursor}=options,scope=await scoped(req,'lead');
 const parts=[scope];
 if(q){
  const regex=new RegExp(escapeSearch(q),'i'),clauses=searchFields(role(req)==='agent').filter(k=>!['submission_time','created_at'].includes(k)).map(k=>({[k]:regex}));
  if(idValid(q))clauses.push({_id:q});
  if(/^\d{4}-\d{2}-\d{2}$/.test(q)&&Number.isFinite(Date.parse(q))){
   const from=new Date(q+'T00:00:00.000Z'),to=new Date(+from+DAY);
   clauses.push({created_at:{$gte:from,$lt:to}});
   if(role(req)!=='agent')clauses.push({submission_time:{$gte:from,$lt:to}});
  }
  if(role(req)!=='agent'){
   if(Number.isFinite(Number(q)))clauses.push({value:Number(q)});
   clauses.push({source:'website',$or:[{message:regex},{'answers.property_title':regex},{'custom_fields.property_title':regex},{'answers.property_id':regex},{'custom_fields.property_id':regex},{platform_lead_id:regex}]});
   if(operationalRoles(req.user).some(oversightRole)){
    const staff=await User.find({name:regex}).select('_id').limit(500).lean();
    if(staff.length)clauses.push({owner:{$in:staff.map(u=>u._id)}});
   }
   const connectors=await Connector.find({provider:'meta','pages.forms.formName':regex}).select('pages.pageId pages.forms.formId pages.forms.formName').lean();
   for(const c of connectors)for(const p of c.pages||[])for(const f of p.forms||[])if(regex.test(f.formName||''))clauses.push({platform:{$in:['facebook','instagram']},page_id:p.pageId,form_id:f.formId});
  }
  parts.push({$or:clauses});
 }
 const base={$and:parts};
 const legacyPipeline=[{$match:Lead.find({$and:[base,{capture_sort_at:null}]}).cast(Lead)},{$set:{__captureSort:captureSortExpression}}];
 if(cursor)legacyPipeline.push({$match:{$or:[{__captureSort:{$lt:cursor.date}},{__captureSort:cursor.date,_id:{$lt:new Lead.base.Types.ObjectId(cursor.id)}}]}});
 legacyPipeline.push({$sort:{__captureSort:-1,_id:-1}},{$limit:limit+1},{$project:{raw_payload:0,touch_history:0}});
 const legacy=await Lead.aggregate(legacyPipeline).allowDiskUse(true);
 const indexed=await Lead.find({$and:[base,{capture_sort_at:{$type:'date'}},cursorClause('capture_sort_at',cursor)]}).sort({capture_sort_at:-1,_id:-1}).limit(limit+1).select('-touch_history').lean();
 const {page,nextCursor}=mergeLeadPages(indexed,legacy,limit);
 const records=page.map(doc=>serialize(req,'lead',doc));
 await addHistoricalFormNames(req,'lead',page,records);
 await addStaffAttribution(req,'lead',page,records);
 const payload={records,nextCursor};
 // Always authorize and re-evaluate the page before issuing 304, including role and attribution changes.
 const etag='"'+createHash('sha256').update(JSON.stringify(payload)).digest('hex')+'"';
 res.set('ETag',etag);
 if(req.get('If-None-Match')===etag)return res.status(304).end();
 res.json(payload);
});
router.get('/records/:module',async(req,res)=>res.json({records:await rows(req,req.params.module)}));
router.get('/record/:module/:id',async(req,res)=>{const m=req.params.module;const doc=await load(req,m,req.params.id);if(role(req)==='agent'&&['estate','property_unit'].includes(m)){const records=await rows(req,m);const found=records.find(x=>x.id===doc.id);if(!found)fail(404,'Record is not public');return res.json({record:found});}const record=serialize(req,m,doc);if(m==='property_unit')Object.assign(record.details,await checkUnitTitle(doc).catch(()=>({titleLocked:true,legalTitleClear:false,titleOverrideActive:false})));await addHistoricalFormNames(req,m,[doc],[record]);await addStaffAttribution(req,m,[doc],[record]);res.json({record});});
router.get('/export/:module',async(req,res)=>{
 const m=req.params.module;await allowed(req,m,'export');
 const format=req.query.format===undefined?'json':req.query.format;
 if(!['json','csv','xlsx'].includes(format)||m!=='lead'&&format!=='json')fail(422,'Unsupported export format');
 const records=await rows(req,m,10000,'export');
 if(format==='json'){
  await audit(req,'export',m,null,{after:{count:records.length,format}});
  return res.set('Content-Disposition','attachment; filename="'+m+'.json"').json({records});
 }
 const table=leadExportTable(records),file=format==='xlsx'?buildLeadXlsx(table):buildLeadCsv(table);
 await audit(req,'export',m,null,{after:{count:records.length,format}});
 res.set('Content-Disposition','attachment; filename="leads.'+format+'"').set('X-Content-Type-Options','nosniff').type(format==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv; charset=utf-8').send(file);
});
// One group submission creates distinct authoritative records in a single transaction.
router.post('/batch/:module',async(req,res)=>{
 const m=req.params.module,{title,details,ids}=req.body||{};
 const inputs=batchItems(m,details,ids);
 const groupId='GRP-'+randomUUID();
 const records=await atomic(async session=>{
  const created=[];
  for(const input of inputs){
   const index=created.length+1;
   if(typeof title!=='string'||!title.trim()||title.length>200)fail(422,'Group title is required');
   const doc=await create(req,m,{title:title.trim().slice(0,180)+' ('+index+'/'+inputs.length+')',details:input},session);
   doc.details.groupId=groupId;doc.details.groupSize=inputs.length;doc.markModified('details');await doc.save({session});
   created.push(serialize(req,m,doc));
  }
  await audit(req,'group_created',m,groupId,{after:{recordIds:created.map(doc=>doc.id),count:created.length}},session);
  return created;
 });
 res.status(201).json({groupId,records});
});
router.post('/records/:module',async(req,res)=>{
 const m=req.params.module;
 if(!Object.hasOwn(FIELDS,m))fail(400,'Unsupported record');
 const doc=await atomic(session=>create(req,m,req.body||{},session));
 if(m==='lead')await sendNearTermLeadReminder(doc._id);
 res.status(201).json({record:serialize(req,m,doc)});
});
// Contact comments are append-only and inherit the lead's role/assignment scope.
router.get('/records/lead/:id/contact-comments',async(req,res)=>{
 if(['agent','buyer'].includes(role(req)))fail(403,'Contact comments are internal');
 const lead=await load(req,'lead',req.params.id);
 const before=req.query.before;
 if(before!==undefined&&!idValid(before))fail(400,'Invalid comment cursor');
 const comments=await LeadActivity.find({lead:lead._id,type:'contact_comment',...(before?{_id:{$lt:before}}:{})}).sort({_id:-1}).limit(21).lean();
 res.json({comments:comments.slice(0,20).map(publicContactComment),nextCursor:comments.length>20?String(comments[19]._id):null});
});
router.post('/records/lead/:id/contact-comments',async(req,res)=>{
 if(['agent','buyer'].includes(role(req)))fail(403,'Contact comments are internal');
 const details=contactCommentInput(req.body);
 const activity=await atomic(async session=>{
  const lead=await load(req,'lead',req.params.id,session,'edit');
  const user=await User.findById(req.user.id).select('name').session(session).lean();
  // A write to the lead serializes this operation against concurrent reassignment.
  await Lead.updateOne({_id:lead._id},{$set:{updated_at:new Date()}},{session});
  const [comment]=await LeadActivity.create([{lead:lead._id,actor:req.user.id,type:'contact_comment',details:{...details,authorName:user?.name||'Staff member'}}],{session});
  await audit(req,'contact_comment_added','lead',lead.id,{after:{interactionId:comment.id}},session);
  return comment;
 });
 res.status(201).json({comment:publicContactComment(activity)});
});
// Explicit follow-up outcomes are atomic, append-only, and scoped to internal lead editors.
router.get('/records/lead/:id/followup-history',async(req,res)=>{
 if(['agent','buyer'].includes(role(req)))fail(403,'Follow-up history is internal');
 const lead=await load(req,'lead',req.params.id);
 const before=req.query.before;if(before!==undefined&&!idValid(before))fail(400,'Invalid history cursor');
 const rows=await LeadActivity.find({lead:lead._id,type:'followup_outcome',...(before?{_id:{$lt:before}}:{})}).sort({_id:-1}).limit(21).lean();
 res.json({history:rows.slice(0,20).map(a=>({id:String(a._id),...a.details,createdAt:a.created_at})),nextCursor:rows.length>20?String(rows[19]._id):null});
});
router.post('/records/lead/:id/followup-outcome',async(req,res)=>{
 if(['agent','buyer'].includes(role(req)))fail(403,'Follow-up actions are internal');
 const {key,outcome,note}=req.body||{};
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)||!['completed','cancelled'].includes(outcome)||typeof note!=='string'||!note.trim()||note.length>4000)fail(422,'Provide a valid follow-up and outcome note');
 const doc=await atomic(async session=>{
  const lead=await load(req,'lead',req.params.id,session,'edit');
  const item=currentFollowup(lead);if(!item||item.key!==key)fail(409,'Follow-up changed. Refresh the lead before recording an outcome.');
  const now=new Date(),user=await User.findById(req.user.id).select('name').session(session).lean();
  await LeadActivity.create([{lead:lead._id,actor:req.user.id,type:'followup_outcome',details:{...outcomeDetails(item,outcome,now,note.trim()),authorName:user?.name||'Staff member'}}],{session});
  lead.custom_fields={...lead.custom_fields,nextAction:null,nextActionDate:null,nextActionTime:null,followupRevision:randomUUID()};
  lead.$locals.skipAutomation=true;await lead.save({session});
  await audit(req,'followup_'+outcome,'lead',lead.id,{after:{followupKey:item.key,dueAt:item.dueAt}},session);
  return lead;
 });
 res.json({record:serialize(req,'lead',doc)});
});
router.patch('/records/:module/:id',async(req,res)=>{
 const {module:m,id}=req.params;
 // Locked workflow records have no generic patch endpoint. Changes use transition endpoints.
 if(!persistent.includes(m))fail(403,'Workflow-controlled records cannot be edited directly');
 const doc=await atomic(async session=>{
  const doc=await load(req,m,id,session,'edit');
  const before=serialize(req,m,doc);
  const input=req.body?.details||{};
  if(m!=='lead'&&(req.body?.consentMode!==undefined||req.body?.consentAttachment!==undefined))fail(422,'Consent attachments are only supported for lead edits');
  let notifyInspection=false;
  if(m==='lead'){
   const permit=['interest','nextAction','nextActionDate','nextActionTime','value','consentBasis','consentDate','consentEvidence'];
   if(Object.keys(input).some(k=>!permit.includes(k)))fail(422,'Lead identity and source cannot be modified here');
   const d=await validateFields(req,m,input,session,true);
   // Empty submitted consent fields are still an attempted update; do not silently discard them.
   const attempted=hasConsentFields(input)||req.body?.consentMode!==undefined||req.body?.consentAttachment!==undefined;
   if(attempted){
    const plan=leadConsentPlan(d,req.body?.consentMode===undefined?'text':req.body.consentMode,req.body?.consentAttachment,doc);
    let fileId=null,fileName=null;
    if(plan.mode==='file'){
     if(plan.attachment){const file=await uploadFile(req,'lead',id,{...plan.attachment,category:'consent_evidence'},session,{leadConsent:true});fileId=file.id;fileName=file.name;}
     else{fileId=await requireEvidence(plan.existingId,'lead',id,['consent_evidence'],session);fileName=doc.consent_evidence_file_name;}
    }
    doc.consent_basis=plan.basis;doc.consent_date=plan.date;doc.consent_text=plan.text;doc.consent_evidence_file=fileId;doc.consent_evidence_file_name=fileName;
   }
   const prior=currentFollowup(doc);
   const changes=leadFollowupChanges(doc.custom_fields,input);
   doc.custom_fields={...doc.custom_fields,...Object.fromEntries(Object.entries(d).filter(([k])=>k==='interest')),...changes};
   const next=currentFollowup(doc);
   if(prior?.key!==next?.key){
    doc.custom_fields={...doc.custom_fields,followupRevision:randomUUID()};
    if(prior){
     const author=await User.findById(req.user.id).select('name').session(session).lean();
     await LeadActivity.create([{lead:doc._id,actor:req.user.id,type:'followup_outcome',details:{...outcomeDetails(prior,next?'rescheduled':'cancelled',new Date()),authorName:author?.name||'Staff member',...(next?{rescheduledTo:next.dueAt}:{}),note:next?'Schedule changed in Edit Lead':'Schedule cleared in Edit Lead'}}],{session});
    }
   }
   if(d.value!==undefined)doc.value=d.value;
  }else{
   const permit={
    estate:['class','lifecycle','location','lga','state','grossArea','netArea','priceBasis','titleRoute','launchDate','layoutReference','accessRoad'],
    block:['unitCount','sizeBand'],property_unit:['areaSqm','premiumFlags','bedrooms','condition','annualRentMinor','serviceChargeMinor','furnishing','handoverDate'],
    client:['address','diaspora','consentBasis','consentDate','consentEvidence'],company:['sector'],opportunity:['probability','closeDate'],
    referral:['contact','agreementReference','commissionBasis','commissionRateBps'],inspection:['scheduledAt','inspectionType'],ticket:['description'],maintenance:['assignee','costMinor','issue'],privacy_request:['owner','dueAt'],
   }[m];
   if(Object.keys(input).some(k=>!permit.includes(k)))fail(422,'One or more fields are controlled by workflow');
   const d=await validateFields(req,m,input,session,true);
   if(m==='referral'&&d.commissionRateBps!==undefined){hardRole(req,'admin','sales_head');if(!Number.isInteger(d.commissionRateBps)||d.commissionRateBps<1||d.commissionRateBps>10000)fail(422,'Commission rate must be 1–10000 basis points');}
   if(m==='block'&&d.unitCount!==undefined){await touchEstate(doc.details.estateId,session);if(!Number.isSafeInteger(d.unitCount)||d.unitCount<1)fail(422,'Registered unit count must be positive');const recorded=await EnterpriseRecord.countDocuments({kind:'property_unit',deletedAt:null,'details.blockId':id}).session(session);if(d.unitCount<recorded)fail(409,'Cannot reduce registered count below existing inventory');}
   if(m==='property_unit'&&doc.status!=='available')fail(409,'Non-available units are locked');
   if(m==='property_unit'&&doc.details.estateId)await touchEstate(doc.details.estateId,session);
   if(m==='estate'){await touchEstate(id,session);if((d.netArea??doc.details.netArea)>(d.grossArea??doc.details.grossArea))fail(422,'Net area exceeds gross area');if(d.lifecycle)doc.status=d.lifecycle;}
   if(m==='inspection'&&doc.status!=='booked')fail(409,'Completed inspection is locked');
   if(m==='inspection'&&((d.scheduledAt!==undefined&&+new Date(d.scheduledAt)!==+new Date(doc.details.scheduledAt))||(d.inspectionType!==undefined&&d.inspectionType!==doc.details.inspectionType))){doc.details.notificationRevision=(doc.details.notificationRevision||0)+1;notifyInspection=true;}
   if(m==='client'&&(d.consentBasis||d.consentDate||d.consentEvidence)&&(!d.consentBasis||!d.consentDate||!d.consentEvidence))fail(422,'Record the complete lawful basis and evidence');
   Object.assign(doc.details,d);doc.markModified('details');doc.updatedBy=req.user.id;
  }
  if(m==='lead')doc.$locals.skipAutomation=true;await doc.save({session});if(notifyInspection)await queueInspection(doc,session,true);await audit(req,'edit',m,id,{before,after:serialize(req,m,doc)},session);return doc;
 });
 if(m==='lead'&&['nextAction','nextActionDate','nextActionTime'].some(k=>Object.hasOwn(req.body?.details||{},k)))await sendNearTermLeadReminder(doc._id);
 res.json({record:serialize(req,m,doc)});
});
// A unit-only administrative override: independent from legal title verification.
router.post('/records/property_unit/:id/title-override',async(req,res)=>{
 if(role(req)!=='admin')fail(403,'Administrator access required');
 const input=titleOverrideInput(req.body);
 if(input.error)fail(422,input.error);
 const doc=await atomic(async session=>{
  const unit=await load(req,'property_unit',req.params.id,session,'edit');
  if(!unit.details.estateId)fail(409,'Link this unit to its actual estate before changing its title lock');
  const title=await checkUnitTitle(unit,session,true);
  const before=unit.details.titleOverride||null;
  if(input.action==='unlock'){
   if(hasUnitTitleOverride(unit))fail(409,'This unit already has an administrative unlock');
   if(title.legalTitleClear)fail(409,'This unit is already unlocked by verified estate title checks');
   unit.details.titleOverride={active:true,reason:input.reason,reference:input.reference||null,authorizedBy:req.user.id,authorizedAt:new Date(),authority:req.user.accountRole||role(req)};
  }else{
   if(!hasUnitTitleOverride(unit))fail(409,'No administrative unlock is active');
   unit.details.titleOverride={...before,active:false,revokedBy:req.user.id,revokedAt:new Date(),revocationReason:input.reason};
  }
  unit.markModified('details');unit.updatedBy=req.user.id;await unit.save({session});
  await audit(req,input.action==='unlock'?'unit_title_admin_unlock':'unit_title_admin_relock','property_unit',unit.id,{reason:input.reason,before:{titleOverride:before},after:{titleOverride:unit.details.titleOverride,legalTitleClear:title.legalTitleClear}},session);
  return unit;
 });
 const record=serialize(req,'property_unit',doc);Object.assign(record.details,await checkUnitTitle(doc));
 res.json({record});
});
router.post('/records/:module/:id/actions/:action',async(req,res)=>{
 const {module:m,id,action}=req.params;
 if(!ACTIONS[m]?.some(a=>a[0]===action))fail(400,'Unknown workflow action');
 const doc=await atomic(session=>transition(req,m,id,action,req.body?.value,session));
 res.json({record:serialize(req,m,doc)});
});
async function archiveRecord(req,m,id){
 hardRole(req,'admin');await allowed(req,m,'delete');
 // Financial, legal, ownership and evidence records cannot be archived even by admin.
 if(!['lead','referral','opportunity','ticket','privacy_request'].includes(m))fail(403,'This record is retained as part of the authoritative history');
 await atomic(async session=>{
  const doc=await load(req,m,id,session,'delete');
  if(m==='referral'&&await EnterpriseRecord.exists({kind:'referral_commission','details.referralId':id}).session(session))fail(409,'Referral partner is linked to retained commission records');
  if(m==='lead'&&(doc.conversion?.clientId||await EnterpriseRecord.exists({deletedAt:null,$or:[{'details.leadId':id},{linkedLead:id}]}).session(session)))fail(409,'Lead is linked to retained records');
  doc.deletedAt=new Date();if(m==='lead')doc.$locals.skipAutomation=true;await doc.save({session});await audit(req,'archive',m,id,{before:{status:doc.status},after:{deletedAt:doc.deletedAt}},session);
 });
}
router.post('/records/:module/:id/archive',async(req,res)=>{
 await archiveRecord(req,req.params.module,req.params.id);res.json({ok:true});
});
const ASSIGNMENT_ROLES=['admin','sales_head','telesales_supervisor'];
function assignmentScope(req,scopeRole=role(req)){
 return scopeRole==='telesales_supervisor'?{$or:[{_id:req.user.id},...reportingTeamQuery(req.user.id,req.user.team).$or]}:{};
}
router.get('/records/:module/:id/assignees',async(req,res)=>{
 const {module:m,id}=req.params;hardRole(req,'admin','sales_head','telesales_supervisor');
 if(!ASSIGNABLE_MODULES.includes(m))fail(422,'Record cannot be reassigned');
 const assignmentRole=await permittedRole(req,m,'edit',ASSIGNMENT_ROLES);
 await load(req,m,id,null,'edit',ASSIGNMENT_ROLES);
 const config=await OikConfig.findOne({key:'permissions'}).lean();
 const users=await User.find({active:true,mustSetPassword:{$ne:true},...assignmentScope(req,assignmentRole)}).select('name role assignedRoles team active mustSetPassword passwordResetRequired').sort({name:1,_id:1}).lean();
 const eligible=users.filter(u=>eligibleAssignee(u,m,config?.value));
 // Only count in-scope executives; do not expose information about excluded staff.
 let telesales;
 if(m==='lead'&&!eligible.some(isInternalTelesales)){
  const executives=await User.find({...assignmentScope(req,assignmentRole),$and:[{$or:[{role:{$in:['telesales','rep']}},{assignedRoles:{$in:['telesales','rep']}}]}]}).select('role assignedRoles active mustSetPassword passwordResetRequired').lean();
  telesales=telesalesAvailability(executives,config?.value);
 }
 res.json({users:eligible.map(u=>({id:String(u._id),name:u.name,role:accountRoleFor(u.role),assignedRoles:accountRolesFor(u),team:u.team||''})),...(telesales?{telesales}:{})});
});
async function assignRecord(req,m,id,uid,{deferEmail=false}={}){
 hardRole(req,'admin','sales_head','telesales_supervisor');
 if(!ASSIGNABLE_MODULES.includes(m))fail(422,'Record cannot be reassigned');
 if(!idValid(uid))fail(422,'Invalid staff member');
 const assignmentKey=await atomic(async session=>{
  const assignmentRole=await permittedRole(req,m,'edit',ASSIGNMENT_ROLES);
  const doc=await load(req,m,id,session,'edit',ASSIGNMENT_ROLES);
  const config=await OikConfig.findOne({key:'permissions'}).session(session).lean();
  const assignee=await User.findOne({_id:uid,active:true,mustSetPassword:{$ne:true},...assignmentScope(req,assignmentRole)}).session(session).lean();
  if(!eligibleAssignee(assignee,m,config?.value))fail(422,'Select an eligible active staff member in your scope');
  const old=m==='lead'?doc.owner:doc.details.ownerId;
  if(m==='lead'){if(!ownerChanged(old,uid))return null;doc.owner=uid;doc.assigned_at=new Date();doc.assignment_notice_revision=randomUUID();doc.assignment_method='manual';doc.assignment_queue='assigned';}else{doc.details.ownerId=uid;doc.markModified('details');}
  if(m==='lead')doc.$locals.skipAutomation=true;await doc.save({session});await audit(req,'assign',m,id,{before:{owner:old},after:{owner:uid}},session);
  return m==='lead'?await queueLeadAssignment(doc,assignee,config?.value,session):null;
 });if(m==='lead'){if(!deferEmail&&assignmentKey)await deliverLeadAssignmentEmails([assignmentKey]);await sendNearTermLeadReminder(id);}
 return assignmentKey;
}
router.post('/records/:module/:id/assign',async(req,res)=>{
 await assignRecord(req,req.params.module,req.params.id,req.body?.userId);res.json({ok:true});
});
// Each item uses the same scoped and audited operation as its individual action.
// Failed items do not roll back successful ones; unexpected errors remain opaque.
router.post('/leads/bulk',async(req,res)=>{
 const {ids,action,userId}=bulkLeadInput(req.body);
 if(action==='delete'){hardRole(req,'admin');await allowed(req,'lead','delete');}
 else {await allowed(req,'lead','edit');if(action==='assign')hardRole(req,'admin','sales_head','telesales_supervisor');}
 const results=[],assignmentKeys=[];
 for(const id of ids){
  try{
   if(action==='delete')await archiveRecord(req,'lead',id);
   else if(action==='assign'){const key=await assignRecord(req,'lead',id,userId,{deferEmail:true});if(key)assignmentKeys.push(key);}
   else await atomic(session=>transition(req,'lead',id,action,undefined,session));
   results.push({id,ok:true});
  }catch(error){
   if(!(error instanceof DomainError)){console.error('Bulk lead operation failed',error?.name);results.push({id,ok:false,error:'Operation could not be confirmed; refresh before retrying'});}
   else results.push({id,ok:false,error:error.message});
  }
 }
 const assignmentEmail=action==='assign'?await deliverLeadAssignmentEmails(assignmentKeys):undefined;
 res.json({results,...(assignmentEmail?{assignmentEmail}:{})});
});
// Compatibility for existing staff directory callers; record assignment uses the scoped endpoint above.
router.get('/assignees',async(req,res)=>{
 hardRole(req,'admin','sales_head','telesales_supervisor');
 const assignmentRole=await permittedRole(req,'lead','edit',ASSIGNMENT_ROLES);
 const users=await User.find({active:true,...assignmentScope(req,assignmentRole)}).select('name role assignedRoles team').lean();
 res.json({users:users.filter(u=>!['buyer','agent','board'].includes(roleFor(u.role))).map(u=>({id:String(u._id),name:u.name,role:roleFor(u.role)}))});
});
router.get('/reporting-team/performance',async(req,res)=>res.json(await reportingPerformance(req,Number(req.query.days??30))));
// Passive polling cannot extend the session or trigger email/other writes.
router.get('/lead-followup-alerts',async(req,res)=>{
 if(!(await getLeadAutomation()).followups)return res.json({alerts:[]});
 const now=new Date(),own=[];
 if(operationalRoles(req.user).some(popupRoleAllowed)&&(await grants(req,'lead','edit')).length){
  const leads=await Lead.find(followupPopupFilter(req.user.id,now)).select('name owner status deletedAt custom_fields.nextAction custom_fields.nextActionDate custom_fields.nextActionTime custom_fields.followupRevision').sort({'custom_fields.nextActionDate':1,_id:1}).limit(100).lean();
  own.push(...leads.map(lead=>followupPopup(lead,req.user.id,now)).filter(Boolean));
 }
 const management=await managementAlerts(req,now);
 res.json({alerts:[...own,...management]});
});
router.get('/lead-followup-management/export',async(req,res)=>{
 const format=req.query.format;if(!['csv','xlsx'].includes(format))fail(422,'Choose CSV or Excel');
 const result=await managementSnapshot(req,new Date(),'export');if(!result)fail(403,'Follow-up export permission required');
 const table={headers:['Lead ID','Lead name','Assigned staff','Next action','Scheduled follow-up date (WAT)','Status','Snapshot limited'],rows:result.items.map(i=>[i.leadId,i.leadName,i.staffName,i.action,new Date(i.dueAt).toLocaleString('en-NG',{timeZone:'Africa/Lagos'})+(i.dateOnly?' (end of day)':''),i.state,result.truncated?'Yes':'No'])};
 const file=format==='xlsx'?buildLeadXlsx(table):buildLeadCsv(table);
 await audit(req,'followup_report_export','lead',null,{after:{format,count:table.rows.length,truncated:result.truncated}});
 res.set('Content-Disposition','attachment; filename="lead-followups.'+format+'"').set('X-Content-Type-Options','nosniff').type(format==='xlsx'?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'text/csv; charset=utf-8').send(file);
});
router.get('/lead-followup-management',async(req,res)=>{
 const result=await managementSnapshot(req);
 if(!result)fail(403,'Team or organization follow-up reporting permission required');
 res.json(result);
});
// Send a live, scoped rich-text report to the signed-in manager's own registered mailbox.
router.post('/lead-followup-management/email',async(req,res)=>{
 if(req.body!==undefined&&(!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length))fail(422,'The report is sent only to your registered email address');
 if(!(await managerRoles(req)).length)fail(403,'Team or organization follow-up reporting permission required');
 if(!smtpConfigured())fail(503,'SMTP is not enabled or configured');
 const now=new Date(),hour=Math.floor(+now/3600000),key=manualDigestRateKey(req.user.id,+now);
 let count;
 try{count=(await OikRecoveryRate.findOneAndUpdate({key},{$inc:{count:1},$setOnInsert:{expiresAt:new Date((hour+2)*3600000)}},{upsert:true,new:true})).count;}
 catch(e){if(e?.code===11000)fail(429,'Please wait before sending another report');throw e;}
 if(count>MANUAL_DIGEST_LIMIT)fail(429,'Maximum of three on-demand follow-up reports per account per hour');
 await audit(req,'followup_report_email_requested','lead',null,{after:{mode:'on_demand'}});
 let result,code;
 try{result=await sendManagementDigestNow(req.user.id,now);}catch(e){code=testErrorCode(e);}
 if(result?.reason==='scope')fail(403,'Follow-up reporting permission changed. Sign in again.');
 if(result?.reason==='email')fail(422,'Your account does not have a valid registered email address');
 if(!result?.accepted&&!code)code='DELIVERY_ERROR';
 let auditWarning=false;
 try{await audit(req,code?'followup_report_email_unconfirmed':'followup_report_email_accepted','lead',null,{after:{mode:'on_demand',...(code?{code}:{accepted:true})}});}catch{auditWarning=true;}
 if(code)return res.status(502).json({error:'SMTP acceptance not confirmed ('+code+'). Check your inbox before retrying.',code,...(auditWarning?{auditWarning:true}:{})});
 res.json({accepted:true,recipient:result.recipient,...(auditWarning?{auditWarning:true}:{})});
});
router.get('/dashboard',async(req,res)=>{
 await allowed(req,'dashboard');const p=await permissions(req);const result={};
 for(const m of ['lead','property_unit','subscription','purchase_receipt','tenancy','ticket','marketing_item','maintenance','inspection']){
  if(p[m].scope==='none')continue;
  const filter=await scoped(req,m),model=m==='lead'?Lead:EnterpriseRecord;
  if(m==='property_unit'&&role(req)==='agent'){const visible=await rows(req,m);result[m]={count:visible.length,byStatus:{available:visible.length},weekly:0};continue;}
  const confirmed=m==='purchase_receipt'&&(await grants(req,m)).some(g=>!['field_sales','agent'].includes(g.role));
  const metrics=await model.aggregate(dashboardPipeline(model.find(filter).cast(model),m,new Date(),confirmed));
  result[m]=dashboardTotals(metrics,m,confirmed);
 }
 const audience=[{userId:req.user.id},{roles:{$in:operationalRoles(req.user)}}];if(role(req)==='buyer'&&req.user.clientId)audience.push({clientId:String(req.user.clientId)});const notices=await OikNotice.find({$or:audience,...(role(req)==='hr'?{module:{$in:Object.keys(p).filter(m=>p[m].scope!=='none')}}:{})}).sort({createdAt:-1}).limit(50).select('title message module recordId createdAt').lean();
 res.json({metrics:result,notices});
});
async function reportData(req,days,action='read'){
 await allowed(req,'reports',action);let window;try{window=reportWindow(days);}catch(e){fail(422,e.message);}
 const p=await permissions(req),sections={};
 const labels={};if(p.estate.scope!=='none'){const estates=await EnterpriseRecord.find(await scoped(req,'estate')).select('title').lean();for(const e of estates)labels[String(e._id)]=e.title;}
 for(const [m,spec] of Object.entries(REPORT_SOURCES)){
  if(p[m]?.scope==='none'||(action==='export'&&!p[m]?.export))continue;
  const filter=await scoped(req,m,null,action),model=m==='lead'?Lead:EnterpriseRecord;
  // Date and status filters apply before the bounded read; never present a partial total as complete.
  filter[spec.date]={$gte:spec.date.startsWith('details.')?window.from.toISOString():window.from,$lte:spec.date.startsWith('details.')?window.to.toISOString():window.to};
  // Mixed details may contain Date or ISO strings from older workflows.
  if(spec.date.startsWith('details.')){delete filter[spec.date];filter.$and=[{$or:[{[spec.date]:{$gte:window.from,$lte:window.to}},{[spec.date]:{$gte:window.from.toISOString(),$lte:window.to.toISOString()}}]}];}
  if(spec.status)filter.status={$in:spec.status};
  const docs=await model.find(filter).select(`status ${spec.date} ${spec.group} ${spec.amount?'amountMinor':''}`).limit(10001).lean();
  if(docs.length>10000)fail(422,'Report exceeds 10000 records; choose a shorter date range');
  const summary=summarizeReport(docs,spec,window,labels);
  // Do not leak estate identifiers or labels beyond a user's estate scope.
  if(spec.group==='details.estateId'){
   const visible=summary.groups.filter(g=>Object.hasOwn(labels,g.key));const outside=summary.groups.filter(g=>!Object.hasOwn(labels,g.key));
   if(outside.length)visible.push({key:'outside-scope',label:'Unclassified / estate outside scope',count:outside.reduce((n,g)=>n+g.count,0),amountMinor:outside.reduce((n,g)=>n+g.amountMinor,0)});summary.groups=visible;
  }
  sections[m]=summary;
 }
 let rent=null;
 if(p.tenancy?.scope!=='none'&&p.tenancy&&(action!=='export'||p.tenancy.export)){const leases=await EnterpriseRecord.find({...await scoped(req,'tenancy',null,action),status:{$in:['active','renewal_due','arrears']}}).select('title status paidMinor details.rentSchedule details.annualRentMinor details.depositMinor details.leaseEnd').limit(10001).lean();if(leases.length>10000)fail(422,'Rent roll exceeds the report limit');rent=rentRoll(leases,window.to);}
 return {periodDays:days,from:window.from,to:window.to,sections,rentRoll:rent};
}
router.get('/reports',async(req,res)=>res.json(await reportData(req,Number(req.query.days||7))));
router.get('/reports/export',async(req,res)=>{
 await allowed(req,'reports','export');const data=await reportData(req,Number(req.query.days||7),'export');
 // Export is an independent permission for every underlying record module as well.
 const p=await permissions(req);for(const m of Object.keys(data.sections))if(!p[m]?.export)delete data.sections[m];if(!p.tenancy?.export)data.rentRoll=null;
 await audit(req,'export','reports',null,{after:{periodDays:data.periodDays,modules:Object.keys(data.sections)}});
 res.set('Content-Disposition','attachment; filename="oik-report.json"').json(data);
});
router.get('/governance',async(req,res)=>{
 await allowed(req,'governance');
 const config=await OikConfig.findOne({key:'governance_readiness'}).lean();
 res.json({items:Object.entries(GOVERNANCE_ITEMS).map(([key,label])=>({key,label,status:'pending',owner:'',evidence:'',...config?.value?.[key]}))});
});
router.put('/governance/:key',async(req,res)=>{
 await allowed(req,'governance','edit');hardRole(req,'admin','legal','compliance');
 const key=req.params.key;if(!Object.hasOwn(GOVERNANCE_ITEMS,key))fail(404,'Unknown readiness item');
 let entry;try{entry=validateGovernance(req.body);}catch(e){fail(422,e.message);}
 await atomic(async session=>{
  const config=await OikConfig.findOne({key:'governance_readiness'}).session(session).lean();
  const updated={...entry,updatedAt:new Date().toISOString(),updatedBy:req.user.id};
  await OikConfig.updateOne({key:'governance_readiness'},{$set:{['value.'+key]:updated}},{upsert:true,session});
  await audit(req,'readiness_updated','governance',key,{before:config?.value?.[key],after:updated},session);
 });res.json({ok:true});
});
router.get('/permissions',async(req,res)=>{
 hardRole(req,'admin');const config=await OikConfig.findOne({key:'permissions'}).lean();
 res.json({matrix:Object.fromEntries(Object.keys(ROLES).map(r=>[r,Object.fromEntries(Object.keys(MODULES).map(m=>[m,effective(r,m,config?.value?.[r]?.[m])]))])),ceilings:Object.fromEntries(Object.keys(ROLES).map(r=>[r,Object.fromEntries(Object.keys(MODULES).map(m=>[m,ceiling(r,m)]))]))});
});
router.put('/permissions/:role/:module',async(req,res)=>{
 hardRole(req,'admin');const {role:r,module:m}=req.params;
 if(!Object.hasOwn(ROLES,r)||['admin','super_admin'].includes(r)||!Object.hasOwn(MODULES,m))fail(422,'Invalid role or module');
 const p=req.body;if(!['none','own','team','all'].includes(p?.scope)||['create','edit','delete','export','approve'].some(k=>typeof p[k]!=='boolean'))fail(422,'Invalid permission cell');
 const cell=effective(r,m,p);
 await atomic(async session=>{
  await OikConfig.updateOne({key:'permissions'},{$set:{['value.'+r+'.'+m]:cell}},{upsert:true,session});
  await audit(req,'permission_changed','permissions',null,{after:{role:r,module:m,cell}},session);
 });res.json({cell});
});
// Serialize account privilege changes and re-check the acting user inside the
// transaction. The unique config key prevents two simultaneous bootstrap grants.
async function lockUserAdministration(req,session){
 await OikConfig.updateOne({key:'user-administration-lock'},{$inc:{value:1}},{upsert:true,session});
 const actor=await User.findOne({_id:req.user.id,active:true,mustSetPassword:{$ne:true},passwordResetRequired:{$ne:true},mustChangePassword:{$ne:true}}).select('role sessionVersion').session(session);
 if(!actor||!['admin','super_admin','hr'].includes(actor.role)||accountRoleFor(actor.role)!==req.user.accountRole||(actor.sessionVersion||0)!==req.user.sessionVersion)fail(403,'User administration access changed; sign in again');
 return actor.role;
}
// Reuse the indexed configuration collection for a durable team catalogue.
// All catalogue writes are serialized with user-administration changes.
const teamConfigKey='team-catalogue';
async function registeredTeams(session=null){
 const row=await OikConfig.findOne({key:teamConfigKey}).session(session).lean();
 return Array.isArray(row?.value)?row.value:[];
}
async function listTeams(session=null,users=null){
 const registered=await registeredTeams(session);
 const members=users??await User.find({deletedAt:null,team:{$type:'string',$ne:''}}).select('team active').session(session).lean();
 return teamDirectory(registered,members);
}
async function saveTeams(teams,session){
 await OikConfig.updateOne({key:teamConfigKey},{$set:{value:teams.map(({name,description})=>({name,description:description||''}))}},{upsert:true,session});
}
async function resolveTeam(value,session){
 // Import existing exact names when assigning a team, so an empty team remains selectable.
 const teams=await listTeams(session);
 let name;try{name=selectableTeam(value,teams);}catch(e){fail(422,e.message);}
 if(teams.some(t=>!t.registered))await saveTeams(teams,session);
 return name;
}
router.get('/teams',async(req,res)=>{
 hardRole(req,'admin','hr');await allowed(req,'teams');res.json({teams:await listTeams()});
});
router.post('/teams',async(req,res)=>{
 hardRole(req,'admin','hr');await allowed(req,'teams','create');
 let input;try{input=teamInput(req.body);}catch(e){fail(422,e.message);}
 const team=await atomic(async session=>{
  await lockUserAdministration(req,session);
  const teams=await listTeams(session);
  if(teamNameExists(teams,input.name))fail(409,'A team with this name already exists');
  const created={...input,members:0,activeMembers:0,registered:true};
  await saveTeams([...teams,created],session);
  await audit(req,'team_created','teams',null,{after:created},session);return created;
 });
 res.status(201).json({team});
});
router.patch('/teams',async(req,res)=>{
 hardRole(req,'admin','hr');await allowed(req,'teams','edit');
 const result=await atomic(async session=>{
  const actor=await lockUserAdministration(req,session);
  const plan=teamEditPlan(await listTeams(session),req.body);
  if(plan.error)fail(plan.status,plan.error);
  let membersUpdated=0;
  if(plan.membershipUpdate){
   // Membership is an exact team-name key; rename everyone in the same
   // transaction, preserving role, supervisorId, sessions and account state.
   const {filter,update}=plan.membershipUpdate;
   if(actor==='hr'){const members=await User.find({...filter,deletedAt:null}).select('role assignedRoles').session(session).lean();if(!hrTeamRenameAllowed(members.flatMap(accountRolesFor)))fail(403,'An administrator must rename teams containing protected or external accounts');}
   const changed=await User.updateMany({...filter,deletedAt:null},update,{session,collation:{locale:'simple'}});
   if(changed.matchedCount!==plan.previous.members)fail(409,'Team membership changed; refresh and try again');
   membersUpdated=changed.modifiedCount;
  }
  await saveTeams(plan.teams,session);
  await audit(req,'team_updated','teams',null,{before:plan.previous,after:{...plan.team,membersUpdated}},session);
  return {team:plan.team,membersUpdated};
 });
 res.json(result);
});
router.get('/users',async(req,res)=>{
 hardRole(req,'admin','hr');await allowed(req,'users');
 const hr=role(req)==='hr';
 const users=await User.find({deletedAt:null,...(hr?{role:{$nin:['agent','buyer']}}:{})}).select('name email role assignedRoles active team supervisorId clientId mustSetPassword passwordResetRequired mustChangePassword superAdminBootstrapPending').sort({name:1,email:1});
 const superCount=users.filter(u=>u.role==='super_admin').length;
 res.json({users:users.map(safeUser),teams:await listTeams(),actorId:req.user.id,canInviteSuper:canInviteRole(req.user.accountRole,'super_admin',superCount),canInviteAdmin:canInviteRole(req.user.accountRole,'admin',superCount),canManagePrivileged:isSuperAdmin(req),canRecoverPendingSuper:!hr&&!isSuperAdmin(req)&&superCount===1,smtpAvailable:smtpConfigured(),...(hr?{manageableRoles:hrManagedRoles}:{})});
});
router.post('/users',async(req,res)=>{
 hardRole(req,'admin','hr');await allowed(req,'users','create');const {name,email,role:requestedRole,roles:requestedRoles,team,clientId,supervisorId}=req.body||{};
 let selection;try{selection=parseAssignedRoles(requestedRoles,requestedRole);}catch(e){fail(422,e.message);}const r=selection.role;
 if(role(req)==='hr'&&(!selection.assignedRoles.every(hrManagedRole)||clientId))fail(403,'HR may invite internal employees in authorized roles only');
 if(typeof name!=='string'||!name.trim()||name.length>200||typeof email!=='string'||!/^\S+@\S+\.\S+$/.test(email)||!Object.hasOwn(ROLES,r))fail(422,'Enter a named user, valid email and role');
 if(r==='buyer'){await internal('client',clientId);}
 const token=invitation(),passwordHash=await bcrypt.hash(invitation(),12);
 let mailKey;
 const user=await atomic(async session=>{
  const actor=await lockUserAdministration(req,session);
  const superCount=await User.countDocuments({role:'super_admin',deletedAt:null}).session(session);
  if(actor==='hr'?!selection.assignedRoles.every(hrManagedRole):!selection.assignedRoles.every(role=>canInviteRole(actor,role,superCount)))fail(403,'This role can only be granted by an authorized administrator');
  if(supervisorId!==undefined&&supervisorId!==null){if(!idValid(supervisorId))fail(422,'Invalid supervisor reference');const manager=await User.findById(supervisorId).session(session).lean();const error=reportingAssignmentError(selection,manager);if(error)fail(422,error);}
  const selectedTeam=await resolveTeam(team===undefined?'':team,session);
  const [u]=await User.create([{name,email:email.trim().toLowerCase(),role:r,assignedRoles:selection.assignedRoles,team:selectedTeam,clientId:r==='buyer'?clientId:null,...(supervisorId!==undefined?{supervisorId}:{}),passwordHash,mustSetPassword:true,superAdminBootstrapPending:actor==='admin'&&r==='super_admin'&&superCount===0,inviteHash:hashToken(token),inviteExpiresAt:new Date(Date.now()+DAY)}],{session});
  mailKey=await queueCredential(u,'invite',token,new Date(u.inviteExpiresAt),session);
  await audit(req,'user_invited','users',u.id,{after:safeUser(u)},session);return u;
 });
 const emailDelivery=await deliverAccountMail(mailKey);
 res.status(201).json({user:safeUser(user),emailDelivery,...(role(req)!=='hr'&&emailDelivery!=='sent'?{inviteToken:token}:{})});
});
// A separate command: no role/activation changes can be smuggled into a credential reset.
router.post('/users/:id/temporary-password',async(req,res)=>{
 hardRole(req,'admin');await allowed(req,'users','edit');
 const {id}=req.params;if(!idValid(id))fail(422,'Invalid user');
 const body=req.body||{};
 if(Object.keys(body).length!==1||!passwordValid(body.password))fail(422,'Enter a strong temporary password (12+ characters, upper/lowercase, digit, symbol; maximum 72 bytes)');
 let noticeKey=null;
 const user=await atomic(async session=>{
  const actor=await lockUserAdministration(req,session);
  const target=await User.findOne({_id:id,deletedAt:null}).select('+passwordHash +passwordHistory +temporaryPasswordExpiresAt').session(session);
  if(!target)fail(404,'User not found');
  const error=temporaryPasswordError({actor,user:target,self:String(target._id)===String(req.user.id)});
  if(error)fail(error.status,error.error);
  for(const old of [target.passwordHash,...(target.passwordHistory||[])])if(old&&await bcrypt.compare(body.password,old))fail(422,'Choose a temporary password the user has not used before');
  const passwordHash=await bcrypt.hash(body.password,12),before=safeUser(target);
  const updated=await User.findOneAndUpdate({_id:target._id,active:true,deletedAt:null,passwordHash:target.passwordHash,role:target.role},temporaryPasswordUpdate(target,passwordHash),{new:true,session});
  if(!updated)fail(409,'Account changed; reload and try again');
  await OikSession.deleteMany({user:target._id},{session});
  await audit(req,'password_reset_temporary','users',id,{before,after:safeUser(updated)},session);
  noticeKey=smtpConfigured()?await queuePasswordNotice(updated,session):null;
  return updated;
 });
 res.json({user:safeUser(user),noticeQueued:Boolean(noticeKey)});
});
router.patch('/users/:id',async(req,res)=>{
 hardRole(req,'admin','hr');await allowed(req,'users','edit');const {id}=req.params;if(!idValid(id)||String(id).toLowerCase()===String(req.user.id).toLowerCase())fail(422,'You cannot change your own account here');
 const p=req.body||{};if(Object.keys(p).some(k=>!['name','role','roles','team','active','clientId','resetPassword','resetDelivery','supervisorId'].includes(k)))fail(422,'Unknown user setting');
 if(p.name!==undefined&&(typeof p.name!=='string'||!p.name.trim()||p.name.trim().length>200))fail(422,'Enter a valid employee name');
 if(p.role!==undefined&&!Object.hasOwn(ROLES,p.role))fail(422,'Invalid role');
 if(p.active!==undefined&&typeof p.active!=='boolean')fail(422,'Invalid active state');
 let resetDelivery;try{resetDelivery=adminResetRequest(p);}catch(e){fail(422,e.message);}
 const token=resetDelivery?invitation():null;
 let mailKey,inviteReset=false;
 const user=await atomic(async session=>{
  const actor=await lockUserAdministration(req,session);
  const u=await User.findOne({_id:id,deletedAt:null}).select('+resetHash +resetExpiresAt +inviteHash +inviteExpiresAt').session(session);if(!u)fail(404,'User not found');
  const rolesChanged=Object.hasOwn(p,'role')||Object.hasOwn(p,'roles');
  let selection;try{selection=rolesChanged?parseAssignedRoles(p.roles,p.role??accountRoleFor(u.role)):{role:u.role,assignedRoles:accountRolesFor(u)};}catch(e){fail(422,e.message);}
  const nextRole=selection.role,nextActive=p.active??u.active;
  if(rolesChanged&&u.mustChangePassword&&selection.assignedRoles.some(r=>['admin','super_admin'].includes(r)))fail(409,'The user must replace their temporary password before being granted administrator access');
  const superCount=await User.countDocuments({role:'super_admin',deletedAt:null}).session(session);
  if(actor==='hr'){
   if(!accountRolesFor(u).every(hrManagedRole)||!selection.assignedRoles.every(hrManagedRole))fail(403,'This account or role requires an administrator');
   const message=hrAccountChangeError({target:u.role,nextRole,self:String(id)===String(req.user.id),clientIdSpecified:Object.hasOwn(p,'clientId'),resetDelivery,pending:u.mustSetPassword});if(message)fail(403,message);
  }else if(!canManageUser({actor,target:u.role,nextRole,self:String(u._id)===String(req.user.id),superCount,pending:u.mustSetPassword&&u.superAdminBootstrapPending===true,resetOnly:!!token,roleChangeOnly:rolesChanged&&Object.keys(p).every(k=>['role','roles'].includes(k))}))fail(403,'Use a role-only update to grant administrator access; other changes to privileged accounts require a Super Administrator');
  const activeSuperCount=await User.countDocuments({role:'super_admin',active:true}).session(session);
  if(removesLastSuper({role:u.role,active:u.active,nextRole,nextActive,activeSuperCount}))fail(409,'The last active Super Administrator cannot be suspended or demoted');
  const before=safeUser(u);
  if(token){
   const plan=adminResetPlan(u,resetDelivery,smtpConfigured(),hashToken(token));
   if(plan.error)fail(plan.status,plan.error);
   inviteReset=plan.kind==='invite';
   Object.assign(u,plan.changes);
   if(resetDelivery==='email')mailKey=await queueCredential(u,plan.kind,token,plan.expiresAt,session);
   u.sessionVersion=(u.sessionVersion||0)+1;await u.save({session});await OikSession.deleteMany({user:u._id},{session});
   await audit(req,'password_reset_requested','users',id,{before,after:{...safeUser(u),resetDelivery}},session);return u;
  }
  if(Object.hasOwn(p,'supervisorId')){
   if(p.supervisorId!==null){if(!idValid(p.supervisorId))fail(422,'Invalid supervisor reference');if(String(p.supervisorId)===String(u._id))fail(422,'A user cannot report to themselves');const manager=await User.findById(p.supervisorId).session(session).lean();const error=reportingAssignmentError({id:u.id,...selection},manager);if(error)fail(422,error);}
   u.supervisorId=p.supervisorId;
  }else if(!isReportRole(selection)&&u.supervisorId)u.supervisorId=null;
  if(isSupervisorRole(u)&&!isSupervisorRole(selection)){
   const changed=await User.updateMany({supervisorId:u._id},{$set:{supervisorId:null}},{session});
   await audit(req,'reporting_team_cleared','users',id,{after:{cleared:changed.modifiedCount}},session);
  }
  if(p.name!==undefined)u.name=p.name.trim();
  if(rolesChanged){u.role=nextRole;u.assignedRoles=selection.assignedRoles;if(nextRole!=='super_admin')u.superAdminBootstrapPending=false;}if(Object.hasOwn(p,'team'))u.team=await resolveTeam(p.team,session);if(p.active!==undefined)u.active=p.active;
  if(u.role==='buyer'){const client=await internal('client',p.clientId||String(u.clientId),session);u.clientId=client.id;}else u.clientId=null;
  if(rolesChanged||p.active!==undefined){u.resetHash=undefined;u.resetExpiresAt=undefined;}
  u.sessionVersion=(u.sessionVersion||0)+1;await u.save({session});await OikSession.deleteMany({user:u._id},{session});await audit(req,Object.hasOwn(p,'supervisorId')?'reporting_assignment_changed':'user_changed','users',id,{before,after:safeUser(u)},session);return u;
 });const emailDelivery=mailKey?await deliverAccountMail(mailKey):undefined;res.json({user:safeUser(user),emailDelivery,...(role(req)!=='hr'?(token&&resetDelivery==='manual'?{resetToken:token}:token&&inviteReset&&emailDelivery!=='sent'?{inviteToken:token}:{}):{})});
});
router.delete('/users/:id',async(req,res)=>{
 hardRole(req,'admin');await allowed(req,'users','delete');
 const {id}=req.params;if(!idValid(id))fail(422,'Invalid user');
 await atomic(async session=>{
  const actor=await lockUserAdministration(req,session);
  const u=await User.findOne({_id:id,deletedAt:null}).select('+resetHash +resetExpiresAt +inviteHash +inviteExpiresAt').session(session);
  if(!u)fail(404,'User not found');
  const activeSuperCount=await User.countDocuments({role:'super_admin',active:true,deletedAt:null}).session(session);
  const activeAdminCount=await User.countDocuments({role:{$in:['admin','super_admin']},active:true,deletedAt:null}).session(session);
  const error=deleteUserError({actor,target:u.role,self:String(req.user.id)===String(u._id),active:u.active,activeSuperCount,activeAdminCount});
  if(error)fail(error.status,error.message);
  if(await Lead.exists({owner:u._id,deletedAt:null,status:{$in:['new','contacted','qualified','nurturing']}}).session(session))fail(409,'Reassign this user’s open leads before deleting the account');
  if(await User.exists({supervisorId:u._id,deletedAt:null,active:true}).session(session))fail(409,'Reassign this user’s active direct reports before deleting the account');
  const before=safeUser(u);
  u.active=false;u.deletedAt=new Date();u.supervisorId=null;u.inviteHash=undefined;u.inviteExpiresAt=undefined;u.resetHash=undefined;u.resetExpiresAt=undefined;
  u.sessionVersion=(u.sessionVersion||0)+1;
  await u.save({session});await OikSession.deleteMany({user:u._id},{session});
  await audit(req,'user_deleted','users',id,{before,after:{active:false,deletedAt:u.deletedAt}},session);
 });
 res.json({ok:true});
});
router.get('/migration',async(req,res)=>{
 hardRole(req,'admin');
 const [estates,units,missingConsent,legacySales,legacyReceipts,legacyRentals,blocks,clientConsent,unverifiedClients]=await Promise.all([
 EnterpriseRecord.find({kind:'estate',deletedAt:null}).select('title details.code details.lifecycle').lean(),
 EnterpriseRecord.find({kind:'property_unit',deletedAt:null}).select('title status details.estateName details.estateId details.unitNumber details.blockId').lean(),
 Lead.countDocuments({deletedAt:null,$or:[{consent_basis:{$exists:false}},{consent_date:{$exists:false}}]}),
 (await import('../models/Sale.js')).default.countDocuments(),EnterpriseRecord.countDocuments({kind:'receipt'}),EnterpriseRecord.countDocuments({kind:'rental'}),
 EnterpriseRecord.find({kind:'block',deletedAt:null}).select('title details.estateId details.blockCode details.unitCount').lean(),
 EnterpriseRecord.countDocuments({kind:'client',deletedAt:null,$or:[{'details.consentBasis':{$exists:false}},{'details.consentDate':{$exists:false}},{'details.consentEvidence':{$exists:false}},{'details.consentBasis':null},{'details.consentDate':null},{'details.consentEvidence':null}]}),
 EnterpriseRecord.countDocuments({kind:'client',deletedAt:null,'details.kycStatus':{$ne:'complete'}})]);
 const blockReconciliation=blocks.map(b=>{const registered=Number.isSafeInteger(b.details.unitCount)?b.details.unitCount:null;const recorded=units.filter(u=>u.details?.blockId===String(b._id)&&u.details?.estateId===b.details.estateId).length;return {id:String(b._id),title:b.title,estateId:b.details.estateId,registered,recorded,difference:registered===null?null:recorded-registered};});
 const estateIds=new Set(estates.map(e=>String(e._id))),blockIds=new Set(blocks.map(b=>String(b._id)));
 const invalidLinks=units.filter(u=>u.details?.estateId&&!estateIds.has(u.details.estateId)||u.details?.blockId&&!blockIds.has(u.details.blockId)).length;
 res.json({blockReconciliation,clientConsent,unverifiedClients,invalidLinks,estates:estates.map(x=>({id:String(x._id),title:x.title,code:x.details?.code,lifecycle:x.details?.lifecycle})),unlinkedUnits:units.filter(x=>!x.details?.estateId).map(x=>({id:String(x._id),title:x.title,estateName:x.details?.estateName,status:x.status,reference:x.details?.unitNumber})),missingConsent,legacySales,legacyReceipts,legacyRentals,totalUnits:units.length});
});
router.post('/migration/link-unit',async(req,res)=>{
 hardRole(req,'admin');const {unitId,estateId}=req.body||{};
 await atomic(async session=>{
  const unit=await internal('property_unit',unitId,session),estate=await touchEstate(estateId,session);
  if(unit.details.estateId)fail(409,'Unit already linked to an estate');
  if(!estate.details.code)fail(422,'Configure estate code before linking its inventory');
  const before={estateName:unit.details.estateName,unitNumber:unit.details.unitNumber};
  Object.assign(unit.details,{estateId:estate.id,estateName:estate.title,unitNumber:String(unit.details.unitNumber||'').toUpperCase()});
  if(!unit.details.unitNumber)fail(422,'Unit reference must first be reconciled to registered layout');
  unit.markModified('details');await unit.save({session});await audit(req,'migration_link','property_unit',unit.id,{before,after:{estateId:estate.id}},session);
 });res.json({ok:true});
});
router.post('/migration/estate-code',async(req,res)=>{
 hardRole(req,'admin');const {estateId,code}=req.body||{};
 if(typeof code!=='string'||!/^[-A-Za-z0-9_]{1,40}$/.test(code))fail(422,'Enter a valid estate code');
 await atomic(async session=>{const doc=await touchEstate(estateId,session);if(doc.details.code)fail(409,'Estate already has a code');doc.details.code=code.toUpperCase();doc.markModified('details');await doc.save({session});await audit(req,'migration_estate_code','estate',doc.id,{after:{code:doc.details.code}},session);});res.json({ok:true});
});
router.get('/activity',async(req,res)=>{
 await allowed(req,'activity');
 if(role(req)==='hr'&&!operationalRoles(req.user).some(oversightRole)){
  const staff=await User.find({role:{$nin:['agent','buyer']}}).select('name role active').lean();const internal=staff.filter(u=>hrStaffRole(u.role));
  const events=await OikAudit.find({actor:{$in:internal.map(u=>u._id)},result:'allowed',module:{$in:hrActivityModules}}).sort({createdAt:-1}).limit(500).select('actor role action module createdAt').lean();
  return res.json({events:events.map(e=>hrActivityEvent(e,staffNames(internal)))});
 }
 if(!operationalRoles(req.user).some(oversightRole))fail(403,'Executive oversight access required');
 const modules=activityModules(await permissions(req));
 const events=await OikAudit.find({result:'allowed',module:{$in:modules}}).sort({createdAt:-1}).limit(500).select('actor role action module recordId createdAt').lean();
 const names=await namesFor(events.map(e=>e.actor));
 res.json({events:events.map(e=>activityEvent(e,names))});
});
// HR reporting deliberately returns staff-level aggregates, never customer details or financial amounts.
router.get('/hr/performance',async(req,res)=>{
 hardRole(req,'hr');await allowed(req,'reports');const days=Number(req.query.days??30);if(![7,30,90,0].includes(days))fail(422,'Choose 7, 30, 90 days or all time');
 const staff=(await User.find({role:{$nin:['agent','buyer']}}).select('name role team active').sort({name:1}).lean()).filter(u=>hrStaffRole(u.role));
 const ids=staff.map(u=>u._id),strings=ids.map(String),from=days?new Date(Date.now()-days*DAY):null;
 const dateFilter=key=>from?{[key]:{$gte:from}}:{};
 const recordCounts=kind=>EnterpriseRecord.aggregate([{$match:{kind,deletedAt:null,...dateFilter('createdAt'),$or:[{'details.ownerId':{$in:strings}},{'details.ownerId':{$exists:false},createdBy:{$in:ids}}]}},{$group:{_id:{owner:{$cond:[{$eq:[{$type:'$details.ownerId'},'missing']},{$toString:'$createdBy'},'$details.ownerId']},status:'$status'},count:{$sum:1}}}]);
 const [actions,leads,opportunities,inspections]=await Promise.all([
  OikAudit.aggregate([{$match:{actor:{$in:ids},result:'allowed',module:{$in:hrActivityModules},...dateFilter('createdAt')}},{$group:{_id:'$actor',count:{$sum:1},lastActivity:{$max:'$createdAt'}}}]),
  Lead.aggregate([{$match:{owner:{$in:ids},deletedAt:null,...dateFilter('created_at')}},{$group:{_id:{owner:'$owner',status:'$status'},count:{$sum:1}}}]),recordCounts('oik_opportunity'),recordCounts('inspection')
 ]);
 res.json({days,staff:hrPerformanceRows(staff,actions,leads,opportunities,inspections)});
});
router.get('/audit',async(req,res)=>{
 await allowed(req,'audit');const events=await OikAudit.find().sort({createdAt:-1}).limit(500).select('-__v').lean();
 const names=await namesFor(events.map(e=>e.actor));
 res.json({events:events.map(e=>({...e,actorName:staffName(e.actor,names,'System')}))});
});
router.get('/records/:module/:id/files',async(req,res)=>res.json({files:await listFiles(req,req.params.module,req.params.id)}));
router.post('/records/:module/:id/files',async(req,res)=>res.status(201).json({file:await atomic(session=>uploadFile(req,req.params.module,req.params.id,req.body,session))}));
router.get('/records/:module/:id/files/:fileId/download',async(req,res)=>{const {file,bytes}=await downloadFile(req,req.params.module,req.params.id,req.params.fileId);sendAttachment(res,file,bytes);});
router.get('/records/:module/:id/signatures',async(req,res)=>res.json({signatures:await listSignatures(req,req.params.module,req.params.id)}));
router.post('/records/:module/:id/signatures',async(req,res)=>res.status(201).json({signature:await atomic(session=>requestSignature(req,req.params.module,req.params.id,req.body,session))}));
router.post('/records/:module/:id/signatures/:sigId/sign',async(req,res)=>res.json({signature:await signAgreement(req,req.params.module,req.params.id,req.params.sigId,req.body,atomic)}));
router.post('/records/:module/:id/signatures/:sigId/cancel',async(req,res)=>res.json({signature:await atomic(session=>cancelSignature(req,req.params.module,req.params.id,req.params.sigId,session))}));
router.get('/records/:module/:id/signatures/:sigId/document',async(req,res)=>{const {file,bytes}=await signingDocument(req,req.params.module,req.params.id,req.params.sigId);sendAttachment(res,file,bytes);});
router.get('/records/:module/:id/signatures/:sigId/certificate',async(req,res)=>{const bytes=await signingCertificate(req,req.params.module,req.params.id,req.params.sigId);sendAttachment(res,{name:'signing-certificate-'+req.params.sigId+'.pdf',mime:'application/pdf'},bytes);});
router.get('/records/:module/:id/pdf',async(req,res)=>{const pdf=await downloadDocument(req,req.params.module,req.params.id);sendAttachment(res,pdf,pdf.bytes);});
router.get('/mail',async(req,res)=>{
 hardRole(req,'admin');const jobs=await OikMail.find().select('kind module recordId status attempts nextAt lastError sentAt createdAt').sort({createdAt:-1}).limit(200).lean();
 res.json({configured:smtpConfigured(),jobs});
});
router.post('/mail/test',async(req,res)=>{
 hardRole(req,'admin');
 let recipient;try{recipient=testRecipient(req.body);}catch(e){fail(422,e.message);}
 if(!smtpConfigured())fail(503,'SMTP is not enabled or configured');
 // Reuse the existing unique, expiring rate-limit store, with its own namespace.
 const now=Date.now(),hour=Math.floor(now/3600000),key=testRateKey(req.user.id,now);
 let count;
 try{count=(await OikRecoveryRate.findOneAndUpdate({key},{$inc:{count:1},$setOnInsert:{expiresAt:new Date((hour+2)*3600000)}},{upsert:true,new:true})).count;}
 catch(e){if(e?.code===11000)fail(429,'Please wait before sending another test email');throw e;}
 if(count>TEST_LIMIT)fail(429,'Maximum of three SMTP test emails per administrator per hour');
 await audit(req,'smtp_test_requested','mail',null,{after:{recipient}});
 let code;
 try{await sendSmtpTest(recipient);}catch(e){code=testErrorCode(e);}
 // Do not expose SMTP replies, credentials, or tokens, and do not retry a test automatically.
 let auditWarning=false;
 try{await audit(req,code?'smtp_test_unconfirmed':'smtp_test_accepted','mail',null,{after:{recipient,...(code?{code}:{accepted:true})}});}catch{auditWarning=true;}
 if(code)return res.status(502).json({error:'SMTP acceptance not confirmed ('+code+'). Check the recipient inbox before retrying.',code,...(auditWarning?{auditWarning:true}:{})});
 res.json({accepted:true,recipient,...(auditWarning?{auditWarning:true}:{})});
});
router.post('/mail/:id/retry',async(req,res)=>{
 hardRole(req,'admin');if(!idValid(req.params.id))fail(400,'Invalid notification ID');
 let key=null;
 await atomic(async session=>{
  const job=await OikMail.findOne({_id:req.params.id}).select('+credentialToken').session(session);
  if(!job)fail(404,'Notification not found');
  const accountMessage=['user_onboarding','password_reset','password_changed_notice'].includes(job.kind);
  if(!['failed','skipped'].includes(job.status)&&!(accountMessage&&['retry','pending'].includes(job.status)))fail(409,'This notification cannot be retried');
  if(job.credential?.kind&&(!job.credentialToken||new Date(job.credential.expiresAt)<=new Date()))fail(409,'Credential link expired or consumed. Generate a new invitation or password reset.');
  const changed=await OikMail.updateOne({_id:job._id,status:job.status},{$set:{status:'pending',attempts:0,nextAt:new Date(),lastError:null}},{session});
  if(!changed.matchedCount)fail(409,'Notification status changed');
  if(accountMessage)key=job.key;
  await audit(req,'notification_retry','mail',job.id,{},session);
 });
 const emailDelivery=await deliverAccountMail(key);
 res.json({ok:true,emailDelivery});
});
// Audit rejected actions, including read/URL authorization failures. Unexpected faults remain faults.
router.use(async(err,req,res,next)=>{
 if(err?.code===11000)err=Object.assign(new Error('A record with this unique reference already exists'),{status:409});
 if(err?.status&&err.status<500){try{await audit(req,req.method,req.params?.module||req.path.slice(0,100),req.params?.id,{result:'blocked',reason:err.message});}catch(auditError){return next(auditError);}return res.status(err.status).json({error:err.message});}
 next(err);
});
export default router;

