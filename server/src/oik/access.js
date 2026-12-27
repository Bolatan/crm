import User from '../models/User.js';
import {reportingTeamQuery} from './reportingTeamRules.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import Lead from '../models/Lead.js';
import {currentFollowup} from './followupOversightRules.js';
import {websiteLeadDetails} from './websiteLeadFields.js';
import {leadCaptureDetails} from './leadCaptureRules.js';
import {leadConversionPermissions} from './leadConversionRules.js';
import {metaLeadInterest} from './socialLeadRules.js';
import {OikConfig} from './models.js';
import {effective,ceiling,MODULES,roleFor,departmentAllowed,roleGrants,combineGrants,operationalRoles,strongestGrant} from './policy.js';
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
async function configFor(req){
 if(!req.oikOverrides){const config=await OikConfig.findOne({key:'permissions'}).lean();req.oikOverrides=config?.value||{};}
 return req.oikOverrides;
}
export async function grants(req,m,action='read',requiredRoles){
 return roleGrants(req.user,m,await configFor(req),action,requiredRoles);
}
export async function permissions(req){
 if(!req.oikPermissions){const config=await configFor(req);req.oikPermissions=Object.fromEntries(Object.keys(MODULES).map(m=>[m,combineGrants(roleGrants(req.user,m,config))]));}
 return req.oikPermissions;
}
export async function allowed(req,m,action='read',requiredRoles){
 if(!Object.hasOwn(MODULES,m))fail(404,'Unknown module');
 const roles=await grants(req,m,action,requiredRoles);const p=combineGrants(roles);
 if(p.scope==='none')fail(403,'Permission denied');
 return p;
}
export async function permittedRole(req,m,action='read',requiredRoles){
 const grant=strongestGrant(await grants(req,m,action,requiredRoles));if(!grant)fail(403,'Permission denied');
 return grant.role;
}
async function teamUsers(req,session){
 if(!req.oikTeamUsers)req.oikTeamUsers=await User.find(reportingTeamQuery(req.user.id,req.user.team)).select('_id role').session(session).lean();
 return req.oikTeamUsers;
}
function appliesToRecord(req,m,g,x){
 if(g.role==='social_media_manager'&&m==='marketing_item'&&!x.details?.socialPublication)return false;
 // External roles are exclusive and already subject to their separate query restrictions.
 if(['agent','buyer'].includes(g.role))return true;
 if(g.scope==='all')return true;
 const owner=String(m==='lead'?x.owner:x.details?.ownerId??x.createdBy);
 if(owner===String(req.user.id))return true;
 return g.scope==='team'&&(req.oikTeamUsers||[]).some(u=>String(u._id)===owner&&(m==='lead'||u.role!=='agent'));
}
async function scopeForGrant(req,m,p,session){
 const filter={};const r=p.role;
 if(r==='social_media_manager'&&m==='marketing_item')filter['details.socialPublication']={$exists:true,$ne:null};
 if(r==='agent'){
  if(m==='lead')filter.referralAgent=req.user.id;
  if(m==='property_unit')filter.status='available';
 }else if(r==='buyer'){
  if(!req.user.clientId)fail(403,'No client record linked to this account');
  filter['details.clientId']=String(req.user.clientId);
  if(m==='property_unit'){delete filter['details.clientId'];filter['details.holderId']=String(req.user.clientId);}
  if(m==='resale'){delete filter['details.clientId'];filter.$or=[{'details.clientId':String(req.user.clientId)},{'details.buyerId':String(req.user.clientId),status:{$in:['offered','settled','transferred']}}];}
 }else if(p.scope!=='all'){
  let owners=[req.user.id];
  if(p.scope==='team'){
   const teammates=await teamUsers(req,session);
   owners=[req.user.id,...teammates.filter(x=>m==='lead'||x.role!=='agent').map(x=>String(x._id))];
  }
  if(m==='lead')filter.owner={$in:owners};
  else filter.$or=[{'details.ownerId':{$in:owners}},{'details.ownerId':{$exists:false},createdBy:{$in:owners}}];
 }
 return filter;
}
export async function scoped(req,m,session=null,action='read',requiredRoles){
 if(!Object.hasOwn(MODULES,m))fail(404,'Unknown module');
 const candidates=await grants(req,m,action,requiredRoles);
 if(!candidates.length)fail(403,'Permission denied');
 // Cache team membership for field redaction on records visible through a broader read role.
 if((await grants(req,m,'read')).some(g=>g.scope==='team'))await teamUsers(req,session);
 const base=m==='lead'?{deletedAt:null}:{kind:kindOf(m),deletedAt:null};
 // Internal own/team/all scopes are nested. The social-manager restriction is not,
 // so combine it separately instead of allowing all generic marketing records.
 const groups=[candidates.filter(g=>!(m==='marketing_item'&&g.role==='social_media_manager')),candidates.filter(g=>m==='marketing_item'&&g.role==='social_media_manager')].filter(a=>a.length);
 const clauses=await Promise.all(groups.map(g=>scopeForGrant(req,m,strongestGrant(g),session)));
 if(clauses.some(c=>!Object.keys(c).length))return base;
 return clauses.length===1?{...base,...clauses[0]}:{...base,$or:clauses};
}
export async function load(req,m,id,session=null,action='read',requiredRoles){
 if(!idValid(id))fail(400,'Invalid record reference');
 const filter={...await scoped(req,m,session,action,requiredRoles),_id:id};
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
export function conversionPermissions(req,lead){
 return leadConversionPermissions(req.user,lead,req.oikOverrides||{},req.oikTeamUsers||[]);
}
export function serialize(req,m,doc,action='read'){
 const x=doc.toObject?doc.toObject():doc;
 const readRoles=roleGrants(req.user,m,req.oikOverrides||{},action).filter(g=>appliesToRecord(req,m,g,x)).map(g=>g.role);
 const recordPermissions=Object.fromEntries(['edit','delete','approve'].map(action=>[action,roleGrants(req.user,m,req.oikOverrides||{},action).some(g=>appliesToRecord(req,m,g,x))]));
 const hasRead=roles=>readRoles.some(r=>roles.includes(r));
 const fieldOnly=readRoles.length>0&&readRoles.every(r=>['field_sales','agent'].includes(r));
 if(m==='lead'){
  Object.assign(recordPermissions,conversionPermissions(req,x));
  if(role(req)==='agent')return {id:String(x._id),recordPermissions,title:'Referred lead',status:x.status,details:{source:x.source,submittedAt:x.created_at,capturedAt:leadCaptureDetails(x).capturedAt,captureDateBasis:leadCaptureDetails(x).captureDateBasis}};
  return {id:String(x._id),recordPermissions,title:x.name,status:x.status,details:{email:x.email,phone:x.phone,source:x.source,interest:['facebook','instagram'].includes(x.platform||x.source)?metaLeadInterest(x):x.custom_fields?.interest,value:x.value,nextAction:x.custom_fields?.nextAction,nextActionDate:x.custom_fields?.nextActionDate,nextActionTime:x.custom_fields?.nextActionTime,followupKey:currentFollowup(x)?.key,followupDueAt:currentFollowup(x)?.dueAt,consentBasis:x.consent_basis,consentDate:x.consent_date,consentEvidence:x.consent_text,...(hasRead(['admin','sales_head','telesales_supervisor','telesales','field_sales','compliance'])&&x.consent_evidence_file?{consentEvidenceFileId:String(x.consent_evidence_file),consentEvidenceFileName:x.consent_evidence_file_name}:{}),ownerId:x.owner,...websiteLeadDetails(x),...leadCaptureDetails(x),...(x.status==='converted'?{convertedAt:x.converted_at,convertedBy:x.conversion?.convertedByName||x.conversion?.convertedBy,conversionOwner:x.conversion?.ownerName||x.conversion?.ownerId,convertedClientId:x.conversion?.clientId,convertedOpportunityId:x.conversion?.opportunityId}: {})}};
 }
 let details={...x.details};
 if(m==='property_unit'&&!hasRead(['admin','legal','compliance']))delete details.titleOverride;
 if(role(req)==='agent')details=m==='estate'?{location:details.location,class:details.class,lifecycle:details.lifecycle}:{estateName:details.estateName,unitNumber:details.unitNumber,areaSqm:details.areaSqm,priceMinor:details.priceMinor,assetType:details.assetType};
 if(role(req)==='buyer'&&m==='resale'){details={mode:details.mode,unitId:details.unitId,askingPriceMinor:details.askingPriceMinor,agreedMinor:details.agreedMinor,transferredAt:details.transferredAt,reference:details.reference};}
 if(role(req)==='buyer')for(const key of ['ownerId','bankEvidence','reviewerId','kycEvidence','disclosureEvidence','bankAccountId','bankReference','reviewNote','idReference','consentEvidence','referenceChecks','signedLease','depositReconciliationAndConditionReport','reservation','verifyingOfficer','confirmedBy','issuedBy'])delete details[key];
 if(fieldOnly)for(const key of ['holderId','clientId','paymentId','paidMinor','bankReference','bankEvidence','idReference','kycEvidence'])delete details[key];
 if(m==='resale'&&!hasRead(['admin','legal','finance','compliance','board']))for(const key of ['settlementEvidence','settlementConfirmedBy','transferEvidence'])delete details[key];
 if(m==='resale'&&fieldOnly)for(const key of ['buyerId','agreedMinor','settlementConfirmedAt'])delete details[key];
 if(!hasRead(['admin','legal','compliance'])&&m==='client')for(const key of ['idReference','kycEvidence'])delete details[key];
 return {id:String(x._id),recordPermissions,title:x.title,status:x.status,details,amountMinor:x.amountMinor,paidMinor:fieldOnly?undefined:x.paidMinor,createdAt:x.createdAt};
}
export {ceiling};
