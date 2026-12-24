import {leadFollowupChanges} from './leadInteractionRules.js';
import {pipelineStageMove} from './pipelineStageRules.js';
import {unitReferenceForId} from '../services/unitReference.js';
import {nextBlockCode} from './blockCodes.js';
import {unitTitleStatus} from './unitTitleOverrideRules.js';
import {validateTemplate} from './templateRules.js';
import User from '../models/User.js';
import {getDeskTicket,validTicketId} from '../services/botpressDesk.js';
import {earnedCommission,exportRequestAllowed} from './completionRules.js';
import {randomUUID} from 'node:crypto';
import {marketingScope,marketingReviewEvidence} from './marketingContentRules.js';
import {marketingReviewAuthority,permitsOwnMarketingReview} from './socialPublishingRules.js';
import {validateResaleOffer,verifiedResaleSettlement} from './resaleControls.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import Lead from '../models/Lead.js';
import LeadActivity from '../models/LeadActivity.js';
import {LEAD_CONVERSION_ROLES,conversionInput,conversionState,validConsent,matchedClient,clientLinkedToLead} from './leadConversionRules.js';
import {normaliseEmail,normalisePhone} from '../services/normalize.js';
import {audit} from './models.js';
import {FIELDS} from './fields.js';
import {allowed,load,internal,fail,hardRole,different,role,same,kindOf,bankAccounts,grants,permittedRole,scoped,conversionPermissions} from './access.js';
import {queueClient} from './queue.js';
import {queueInspection,queueTransaction} from './transactionNotices.js';
import {completedAgreement} from './signatures.js';
import {requireEvidence} from './files.js';
import {estateClear,expiresOn,renewalDates,DAY,isSuperAdmin,INSPECTION_OUTCOME_ROLES,operationalRoles,SUBSCRIPTION_WORKFLOW_ROLES,ALLOCATION_CREATE_ROLES} from './policy.js';

const requiredText=(value,label,max=4000)=>{
 if(typeof value!=='string'||!value.trim()||value.length>max)fail(422,label+' is required');
 return value.trim();
};
export async function validateFields(req,m,input,session,partial=false,allowMissingMarketingEstate=false){
 const fields=FIELDS[m];if(!fields||!input||typeof input!=='object'||Array.isArray(input))fail(400,'Invalid fields');
 for(const k of Object.keys(input))if(!(k in fields))fail(422,'Unknown or controlled field: '+k);
 const out={};
 for(const [k,f] of Object.entries(fields)){
  const v=input[k];
  if(f.type==='generated'){if(v!==undefined&&v!==null&&v!=='')fail(422,f.label+' is automatically generated');continue;}
  if(v===undefined||v===null||v===''){if(!partial&&f.required&&!(allowMissingMarketingEstate&&m==='marketing_item'&&k==='estateId'))fail(422,f.label+' is required');continue;}
  if(f.type==='boolean'){if(typeof v!=='boolean')fail(422,f.label+' is invalid');out[k]=v;}
  else if(f.type==='number'){if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>Number.MAX_SAFE_INTEGER||(f.integer&&!Number.isSafeInteger(v)))fail(422,f.label+' is invalid');out[k]=v;}
  else if(f.type==='select'){if(!f.options.includes(v))fail(422,f.label+' is invalid');out[k]=v;}
  else if(f.type==='time'){if(typeof v!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(v))fail(422,f.label+' is invalid');out[k]=v;}
  else if(f.type==='date'){if(typeof v!=='string'||Number.isNaN(Date.parse(v)))fail(422,f.label+' is invalid');out[k]=new Date(v).toISOString();}
  else if(f.type==='reference'){await load(req,f.module,v,session);out[k]=v;}
  else if(f.type==='bank'){const account=bankAccounts().find(a=>a.id===v);if(!account)fail(422,'Select a configured company bank account');out[k]=account.id;}
  else if(f.type==='email'){const email=normaliseEmail(v);if(!email)fail(422,f.label+' is invalid');out[k]=email;}
  else out[k]=requiredText(v,f.label);
 }
 if(out.phone){out.phone=normalisePhone(out.phone);if(!out.phone)fail(422,'Enter a valid phone number');}
 if(out.probability>100)fail(422,'Probability must be 0–100');
 if(out.consentDate&&new Date(out.consentDate)>new Date())fail(422,'Consent date cannot be in the future');
 return out;
}
export async function touchEstate(estateId,session){
 const estate=await internal('estate',estateId,session);
 // Serialize all title checks and gated transactions on the same estate document.
 await EnterpriseRecord.updateOne({_id:estate._id,deletedAt:null},{$inc:{'details.controlRevision':1}},{session});
 return estate;
}
export async function checkEstate(estateId,session=null,lock=false){
 if(lock)await touchEstate(estateId,session);
 else await internal('estate',estateId,session);
 const checks=await EnterpriseRecord.find({kind:'due_diligence',deletedAt:null,'details.estateId':estateId}).sort({createdAt:-1,_id:-1}).session(session).lean();
 return estateClear(checks);
}
export async function checkUnitTitle(unit,session=null,lock=false){
 if(!unit.details?.estateId)return {legalTitleClear:false,titleOverrideActive:false,titleLocked:true};
 // Use the same estate transaction lock as approvals, receipts and reservations.
 const legalTitleClear=await checkEstate(unit.details.estateId,session,lock);
 return unitTitleStatus(unit,legalTitleClear);
}
export async function requireClear(unit,session){
 if((await checkUnitTitle(unit,session,true)).titleLocked)fail(409,'Unit title locked: complete estate due diligence or obtain an audited administrator unlock for this unit');
}
async function noMaintenance(unit,session){
 if(await EnterpriseRecord.exists({kind:'maintenance',deletedAt:null,'details.unitId':unit.id,'details.priority':{$in:['high','critical']},status:{$ne:'closed'}}).session(session))fail(409,'High-priority maintenance is open');
}
export async function checkMarketingProperty(details,session){
 const scope=marketingScope(details.socialPublication?.category,details.estateId,details.unitId);
 if(scope.error)fail(422,scope.error);
 if(!scope.requiresEstate)return scope;
 if(details.unitId){const unit=await internal('property_unit',details.unitId,session);if(unit.details.estateId!==details.estateId)fail(422,'Unit and estate do not match');await requireClear(unit,session);await noMaintenance(unit,session);}
 else if(!await checkEstate(details.estateId,session,true))fail(409,'Estate is locked by title due diligence; select an eligible unit for a unit-specific advertisement');
 return scope;
}
async function setUnit(unit,status,session,extra={}){
 const result=await EnterpriseRecord.updateOne({_id:unit._id,status:unit.status,deletedAt:null},{$set:{status,'details.availability':status,...extra}},{session});if(!result.matchedCount)fail(409,'Unit changed; retry the operation');
}
const createRecord=async(req,m,title,details,status,session,amountMinor=0)=>{
 const doc=new EnterpriseRecord({kind:kindOf(m),title,status,details,amountMinor,createdBy:req.user.id,updatedBy:req.user.id});
 if(m==='property_unit'){doc.details.unitNumber=unitReferenceForId(doc._id);doc.markModified('details');}
 await doc.save({session});
 await audit(req,'create',m,doc.id,{after:{status,details:doc.details}},session);
 return doc;
};
const state=(doc,allowedStates)=>{if(!allowedStates.includes(doc.status))fail(409,'Current state does not permit that action');};
const createDepartments={due_diligence:['legal'],title_document:['legal'],document_template:['legal'],referral_commission:['sales_head'],subscription:SUBSCRIPTION_WORKFLOW_ROLES,purchase_receipt:['telesales','telesales_supervisor','sales_head','facility'],allocation:ALLOCATION_CREATE_ROLES,client_document:['legal'],tenancy:['facility']};
const transitionDepartments={inspection:INSPECTION_OUTCOME_ROLES,client:['legal'],subscription:SUBSCRIPTION_WORKFLOW_ROLES,purchase_receipt:['finance'],title_document:['legal'],client_document:['legal'],tenancy:['facility'],maintenance:['facility'],document_template:['legal'],referral_commission:['finance'],export_request:['admin']};
function actionDepartments(m,action){
 if(m==='lead'&&action==='convert')return LEAD_CONVERSION_ROLES;
 if(m==='resale')return ['resale_cancel','list','resale_offer'].includes(action)?['sales_head']:action==='resale_settle'?['finance']:['legal'];
 if(m==='marketing_item')return action==='publish'?['sales_head','telesales','telesales_supervisor','field_sales']:['admin','compliance','social_media_manager'];
 return transitionDepartments[m];
}

export async function create(req,m,body,session,socialPublication=null){
 const departments=m==='marketing_item'&&!socialPublication?operationalRoles(req.user).filter(r=>r!=='social_media_manager'):createDepartments[m];
 await allowed(req,m,'create',departments);
 const title=requiredText(body.title,'Title',200);
 const scope=m==='marketing_item'?marketingScope(socialPublication?.category,body.details?.estateId,body.details?.unitId):null;
 if(scope?.error)fail(422,scope.error);
 const details=await validateFields(req,m,body.details,session,false,scope?.requiresEstate===false);
 let status='open',amount=0;
 details.ownerId=req.user.id;
 if(m==='lead'){
  if(!details.email&&!details.phone)fail(422,'At least one contact method is required');
  const doc=new Lead({name:title,email:details.email,phone:details.phone,normalised_email:details.email,normalised_phone:details.phone,source:details.source,owner:req.user.id,referralAgent:role(req)==='agent'?req.user.id:undefined,value:details.value,consent_basis:details.consentBasis,consent_date:details.consentDate,consent_text:details.consentEvidence,custom_fields:{interest:details.interest,...leadFollowupChanges({},body.details)}});doc.$locals.skipAutomation=true;await doc.save({session});
  await audit(req,'create','lead',doc.id,{after:{source:doc.source,consentBasis:doc.consent_basis}},session);return doc;
 }
 if(m==='estate'){details.code=details.code.toUpperCase();if(details.netArea>details.grossArea)fail(422,'Net area cannot exceed gross area');status=details.lifecycle;}
 if(m==='block'){
  if(!Number.isSafeInteger(details.unitCount)||details.unitCount<1)fail(422,'Registered unit count must be positive');
  // The estate write serializes concurrent creates inside the existing transaction.
  await touchEstate(details.estateId,session);
  // Include archived blocks so their codes are never reassigned.
  const existing=await EnterpriseRecord.find({kind:'block','details.estateId':details.estateId}).select('details.blockCode').session(session).lean();
  details.blockCode=nextBlockCode(existing.map(record=>record.details?.blockCode));
  if(!details.blockCode)fail(409,'Block code sequence is exhausted');
 }
 if(m==='property_unit'){
  const estate=await touchEstate(details.estateId,session);
  details.estateName=estate.title;if(details.areaSqm<=0||details.priceMinor<=0)fail(422,'Size and price must be positive');
  if(details.blockId){const block=await internal('block',details.blockId,session);if(block.details.estateId!==details.estateId)fail(422,'Block does not belong to estate');
   if(!Number.isSafeInteger(block.details.unitCount)||block.details.unitCount<1)fail(409,'Verify the registered block unit count first');
   const recorded=await EnterpriseRecord.countDocuments({kind:'property_unit',deletedAt:null,'details.blockId':block.id}).session(session);
   if(recorded>=block.details.unitCount)fail(409,'Registered block unit count would be exceeded');}
  details.availability=status='available';amount=details.priceMinor;
 }
 if(m==='due_diligence'){hardRole(req,'legal');await touchEstate(details.estateId,session);if(new Date(details.verifiedAt)>new Date())fail(422,'Verification date cannot be in the future');const previous=await EnterpriseRecord.findOne({kind:'due_diligence','details.estateId':details.estateId,'details.checkType':details.checkType}).sort({createdAt:-1,_id:-1}).session(session);if(previous&&new Date(details.verifiedAt)<new Date(previous.details.verifiedAt))fail(422,'New check cannot predate the latest verification');details.evidence=await requireEvidence(details.evidence,'estate',details.estateId,['due_diligence','title','survey_plan'],session);details.verifyingOfficer=req.user.id;status=details.result;}
 if(m==='title_document'){hardRole(req,'legal');status='pending';}
 if(m==='client'){
  if(!details.email&&!details.phone)fail(422,'At least one contact method is required');
  if(details.leadId){const lead=await internal('lead',details.leadId,session);if((lead.email&&details.email!==lead.email)||(lead.phone&&details.phone!==lead.phone))fail(422,'Client contact must match linked lead');if(await EnterpriseRecord.exists({kind:'client','details.leadId':details.leadId}).session(session))fail(409,'Lead already linked to a client');}
  details.kycStatus='pending';status='active';
 }
 if(m==='company'){details.rcNumber=details.rcNumber.toUpperCase();if(await EnterpriseRecord.exists({kind:'company','details.rcNumber':details.rcNumber}).session(session))fail(409,'Company already exists');}
 if(m==='document_template'){hardRole(req,'legal');details.body=validateTemplate(details.body);if(details.version.length>80)fail(422,'Template version is too long');status='draft';}
 if(m==='referral'){
  if(details.commissionRateBps!==undefined&&(!Number.isInteger(details.commissionRateBps)||details.commissionRateBps<1||details.commissionRateBps>10000))fail(422,'Commission rate must be 1–10000 basis points');
  const agent=await User.findOne({email:details.agentEmail,role:'agent',active:true}).session(session).lean();
  if(agent)details.agentId=String(agent._id);
 }
 if(m==='referral_commission'){
  hardRole(req,'sales_head');
  const referral=await internal('referral',details.referralId,session);
  const agent=await User.findOne({email:referral.details.agentEmail,role:'agent'}).session(session).lean();
  if(!agent||referral.details.agentId&&referral.details.agentId!==String(agent._id))fail(409,'Referral partner must match a named agent account');
  const receipt=await EnterpriseRecord.findOne({kind:'purchase_receipt',deletedAt:null,status:'confirmed','details.reference':details.receiptReference}).session(session);
  if(!receipt?.details?.subscriptionId)fail(422,'A confirmed purchase receipt reference is required');
  const sub=await internal('subscription',receipt.details.subscriptionId,session),lead=await internal('lead',sub.details.leadId,session);
  if(String(lead.referralAgent)!==String(agent._id))fail(409,'The receipt is not linked to this referral agent');
  if(await EnterpriseRecord.exists({kind:'referral_commission','details.receiptId':receipt.id}).session(session))fail(409,'This receipt already has a commission record');
  await EnterpriseRecord.updateOne({_id:receipt._id},{$inc:{'details.commissionRevision':1}},{session});
  amount=earnedCommission(receipt.amountMinor,referral.details.commissionRateBps);
  Object.assign(details,{receiptId:receipt.id,agentId:String(agent._id),rateBps:referral.details.commissionRateBps,confirmedReceiptMinor:receipt.amountMinor});status='earned';
 }
 if(m==='export_request'){
  if(!Object.hasOwn(FIELDS,details.requestedModule)||details.requestedModule==='export_request')fail(422,'Select a record module');
  const permission=await allowed(req,details.requestedModule);
  if(!exportRequestAllowed(await permittedRole(req,'export_request','create'),permission))fail(403,'Only internal staff without export rights may request an export of their accessible module');
  details.requesterId=req.user.id;status='requested';
 }
 if(m==='opportunity'){const unit=await internal('property_unit',details.unitId,session);if(unit.details.estateId!==details.estateId)fail(422,'Unit and estate do not match');status='enquiry';amount=details.valueMinor;}
 if(m==='inspection'){if(details.unitId){const unit=await internal('property_unit',details.unitId,session);if(unit.details.estateId!==details.estateId)fail(422,'Unit and estate do not match');}status='booked';}
 if(m==='subscription'){
  hardRole(req,...SUBSCRIPTION_WORKFLOW_ROLES);
  const unit=await internal('property_unit',details.unitId,session),lead=await internal('lead',details.leadId,session),client=await internal('client',details.clientId,session);
  if(!lead.consent_basis||!lead.consent_date||!lead.source||!client.details.consentBasis||!clientLinkedToLead(client,lead))fail(422,'A consented lead and its linked client are required');
  state(unit,['available']);if(await (await import('../models/Sale.js')).default.exists({unit:unit._id,status:'active'}).session(session))fail(409,'Unit has an existing legacy sale; reconcile before subscription');await requireClear(unit,session);amount=unit.amountMinor;
  details.estateId=unit.details.estateId;details.step=1;details.reference='SUB-'+randomUUID();status='enquiry';
 }
 if(m==='payment_plan'){
  const sub=await internal('subscription',details.subscriptionId,session);
  state(sub,['reserved','claimed','subscribed','allocated','sold_documented']);
  await EnterpriseRecord.updateOne({_id:sub._id},{$inc:{'details.planRevision':1}},{session});
  if(await EnterpriseRecord.exists({kind:'payment_plan','details.subscriptionId':sub.id,deletedAt:null}).session(session))fail(409,'Payment plan already exists');
  if(!Number.isInteger(details.installments)||details.installments<1||details.installments>60||details.depositMinor>sub.amountMinor)fail(422,'Invalid installment schedule');
  amount=sub.amountMinor;details.clientId=sub.details.clientId;details.ownerId=sub.details.ownerId;
  const balance=amount-details.depositMinor;const per=Math.floor(balance/details.installments);
  details.schedule=[...(details.depositMinor?[{kind:'deposit',amountMinor:details.depositMinor,dueAt:sub.createdAt.toISOString()}]:[]),...Array.from({length:details.installments},(_,i)=>({kind:'installment',amountMinor:i===details.installments-1?balance-per*i:per,dueAt:new Date(+new Date(details.firstDueAt)+i*30*DAY).toISOString()}))];
  status='active';
 }
 if(m==='purchase_receipt'){
  hardRole(req,'telesales','telesales_supervisor','sales_head','facility');
  if(Boolean(details.subscriptionId)===Boolean(details.tenancyId)||details.amountMinor<=0)fail(422,'Select exactly one transaction and a positive amount');
  if(new Date(details.receivedAt)>new Date())fail(422,'Received date cannot be in the future');
  if(await EnterpriseRecord.exists({kind:'purchase_receipt','details.bankAccountId':details.bankAccountId,'details.bankReference':details.bankReference}).session(session))fail(409,'Bank transaction reference already exists');
  const parent=await internal(details.subscriptionId?'subscription':'tenancy',details.subscriptionId||details.tenancyId,session);
  await EnterpriseRecord.updateOne({_id:parent._id},{$inc:{'details.receiptRevision':1}},{session});
  state(parent,details.subscriptionId?['reserved','claimed','subscribed','allocated','sold_documented']:['offer','active','renewal_due','arrears']);
  if(details.subscriptionId&&['reserved','claimed'].includes(parent.status)&&new Date(parent.details.expiresAt)<=new Date())fail(409,'Reservation expired');
  details.clientId=parent.details.clientId;details.unitId=parent.details.unitId;details.estateId=(await internal('property_unit',parent.details.unitId,session)).details.estateId;details.ownerId=parent.details.ownerId;details.reference='RCT-'+randomUUID();details.bankLabel=bankAccounts().find(a=>a.id===details.bankAccountId).label;
  amount=details.amountMinor;status='claimed';
  if(details.subscriptionId&&parent.status==='reserved'){parent.status='claimed';parent.details.step=5;parent.markModified('details');await parent.save({session});}
 }
 if(m==='allocation'){
  hardRole(req,...ALLOCATION_CREATE_ROLES);await allowed(req,'allocation','approve');
  const sub=await internal('subscription',details.subscriptionId,session);state(sub,['subscribed']);different(req,sub);
  const client=await internal('client',sub.details.clientId,session);if(client.details.kycStatus!=='complete')fail(409,'KYC must be complete before allocation');
  const unit=await internal('property_unit',sub.details.unitId,session);await requireClear(unit,session);state(unit,['subscribed']);
  if(!await EnterpriseRecord.exists({kind:'purchase_receipt',status:'confirmed','details.subscriptionId':sub.id}).session(session))fail(409,'Finance-confirmed receipt required');
  details.contractSignatureId=await completedAgreement(sub,'subscription','purchase_contract',session);await setUnit(unit,'allocated',session,{'details.holderId':client.id});
  sub.status='allocated';sub.details.step=7;sub.markModified('details');await sub.save({session});
  Object.assign(details,{clientId:client.id,unitId:unit.id,estateId:unit.details.estateId,ownerId:sub.details.ownerId,issuedBy:req.user.id,allocatedAt:new Date()});status='issued';
 }
 if(m==='client_document'){hardRole(req,'legal');const sub=await internal('subscription',details.subscriptionId,session);state(sub,['allocated','sold_documented']);Object.assign(details,{clientId:sub.details.clientId,unitId:sub.details.unitId,ownerId:sub.details.ownerId});status='draft';}
 if(m==='resale'){const unit=await internal('property_unit',details.unitId,session);if(unit.status!=='sold_documented'||unit.details.holderId!==details.clientId)fail(422,'Only the recorded owner of a documented unit may initiate resale');await requireClear(unit,session);if(details.askingPriceMinor<=0)fail(422,'Asking price must be positive');if(await EnterpriseRecord.exists({kind:'resale',deletedAt:null,'details.unitId':unit.id,status:{$nin:['cancelled','transferred']}}).session(session))fail(409,'A resale or buy-back is already in progress for this unit');status='submitted';amount=details.askingPriceMinor;details.estateId=unit.details.estateId;details.reference='RES-'+randomUUID();}
 if(m==='tenancy'){
  hardRole(req,'facility');const unit=await internal('property_unit',details.unitId,session);await requireClear(unit,session);await noMaintenance(unit,session);state(unit,['available']);
  if(new Date(details.leaseEnd)<=new Date(details.leaseStart)||details.annualRentMinor<=0)fail(422,'Invalid lease dates or rent');
  status='viewing_booked';amount=details.annualRentMinor;details.rentSchedule=[{dueAt:details.leaseStart,amountMinor:details.annualRentMinor}];
 }
 if(m==='maintenance'){const unit=await internal('property_unit',details.unitId,session);await touchEstate(unit.details.estateId,session);status='open';amount=details.costMinor;}
 if(m==='ticket'){
  if(details.deskTicketId){
   hardRole(req,'admin','cx');
   if(details.channel!=='chatbot'||!validTicketId(details.deskTicketId))fail(422,'Use chatbot channel and the exact Desk ticket ID');
   await getDeskTicket(details.deskTicketId);
   if(await EnterpriseRecord.exists({kind:'ticket','details.deskTicketId':details.deskTicketId}).session(session))fail(409,'Desk ticket already linked to a complaint');
   details.deskTicketVerifiedAt=new Date();details.deskLinkedBy=req.user.id;
  }
  status='open';details.slaDueAt=new Date(Date.now()+DAY).toISOString();
 }
 if(m==='marketing_item'){if(socialPublication)details.socialPublication={...socialPublication,category:scope.id};await checkMarketingProperty(details,session);status='submitted';}
 const created=await createRecord(req,m,title,details,status,session,amount);
 if(m==='allocation')await queueClient('allocation:'+created.id,details.clientId,'allocation',m,created.id,'Your allocation letter','Your approved allocation letter is attached. You can also download it in the client portal.',session);
 if(m==='inspection')await queueInspection(created,session);
 if(['payment_plan','purchase_receipt','tenancy','ticket'].includes(m))await queueTransaction(m,created,status,session);
 return created;
}
async function convertQualifiedLead(req,lead,input,session,now){
 conversionState(lead);
 const options=conversionInput(input);
 // Check module grants as well as lead edit scope. The target owner is the
 // existing assigned sales executive, not necessarily the converting manager.
 await scoped(req,'client',session,'create',LEAD_CONVERSION_ROLES);
 if(options.opportunity)await scoped(req,'opportunity',session,'create',LEAD_CONVERSION_ROLES);
 const cap=conversionPermissions(req,lead);
 if(!cap.convert||options.opportunity&&!cap.conversionOpportunity)fail(403,'Conversion or opportunity creation is outside your role or assignment scope');
 const email=normaliseEmail(lead.email),phone=normalisePhone(lead.phone);
 if(!email&&!phone)fail(422,'The lead needs a valid email or phone number before conversion');
 let evidence=typeof lead.consent_text==='string'?lead.consent_text.trim():'';
 if(lead.consent_evidence_file){
  const fileId=await requireEvidence(String(lead.consent_evidence_file),'lead',lead.id,['consent_evidence'],session);
  if(!evidence)evidence='Lawful basis evidence retained on source lead '+lead.id+' (file '+fileId+').';
 }
 if(!validConsent(lead.consent_basis,lead.consent_date,evidence,now))fail(422,'Record the lead lawful basis, date and evidence in Edit Lead before converting');
 const ownerId=String(lead.owner||req.user.id);
 // Include archived records in duplicate detection; uniqueness of contact
 // identifiers also includes archived clients. Never merge conflicting clients.
 const matches=await EnterpriseRecord.find({kind:'client',$or:[{'details.leadId':lead.id},...(email?[{'details.email':email}]:[]),...(phone?[{'details.phone':phone}]:[])]}).limit(3).session(session);
 let client=matchedClient(matches,{email,phone});
 if(client){
  client=await load(req,'client',client.id,session,'read',LEAD_CONVERSION_ROLES);
  const d=client.details;
  if(!validConsent(d.consentBasis,d.consentDate,d.consentEvidence,now))fail(422,'Record the existing client lawful basis and evidence before conversion');
  if(!d.leadId){
   client=await load(req,'client',client.id,session,'edit',LEAD_CONVERSION_ROLES);
   client.details.leadId=lead.id;client.linkedLead=lead._id;client.markModified('details');client.updatedBy=req.user.id;
   await client.save({session});
   await audit(req,'client_linked','client',client.id,{after:{leadId:lead.id}},session);
  }
 }else{
  const address=requiredText(options.address,'Client address');
  const details=await validateFields(req,'client',{...(email?{email}:{}),...(phone?{phone}:{}),address,diaspora:options.diaspora,consentBasis:lead.consent_basis,consentDate:new Date(lead.consent_date).toISOString(),consentEvidence:evidence,leadId:lead.id},session);
  client=await createRecord(req,'client',lead.name,{...details,ownerId,kycStatus:'pending'},'active',session);
 }
 let opportunity=null;
 if(options.opportunity){
  const details=await validateFields(req,'opportunity',{...options.opportunity,clientId:client.id},session);
  const unit=await load(req,'property_unit',details.unitId,session);
  if(unit.details.estateId!==details.estateId)fail(422,'Unit and estate do not match');
  if(await EnterpriseRecord.exists({kind:'oik_opportunity',deletedAt:null,'details.clientId':client.id,'details.unitId':details.unitId,status:{$nin:['lost','won']}}).session(session))fail(409,'An open opportunity already exists for this client and unit. Convert without creating another opportunity.');
  opportunity=await createRecord(req,'opportunity',(lead.name+' — '+unit.title).slice(0,200),{...details,ownerId},'enquiry',session,details.valueMinor);
  opportunity.linkedLead=lead._id;await opportunity.save({session});
 }
 const staff=await User.find({_id:{$in:[ownerId,req.user.id]}}).select('name').session(session).lean();
 const nameFor=id=>staff.find(u=>String(u._id)===String(id))?.name;
 // Compare-and-set the lead in the same transaction as the linked records;
 // a concurrent reassignment/status change or conversion cannot partially commit.
 const conversion={clientId:client.id,opportunityId:opportunity?.id||null,convertedBy:String(req.user.id),convertedByName:nameFor(req.user.id),ownerId,ownerName:nameFor(ownerId)};
 const changed=await Lead.updateOne({_id:lead._id,status:'qualified',deletedAt:null,converted_at:null},{$set:{status:'converted',converted_at:now,conversion,...(!lead.owner?{owner:ownerId,assigned_at:now,assignment_method:'conversion'}:{})}},{session});
 if(!changed.modifiedCount)fail(409,'Lead changed; refresh and retry');
 await LeadActivity.create([{lead:lead._id,actor:req.user.id,type:'converted',details:conversion}],{session});
 await audit(req,'convert','lead',lead.id,{before:{status:lead.status},after:{status:'converted',...conversion,convertedAt:now}},session);
 return await Lead.findById(lead._id).session(session);
}
export async function transition(req,m,id,action,input,session){
 const approve=['verify_kyc','confirm','verify','issue','approve','reject','resale_settle','resale_transfer','commission_approve','commission_paid','export_review','export_deny','export_fulfill','template_approve'].includes(action);
 const permissionAction=approve?'approve':'edit';
 const doc=await load(req,m,id,session,permissionAction,actionDepartments(m,action));
 const before={status:doc.status,details:doc.details?structuredClone(doc.details):undefined};
 const proof=()=>requiredText(input,'Evidence / reference');
 const now=new Date();
 if(m==='lead'){
  if(action==='convert')return convertQualifiedLead(req,doc,input,session,now);
  if(action==='contact'&&doc.status==='new')doc.status='contacted';
  else if(action==='qualify'&&['contacted','nurturing'].includes(doc.status))doc.status='qualified';else fail(409,'Invalid lead transition');
  doc.first_contacted_at ||= now;doc.first_response_at ||= now;doc.$locals.skipAutomation=true;await doc.save({session});await audit(req,action,m,id,{before:{status:before.status},after:{status:doc.status}},session);return doc;
 }
 const x=doc.details;
 if(m==='inspection'){
  hardRole(req,...INSPECTION_OUTCOME_ROLES);state(doc,['booked']);
  if(action==='attend'){doc.status='attended';x.attendedAt=now;x.officerId=req.user.id;}
  else if(action==='no_show'){doc.status='no_show';await Lead.updateOne({_id:x.leadId,status:{$in:['new','contacted','qualified','nurturing']},deletedAt:null},{$set:{status:'nurturing','custom_fields.nextAction':'Rebook inspection'}},{session});}
  else fail(422,'Invalid inspection action');
 }else if(m==='client'&&action==='verify_kyc'){hardRole(req,'legal');different(req,doc);x.kycStatus='complete';x.kycEvidence=await requireEvidence(proof(),'client',id,['kyc'],session);x.kycVerifiedBy=req.user.id;x.kycVerifiedAt=now;
 }else if(m==='opportunity'){
  if(action==='move_stage'){
   const move=pipelineStageMove(doc.status,input);
   // Manual Kanban movement is commercial reporting only. It never confirms
   // a payment, reserves a unit, issues a deed or changes a subscription.
   doc.status=move.to;x.lastManualStageChange={...move,changedBy:String(req.user.id),changedAt:now};
   if(move.to==='lost')x.closeReason=move.reason;else if(move.from==='lost')delete x.closeReason;
  }else if(action==='qualify'){state(doc,['enquiry']);doc.status='qualified';}else if(action==='offer'){state(doc,['qualified']);const unit=await internal('property_unit',x.unitId,session);await requireClear(unit,session);doc.status='offer';}else if(action==='lost'){state(doc,['enquiry','qualified','offer']);doc.status='lost';x.closeReason=proof();}else fail(422,'Invalid pipeline action');
 }else if(m==='subscription'){
  hardRole(req,...SUBSCRIPTION_WORKFLOW_ROLES);
  const unit=await internal('property_unit',x.unitId,session);
  if(action==='inspection'){state(doc,['enquiry']);if(!await EnterpriseRecord.exists({kind:'inspection',status:'attended','details.leadId':x.leadId,'details.estateId':x.estateId}).session(session))fail(409,'Attendance at an inspection must be recorded');doc.status='inspected';x.step=2;}
  else if(action==='disclosure'){state(doc,['inspected']);await requireClear(unit,session);x.disclosureEvidence=proof();x.disclosureAt=now;doc.status='disclosed';x.step=3;}
  else if(action==='reserve'){state(doc,['disclosed']);await requireClear(unit,session);state(unit,['available']);x.subscriptionSignatureId=await completedAgreement(doc,'subscription','subscription_form',session);const expiresAt=expiresOn(now);await setUnit(unit,'reserved',session,{'details.reservation':{subscriptionId:doc.id,expiresAt,agentId:req.user.id,leadId:x.leadId}});doc.status='reserved';x.expiresAt=expiresAt;x.step=4;await EnterpriseRecord.updateMany({kind:'oik_opportunity',deletedAt:null,'details.clientId':x.clientId,'details.unitId':x.unitId,status:{$in:['enquiry','qualified']}},{$set:{status:'offer'}},{session});}
  else if(action==='cancel'){state(doc,['enquiry','inspected','disclosed','reserved']);if(doc.status==='reserved'&&same(unit.details.reservation?.subscriptionId,doc.id)){await setUnit(unit,'available',session,{'details.reservation':null});}doc.status='cancelled';x.cancelReason=proof();}
  else fail(422,'Invalid subscription action');
 }else if(m==='purchase_receipt'&&action==='confirm'){
  hardRole(req,'finance');different(req,doc);state(doc,['claimed']);if(!bankAccounts().some(a=>a.id===x.bankAccountId))fail(409,'Company account no longer configured');
  const parent=await internal(x.subscriptionId?'subscription':'tenancy',x.subscriptionId||x.tenancyId,session);
  state(parent,x.subscriptionId?['claimed','subscribed','allocated','sold_documented']:['offer','active','renewal_due','arrears']);
  if(x.subscriptionId){
   const unit=await internal('property_unit',x.unitId,session);await requireClear(unit,session);
   if(parent.paidMinor+doc.amountMinor>parent.amountMinor)fail(409,'Receipt exceeds subscription balance');
   if(parent.status==='claimed'){
    state(unit,['reserved']);if(!same(unit.details.reservation?.subscriptionId,parent.id))fail(409,'Reservation is not held by this subscription');
    await setUnit(unit,'subscribed',session,{'details.holderId':parent.details.clientId});parent.status='subscribed';parent.details.step=6;
   }
  }
  if(x.tenancyId&&parent.paidMinor+doc.amountMinor>parent.amountMinor+parent.details.depositMinor)fail(409,'Receipt exceeds lease rent and deposit');parent.paidMinor+=doc.amountMinor;parent.markModified('details');await parent.save({session});
  if(x.tenancyId&&parent.status==='arrears'&&parent.paidMinor>=parent.amountMinor+(parent.details.depositMinor||0)){parent.status='active';parent.details.arrearsBand=0;parent.markModified('details');await parent.save({session});}
  if(x.subscriptionId)await EnterpriseRecord.updateMany({kind:'payment_plan','details.subscriptionId':parent.id},{$set:{paidMinor:parent.paidMinor,status:parent.paidMinor>=parent.amountMinor?'paid':'active'}},{session});
  doc.status='confirmed';x.bankEvidence=await requireEvidence(proof(),'purchase_receipt',id,['bank_confirmation'],session);x.confirmedBy=req.user.id;x.confirmedAt=now;
 }else if(m==='purchase_receipt'&&action==='reject'){
  hardRole(req,'finance');different(req,doc);state(doc,['claimed']);
  const parent=await internal(x.subscriptionId?'subscription':'tenancy',x.subscriptionId||x.tenancyId,session);
  // Serialize rejection with other receipts and the reservation expiry worker.
  await EnterpriseRecord.updateOne({_id:parent._id},{$inc:{'details.receiptRevision':1}},{session});
  doc.status='rejected';x.rejectionReason=proof();x.rejectedBy=req.user.id;x.rejectedAt=now;
  if(x.subscriptionId&&parent.status==='claimed'){
   const other=await EnterpriseRecord.exists({kind:'purchase_receipt',_id:{$ne:doc._id},'details.subscriptionId':parent.id,status:'claimed'}).session(session);
   if(!other){
    const unit=await internal('property_unit',parent.details.unitId,session);
    if(new Date(parent.details.expiresAt)<=now&&same(unit.details.reservation?.subscriptionId,parent.id)){
     await touchEstate(unit.details.estateId,session);await setUnit(unit,'available',session,{'details.reservation':null});parent.status='expired';parent.details.expiredAt=now;
    }else{parent.status='reserved';parent.details.step=4;}
    parent.markModified('details');await parent.save({session});
    if(parent.status==='expired')await queueTransaction('subscription',parent,'expired',session);
   }
  }
 }else if(m==='title_document'&&action==='verify'){hardRole(req,'legal');different(req,doc);state(doc,['pending']);doc.status='verified';x.verifiedAt=now;x.verifiedBy=req.user.id;x.verificationEvidence=await requireEvidence(proof(),'title_document',id,['title','survey_plan'],session);
 }else if(m==='client_document'&&action==='issue'){
  hardRole(req,'legal');different(req,doc);state(doc,['draft']);const sub=await internal('subscription',x.subscriptionId,session);const unit=await internal('property_unit',sub.details.unitId,session);
  x.file=await requireEvidence(proof(),'client_document',id,['issued_document'],session);await requireClear(unit,session);if(x.documentType==='deed'){state(sub,['allocated']);state(unit,['allocated']);await setUnit(unit,'sold_documented',session,{'details.documentLocked':true});sub.status='sold_documented';sub.details.step=8;sub.markModified('details');await sub.save({session});await EnterpriseRecord.updateMany({kind:'oik_opportunity',deletedAt:null,'details.clientId':sub.details.clientId,'details.unitId':sub.details.unitId,status:{$in:['enquiry','qualified','offer']}},{$set:{status:'won'}},{session});}
  doc.status='issued';x.issuedBy=req.user.id;x.issuedAt=now;x.locked=true;
 }else if(m==='resale'){
  const unit=await internal('property_unit',x.unitId,session);
  // A cancellation is allowed even if title has since been locked; it never changes ownership.
  if(action==='resale_cancel'){hardRole(req,'sales_head');state(doc,['submitted','approved','listed','offered']);await touchEstate(unit.details.estateId,session);doc.status='cancelled';x.cancelReason=proof();x.cancelledAt=now;}
  else{
   await requireClear(unit,session);if(unit.status!=='sold_documented'||unit.details.holderId!==x.clientId)fail(409,'Title history no longer matches');
   if(await EnterpriseRecord.exists({kind:'resale',_id:{$ne:doc._id},deletedAt:null,'details.unitId':unit.id,status:{$nin:['cancelled','transferred']}}).session(session))fail(409,'Another active resale exists; reconcile before continuing');
   if(action==='approve'){
    hardRole(req,'legal');different(req,doc);state(doc,['submitted','approved','listed']);
    const original=await EnterpriseRecord.findOne({kind:'subscription',deletedAt:null,'details.unitId':unit.id,'details.clientId':x.clientId,status:'sold_documented'}).sort({createdAt:-1}).session(session);
    if(original&&original.paidMinor<original.amountMinor)fail(409,'Original purchase balance must be fully reconciled before resale');
    x.reviewEvidence=await requireEvidence(proof(),'resale',id,['resale_title'],session);x.titleVerifiedBy=req.user.id;x.titleVerifiedAt=now;doc.status='approved';
   }else if(action==='list'){hardRole(req,'sales_head');state(doc,['approved']);doc.status='listed';}
   else if(action==='resale_offer'){
    hardRole(req,'sales_head');state(doc,['approved','listed']);
    if(!x.titleVerifiedBy||!x.reviewEvidence)fail(409,'Legal must verify the title with uploaded evidence first');
    const buyer=x.mode==='resale'&&input?.buyerId?await load(req,'client',input.buyerId,session):null;
    Object.assign(x,validateResaleOffer(x.mode,x.clientId,input,buyer));x.offeredBy=req.user.id;x.offeredAt=now;doc.status='offered';
   }else if(action==='resale_settle'){
    hardRole(req,'finance');different(req,doc);state(doc,['offered']);
    if(same(x.offeredBy,req.user.id))fail(403,'Offer maker cannot confirm settlement');
    if(!Number.isSafeInteger(x.agreedMinor)||x.agreedMinor<=0)fail(409,'Agreed consideration is missing');
    x.settlementEvidence=await requireEvidence(proof(),'resale',id,['resale_settlement'],session);
    x.settlementConfirmedBy=req.user.id;x.settlementConfirmedAt=now;doc.paidMinor=x.agreedMinor;doc.status='settled';
   }else if(action==='resale_transfer'){
    hardRole(req,'legal');different(req,doc);state(doc,['settled']);
    if(!verifiedResaleSettlement(x,doc.paidMinor,req.user.id))fail(409,'Independent Finance settlement verification required');
    const transfer=await requireEvidence(proof(),'resale',id,['resale_transfer'],session);
    if(x.mode==='resale'){
     const buyer=await internal('client',x.buyerId,session);if(buyer.details.kycStatus!=='complete'||buyer.id===x.clientId)fail(409,'Verified new owner required');
     await setUnit(unit,'sold_documented',session,{'details.holderId':buyer.id,'details.documentLocked':true,'details.lastResaleId':doc.id});
    }else if(x.mode==='buy_back'){
     await noMaintenance(unit,session);
     await setUnit(unit,'available',session,{'details.holderId':null,'details.documentLocked':false,'details.reservation':null,'details.lastResaleId':doc.id});
    }else fail(422,'Unknown resale type');
    x.transferEvidence=transfer;x.transferredBy=req.user.id;x.transferredAt=now;doc.status='transferred';
   }else fail(422,'Invalid resale action');
  }
 }else if(m==='tenancy'){
  hardRole(req,'facility');const unit=await internal('property_unit',x.unitId,session);
  if(action==='viewed'){state(doc,['viewing_booked']);doc.status='viewed';}
  else if(action==='offer'){state(doc,['viewed']);const client=await internal('client',x.clientId,session);if(client.details.kycStatus!=='complete')fail(409,'Tenant KYC is incomplete');x.referenceChecks=proof();doc.status='offer';}
  else if(action==='activate'){state(doc,['offer']);await requireClear(unit,session);await noMaintenance(unit,session);state(unit,['available']);if(doc.paidMinor<x.depositMinor)fail(409,'Deposit not confirmed by Finance');x.signedLease=await completedAgreement(doc,'tenancy','tenancy_agreement',session);await setUnit(unit,'let',session,{'details.holderId':x.clientId,'details.tenancyId':doc.id});x.renewalDates=renewalDates(x.leaseEnd);x.rentDueAt=x.leaseStart;doc.status='active';}
  else if(action==='renew'){state(doc,['active','renewal_due','arrears']);const date=new Date(input);if(!Number.isFinite(+date)||date<=new Date(x.leaseEnd))fail(422,'New lease end must be after current end');x.signedLease=await completedAgreement(doc,'tenancy','tenancy_agreement',session,date.toISOString());const previousEnd=x.leaseEnd;x.leaseEnd=date.toISOString();x.renewalDates=renewalDates(date);x.rentSchedule=[...(x.rentSchedule||[]),{dueAt:previousEnd,amountMinor:x.annualRentMinor}];doc.amountMinor+=x.annualRentMinor;doc.status='active';}
  else if(action==='vacate'){state(doc,['active','renewal_due','arrears']);if(!same(unit.details.tenancyId,doc.id))fail(409,'Unit is not held by this lease');x.depositReconciliationAndConditionReport=proof();await setUnit(unit,'maintenance',session,{'details.holderId':null,'details.tenancyId':null});await createRecord(req,'maintenance','Vacating inspection: '+unit.title,{unitId:unit.id,issue:'Complete post-tenancy condition and maintenance',priority:'high',ownerId:req.user.id,assignee:req.user.id},'open',session);doc.status='vacated';}
  else fail(422,'Invalid lease action');
 }else if(m==='maintenance'&&action==='close'){hardRole(req,'facility');state(doc,['open']);x.closureEvidence=proof();doc.status='closed';const unit=await internal('property_unit',x.unitId,session);await touchEstate(unit.details.estateId,session);if(unit.status==='maintenance'&&!await EnterpriseRecord.exists({kind:'maintenance',_id:{$ne:doc._id},'details.unitId':unit.id,status:{$ne:'closed'},'details.priority':{$in:['high','critical']}}).session(session))await setUnit(unit,'available',session);
 }else if(m==='document_template'&&action==='template_approve'){hardRole(req,'legal');different(req,doc);state(doc,['draft']);validateTemplate(x.body);x.reviewEvidence=proof();x.approvedBy=req.user.id;x.approvedAt=now;doc.status='approved';
 }else if(m==='referral_commission'){
  hardRole(req,'finance');different(req,doc);
  if(action==='commission_approve'){state(doc,['earned']);x.approvalEvidence=proof();x.approvedBy=req.user.id;x.approvedAt=now;doc.status='approved';}
  else if(action==='commission_paid'){state(doc,['approved']);if(same(x.approvedBy,req.user.id))fail(403,'A different Finance officer must record payout');x.payoutEvidence=await requireEvidence(proof(),m,id,['commission_payout'],session);x.paidBy=req.user.id;x.paidAt=now;doc.paidMinor=doc.amountMinor;doc.status='paid';}
  else fail(422,'Invalid commission action');
 }else if(m==='export_request'){
  hardRole(req,'admin');different(req,doc);
  if(action==='export_review'||action==='export_deny'){state(doc,['requested']);x.reviewNote=proof();x.reviewerId=req.user.id;x.reviewedAt=now;doc.status=action==='export_review'?'approved':'denied';}
  else if(action==='export_fulfill'){state(doc,['approved']);await allowed(req,x.requestedModule,'export');x.deliveryReference=proof();x.fulfilledBy=req.user.id;x.fulfilledAt=now;doc.status='fulfilled';}
  else fail(422,'Invalid export request action');
 }else if(m==='ticket'){
  if(action==='respond'){state(doc,['open']);x.firstResponse=proof();x.firstResponseAt=now;doc.status='responded';}
  else if(action==='resolve'){state(doc,['responded']);x.resolution=proof();doc.status='resolved';}
  else if(action==='rate'){state(doc,['resolved']);const v=Number(input);if(!Number.isInteger(v)||v<1||v>5)fail(422,'Rating must be 1–5');x.satisfaction=v;}else fail(422,'Invalid ticket action');
 }else if(m==='marketing_item'){
  if(action==='approve'||action==='reject'){
   let authority=isSuperAdmin(req)&&!x.socialPublication?'super_admin':null;
   if(!authority)for(const candidate of ['admin','social_media_manager','compliance']){
    const current=marketingReviewAuthority(candidate,x.socialPublication);if(!current||!(await grants(req,m,'approve',[candidate])).some(g=>g.role===candidate))continue;
    try{await load(req,m,id,session,'approve',[candidate]);authority=current;break;}catch(e){if(e.status!==404&&e.status!==403)throw e;}
   }
   if(!authority)fail(403,'This workflow step belongs to a different department');
   if(!permitsOwnMarketingReview(authority))different(req,doc);
   state(doc,['submitted']);
   if(x.socialPublication)x.reviewAuthority=authority;
   if(action==='approve'){
    if(x.channel==='whatsapp'&&x.socialPublication&&!x.socialPublication.whatsapp?.templateFingerprint)fail(409,'Legacy WhatsApp post: select a verified Meta template and submit for approval again');
    const scope=await checkMarketingProperty(x,session);
    const evidence=marketingReviewEvidence(scope,input);
    if(!evidence)fail(422,scope.requiresEstate?'Compliance approval evidence is required':'Confirm that the content does not advertise or make claims about any specific property or estate');
    x.reviewNote=requiredText(evidence,'Evidence / reference');x.approvalReference='MKT-'+randomUUID();
    if(!scope.requiresEstate)x.nonPropertyConfirmed=true;
   }else x.reviewNote=proof();
   x.reviewerId=req.user.id;doc.status=action==='approve'?'approved':'rejected';
  }
  else if(action==='publish'){if(x.socialPublication)fail(409,'Use Social Media Publishing to submit this approved post');hardRole(req,'sales_head','telesales','telesales_supervisor','field_sales');state(doc,['approved']);if(!x.approvalReference||!x.reviewerId)fail(409,'Compliance approval required');await checkMarketingProperty(x,session);doc.status='published';x.publicationDate=now;}
  else fail(422,'Invalid marketing action');
 }else if(m==='privacy_request'&&action==='resolve'){state(doc,['open']);x.resolution=proof();doc.status='resolved';}
 else fail(422,'Invalid workflow action');
 doc.updatedBy=req.user.id;doc.markModified('details');await doc.save({session});
 if(m==='purchase_receipt'&&action==='confirm')await queueClient('receipt:'+id,x.clientId,'receipt',m,id,'Your payment receipt','Your Finance-confirmed payment receipt is attached. You can also download it in the client portal.',session);
 if(m==='subscription'&&['reserve','cancel'].includes(action))await queueTransaction(m,doc,doc.status,session);
 if(m==='purchase_receipt'&&action==='reject')await queueTransaction(m,doc,'rejected',session);
 if(m==='client_document'&&action==='issue')await queueTransaction(m,doc,'issued',session);
 if(m==='tenancy'&&['activate','renew','vacate'].includes(action))await queueTransaction(m,doc,action==='renew'?'renewed':doc.status,session);
 if(m==='ticket'&&['respond','resolve'].includes(action))await queueTransaction(m,doc,doc.status,session);
 await audit(req,action,m,id,{before,after:{status:doc.status,details:doc.details}},session);return doc;
}
