import {CONSENT,effective,roleFor,operationalRoles} from './policy.js';
import {DomainError} from '../services/domainError.js';
const fail=message=>{throw new DomainError(422,message);};
const consentKeys=['consentBasis','consentDate','consentEvidence'];
export const hasConsentFields=input=>consentKeys.some(k=>Object.hasOwn(input,k));
export function leadConsentPlan(details,mode,attachment,existing={},now=new Date()){
 if(mode===undefined&&attachment===undefined&&!hasConsentFields(details))return null;
 if(mode!==undefined&&!['text','file'].includes(mode))fail('Select written or uploaded consent evidence');
 const selected=mode||'text';
 if(!CONSENT.includes(details.consentBasis)||typeof details.consentDate!=='string'||!Number.isFinite(+new Date(details.consentDate))||new Date(details.consentDate)>now)fail('Record the complete lawful basis and evidence: select a lawful basis and actual consent date');
 const text=details.consentEvidence;
 if(text!==undefined&&(typeof text!=='string'||text.length>4000))fail('Enter valid consent evidence (up to 4000 characters)');
 const evidence=typeof text==='string'?text.trim():'';
 if(selected==='text'){
  if(attachment!==undefined)fail('Select uploaded evidence before attaching a document');
  if(!evidence)fail('Enter written consent / lawful basis evidence');
  return {basis:details.consentBasis,date:details.consentDate,text:evidence,mode:selected,existingId:null,attachment:null};
 }
 if(attachment!==undefined&&(!attachment||typeof attachment!=='object'||Array.isArray(attachment)||Object.keys(attachment).some(k=>!['name','base64'].includes(k))||typeof attachment.name!=='string'||!attachment.name.trim()||attachment.name.length>255||typeof attachment.base64!=='string'))fail('Upload a valid PDF, PNG or JPEG consent document');
 const existingId=existing.consent_evidence_file?String(existing.consent_evidence_file):null;
 if(!attachment&&!existingId)fail('Upload the consent / lawful basis evidence document');
 return {basis:details.consentBasis,date:details.consentDate,text:evidence||null,mode:selected,existingId:attachment?null:existingId,attachment:attachment||null};
}
export const ASSIGNABLE_MODULES=['lead','client','inspection','subscription','opportunity','ticket','maintenance'];
export function eligibleAssignee(user,module,overrides={}){
 if(!user||user.active!==true||user.mustSetPassword===true||user.passwordResetRequired===true||['buyer','agent'].includes(roleFor(user.role))||!ASSIGNABLE_MODULES.includes(module))return false;
 return operationalRoles(user).some(r=>!['buyer','agent','board','hr'].includes(r)&&effective(r,module,overrides?.[r]?.[module]).scope!=='none');
}

// Treat legacy representatives as internal Telesales Executives too. Never include external agents.
export const isInternalTelesales=user=>operationalRoles(user).includes('telesales');
export function telesalesAvailability(users,overrides={}){
 const counts={eligible:0,inactive:0,setupRequired:0,permissionDenied:0};
 for(const user of users.filter(isInternalTelesales)){
  if(user.active!==true)counts.inactive++;
  else if(user.mustSetPassword===true||user.passwordResetRequired===true)counts.setupRequired++;
  else if(eligibleAssignee(user,'lead',overrides))counts.eligible++;
  else counts.permissionDenied++;
 }
 return counts;
}
