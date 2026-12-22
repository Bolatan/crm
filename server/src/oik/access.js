import User from '../models/User.js';
import {reportingTeamQuery} from './reportingTeamRules.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import Lead from '../models/Lead.js';
import {websiteLeadDetails} from './websiteLeadFields.js';
import {metaLeadInterest} from './socialLeadRules.js';
import {OikConfig} from './models.js';
import {effective,ceiling,MODULES,roleFor,departmentAllowed} from './policy.js';
import {DomainError} from '../services/domainError.js';
export const fail=(status,message)=>{throw new DomainError(status,message);};
export const idValid=id=>typeof id==='string'&&/^[a-f0-9]{24}$/i.test(id);
export const kindOf=m=>m==='opportunity'?'oik_opportunity':m;
export const role=req=>roleFor(req.user.role);
export const same=(a,b)=>String(a)===String(b);
export const bankAccounts=()=>{
 let list;try{list=JSON.parse(process.env.OIK_COMPANY_BANK_ACCOUNTS||'[]');}catch{fail(503,'Company bank account configuration is invalid');}
 if(!Array.isArray(list)||list.some(a=>typeof a.id!=='string'||!a.id||typeof a.label!=='string'||!a.label)||new Set(list.map(a=>a.id)).size!==list.length)fail(503,'Company bank account configuration is invalid');
 return list.map(({id,label})=>({id,label}));
};
export async function permissions(req){
 if(!req.oikPermissions){
 const config=await OikConfig.findOne({key:'permissions'}).lean();
 req.oikPermissions=Object.fromEntries(Object.keys(MODULES).map(m=>[m,effective(role(req),m,config?.value?.[role(req)]?.[m])]));
 }
 return req.oikPermissions;
}
export async function allowed(req,m,action='read'){
 if(!Object.hasOwn(MODULES,m))fail(404,'Unknown module');
 const p=(await permissions(req))[m];
 if(p.scope==='none'||(action!=='read'&&!p[action]))fail(403,'Permission denied');
 return p;
}
export async function scoped(req,m,session=null,action='read'){
 const p=await allowed(req,m,action);
 const filter=m==='lead'?{deletedAt:null}:{kind:kindOf(m),deletedAt:null};
 const r=role(req);
 if(r==='social_media_manager'&&m==='marketing_item')filter['details.socialPublication']={$exists:true,$ne:null};
 if(r==='agent'){
  if(m==='lead')filter.referralAgent=req.user.id;
  if(m==='property_unit')filter.status='available';
 }else if(r==='buyer'){
  if(!req.user.clientId)fail(403,'No client record linked to this account');
  filter['details.clientId']=String(req.user.clientId);
  if(m==='property_unit') {delete filter['details.clientId'];filter['details.holderId']=String(req.user.clientId);}
  if(m==='resale'){delete filter['details.clientId'];filter.$or=[{'details.clientId':String(req.user.clientId)},{'details.buyerId':String(req.user.clientId),status:{$in:['offered','settled','transferred']}}];}
 }else if(p.scope!=='all'){
  let owners=[req.user.id];
  if(p.scope==='team'){
   const teammates=await User.find(reportingTeamQuery(req.user.id,req.user.team)).select('_id role').session(session).lean();
   owners=[req.user.id,...teammates.filter(x=>m==='lead'||x.role!=='agent').map(x=>String(x._id))];
  }
  if(m==='lead')filter.owner={$in:owners};
  else filter.$or=[{'details.ownerId':{$in:owners}},{'details.ownerId':{$exists:false},createdBy:{$in:owners}}];
 }
 return filter;
}
export async function load(req,m,id,session=null,action='read'){
 if(!idValid(id))fail(400,'Invalid record reference');
 const filter={...await scoped(req,m,session,action),_id:id};
 const doc=await (m==='lead'?Lead:EnterpriseRecord).findOne(filter).session(session);
 if(!doc)fail(404,'Record is not available in your scope');
 return doc;
}
export async function internal(m,id,session=null){
 if(!idValid(id))fail(422,'Invalid linked record');
 const doc=await (m==='lead'?Lead:EnterpriseRecord).findOne({_id:id,deletedAt:null,...(m==='lead'?{}:{kind:kindOf(m)})}).session(session);
 if(!doc)fail(422,'Linked record not found');
 return doc;
}
export function hardRole(req,...roles){if(!departmentAllowed(req,roles))fail(403,'This workflow step belongs to a different department');}
export function different(req,doc){if(same(req.user.id,doc.createdBy))fail(403,'You cannot approve your own work');}
export function serialize(req,m,doc){
 const x=doc.toObject?doc.toObject():doc;
 if(m==='lead'){
  if(role(req)==='agent')return {id:String(x._id),title:'Referred lead',status:x.status,details:{source:x.source,submittedAt:x.created_at}};
  return {id:String(x._id),title:x.name,status:x.status,details:{email:x.email,phone:x.phone,source:x.source,interest:['facebook','instagram'].includes(x.platform||x.source)?metaLeadInterest(x):x.custom_fields?.interest,value:x.value,nextAction:x.custom_fields?.nextAction,nextActionDate:x.custom_fields?.nextActionDate,nextActionTime:x.custom_fields?.nextActionTime,consentBasis:x.consent_basis,consentDate:x.consent_date,consentEvidence:x.consent_text,...(['admin','sales_head','telesales_supervisor','telesales','field_sales','compliance'].includes(role(req))&&x.consent_evidence_file?{consentEvidenceFileId:String(x.consent_evidence_file),consentEvidenceFileName:x.consent_evidence_file_name}:{}),ownerId:x.owner,...websiteLeadDetails(x)}};
 }
 let details={...x.details};
 if(m==='property_unit'&&!['admin','legal','compliance'].includes(role(req)))delete details.titleOverride;
 if(role(req)==='agent')details=m==='estate'?{location:details.location,class:details.class,lifecycle:details.lifecycle}:{estateName:details.estateName,unitNumber:details.unitNumber,areaSqm:details.areaSqm,priceMinor:details.priceMinor,assetType:details.assetType};
 if(role(req)==='buyer'&&m==='resale'){details={mode:details.mode,unitId:details.unitId,askingPriceMinor:details.askingPriceMinor,agreedMinor:details.agreedMinor,transferredAt:details.transferredAt,reference:details.reference};}
 if(role(req)==='buyer')for(const key of ['ownerId','bankEvidence','reviewerId','kycEvidence','disclosureEvidence','bankAccountId','bankReference','reviewNote','idReference','consentEvidence','referenceChecks','signedLease','depositReconciliationAndConditionReport','reservation','verifyingOfficer','confirmedBy','issuedBy'])delete details[key];
 if(['field_sales','agent'].includes(role(req)))for(const key of ['holderId','clientId','paymentId','paidMinor','bankReference','bankEvidence','idReference','kycEvidence'])delete details[key];
 if(m==='resale'&&!['admin','legal','finance','compliance','board'].includes(role(req)))for(const key of ['settlementEvidence','settlementConfirmedBy','transferEvidence'])delete details[key];
 if(m==='resale'&&role(req)==='field_sales')for(const key of ['buyerId','agreedMinor','settlementConfirmedAt'])delete details[key];
 if(!['admin','legal','compliance'].includes(role(req))&&m==='client')for(const key of ['idReference','kycEvidence'])delete details[key];
 return {id:String(x._id),title:x.title,status:x.status,details,amountMinor:x.amountMinor,paidMinor:['field_sales','agent'].includes(role(req))?undefined:x.paidMinor,createdAt:x.createdAt};
}
export {ceiling};
