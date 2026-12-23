import {CONSENT,roleGrants} from './policy.js';
import {DomainError} from '../services/domainError.js';
export const LEAD_CONVERSION_ROLES=['admin','sales_head','telesales_supervisor','telesales'];
const fail=(status,message)=>{throw new DomainError(status,message);};
const obj=x=>x&&typeof x==='object'&&!Array.isArray(x);
// Scope each required action independently: broad read-only roles must never
// widen an assigned sales role's edit or create scope.
export function leadConversionPermissions(user,lead,overrides={},teamUsers=[]){
 const actor=String(user.id),owner=String(lead.owner||user.id);
 const inScope=(module,action,target)=>roleGrants(user,module,overrides,action,LEAD_CONVERSION_ROLES).some(g=>g.scope==='all'||target===actor||g.scope==='team'&&teamUsers.some(u=>String(u._id)===target&&(module==='lead'||u.role!=='agent')));
 const convert=inScope('lead','edit',String(lead.owner))&&inScope('client','create',owner);
 return {convert,conversionOpportunity:convert&&inScope('opportunity','create',owner)};
}
export function conversionInput(input){
 if(!obj(input)||Object.keys(input).some(k=>!['address','diaspora','opportunity'].includes(k)))fail(422,'Invalid lead conversion input');
 const {address,diaspora,opportunity}=input;
 if(address!==undefined&&(typeof address!=='string'||address.length>4000))fail(422,'Enter a valid client address');
 if(diaspora!==undefined&&typeof diaspora!=='boolean')fail(422,'Invalid diaspora selection');
 if(opportunity!==undefined&&(!obj(opportunity)||Object.keys(opportunity).some(k=>!['estateId','unitId','valueMinor','probability','closeDate'].includes(k))))fail(422,'Invalid sales opportunity input');
 return {address:address?.trim()||'',diaspora:diaspora===true,opportunity};
}
export function validConsent(basis,date,evidence,now=new Date()){
 return CONSENT.includes(basis)&&date!=null&&Number.isFinite(+new Date(date))&&+new Date(date)>0&&new Date(date)<=now&&Boolean(typeof evidence==='string'&&evidence.trim());
}
export function conversionState(lead){
 if(lead.deletedAt||lead.status!=='qualified'||lead.converted_at||lead.conversion?.clientId)fail(409,'Only an unconverted qualified lead can be converted');
}
export function matchedClient(candidates,identity){
 if(candidates.length>1)fail(409,'Multiple client records match this lead. An administrator must reconcile them before conversion.');
 const client=candidates[0];if(!client)return null;
 const d=client.details||{};
 if(client.deletedAt||client.status!=='active')fail(409,'A matching client is inactive or archived. Ask an administrator to reconcile it.');
 const sameEmail=identity.email&&d.email===identity.email,samePhone=identity.phone&&d.phone===identity.phone;
 if((identity.email&&d.email&&!sameEmail)||(identity.phone&&d.phone&&!samePhone)||(!sameEmail&&!samePhone))fail(409,'The matching client has conflicting contact details. Ask an administrator to review.');
 return client;
}
// A client retains its original lead link; later leads may be linked through
// their immutable conversion record without replacing that original reference.
export function clientLinkedToLead(client,lead){
 return String(client.details?.leadId||'')===String(lead._id||lead.id)||
  (lead.status==='converted'&&String(lead.conversion?.clientId||'')===String(client._id||client.id));
}
