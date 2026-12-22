import User from '../models/User.js';
import {OikSignature} from './artifactModels.js';
import {audit} from './models.js';
import {load,role,hardRole,allowed,fail,idValid,same} from './access.js';
import {storedFile,fileBytes} from './files.js';
import {digest,signatureSeal,verifySeal,readKey} from './artifacts.js';
import {verifySigningIdentity} from './auth.js';
import {queueClient,queueMail} from './queue.js';
import {DAY,isSuperAdmin,hasAnyRole} from './policy.js';
import {buildSimplePdf} from '../services/simplePdf.js';
const text=s=>String(s??'');
const types={subscription:['subscription_form','purchase_contract'],tenancy:['tenancy_agreement']};
const normalizeDate=s=>{const date=new Date(s);if(!Number.isFinite(+date))fail(422,'Enter a valid renewal date');return date.toISOString();};
function terms(parent,m,kind,renewalEnd){
 const x=parent.details;
 const values=[parent.id,m,kind,x.clientId,x.unitId,String(parent.amountMinor)];
 if(m==='tenancy')values.push(String(x.annualRentMinor),String(x.depositMinor),text(x.leaseStart),text(x.leaseEnd),text(renewalEnd));
 else values.push(text(x.estateId));
 return digest(Buffer.from(JSON.stringify(values)));
}
const signerPayload=s=>[s.userId,s.name,s.role,new Date(s.signedAt).toISOString(),s.consentVersion,text(s.ip)];
export const sealPayload=doc=>[doc.id,doc.module,doc.recordId,doc.clientId,doc.kind,doc.fileId,doc.fileSha256,doc.termsHash,text(doc.renewalEnd),doc.createdBy,new Date(doc.completedAt).toISOString(),signerPayload(doc.clientSignature),signerPayload(doc.companySignature)];
function publicSigner(s){return s?{name:s.name,role:s.role,signedAt:s.signedAt}:null;}
function meta(doc){return {id:doc.id,module:doc.module,recordId:doc.recordId,kind:doc.kind,fileId:doc.fileId,fileSha256:doc.fileSha256,renewalEnd:doc.renewalEnd,status:doc.status,expiresAt:doc.expiresAt,createdAt:doc.createdAt,clientSignature:publicSigner(doc.clientSignature),companySignature:publicSigner(doc.companySignature),completedAt:doc.completedAt};}
function checkStage(parent,m,kind,renewalEnd){
 if(m==='subscription'){
  const valid=kind==='subscription_form'?['inspected','disclosed','reserved']:['subscribed','allocated'];
  if(!valid.includes(parent.status))fail(409,'Agreement is not available at this purchase stage');
 }else if(renewalEnd){
  if(!['active','renewal_due','arrears'].includes(parent.status)||new Date(renewalEnd)<=new Date(parent.details.leaseEnd))fail(409,'Renewal requires an active lease and a later expiry date');
 }else if(parent.status!=='offer')fail(409,'The lease must be at offer stage');
}
async function accessible(req,m,id){
 if(!Object.hasOwn(types,m)||!hasAnyRole(req.user,['legal','admin','buyer']))fail(403,'Signing agreements are restricted');
 return load(req,m,id,null,'read',['legal','admin','buyer']);
}
export async function listSignatures(req,m,id){
 await accessible(req,m,id);
 const rows=await OikSignature.find({module:m,recordId:id}).sort({createdAt:-1}).limit(100);
 return rows.map(meta);
}
export async function requestSignature(req,m,id,input,session){
 hardRole(req,'legal');await allowed(req,'client_document','create',['legal']);
 if(!Object.hasOwn(types,m)||!types[m]?.includes(input?.kind))fail(422,'Unsupported agreement type');
 const parent=await load(req,m,id,session,'read',['legal']);
 if(!parent.details.clientId)fail(409,'No client linked');
 const renewalEnd=m==='tenancy'&&input.renewalEnd?normalizeDate(input.renewalEnd):null;
 checkStage(parent,m,input.kind,renewalEnd);
 // Validate and decrypt now; all signers will review the exact same immutable bytes.
 const file=await storedFile(input.fileId,session);
 if(file.module!==m||file.recordId!==id||file.category!=='agreement'||file.mime!=='application/pdf')fail(422,'Select a PDF agreement uploaded to this transaction');
 fileBytes(file);readKey('OIK_SIGNATURE_SEAL_KEY');
 if(await OikSignature.exists({module:m,recordId:id,kind:input.kind,status:{$in:['awaiting_client','awaiting_company']}}).session(session))fail(409,'Cancel the existing unsigned request before creating a new version');
 const [doc]=await OikSignature.create([{module:m,recordId:id,clientId:parent.details.clientId,fileId:file.id,fileSha256:file.sha256,kind:input.kind,termsHash:terms(parent,m,input.kind,renewalEnd),renewalEnd,createdBy:req.user.id,expiresAt:new Date(Date.now()+14*DAY),status:'awaiting_client'}],{session});
 await audit(req,'signature_requested',m,id,{after:{signatureId:doc.id,kind:doc.kind,fileSha256:doc.fileSha256}},session);
 await queueClient('sign-request:'+doc.id,doc.clientId,'signature_request',m,id,'Document awaiting your electronic signature','An agreement is ready for review in your OiK client portal. Sign in to review the exact document before signing.',session,{type:'signature',signatureId:doc.id,status:'awaiting_client'});
 return meta(doc);
}
async function envelope(req,m,id,sigId,session=null){
 if(!idValid(sigId)||!types[m])fail(404,'Agreement not found');
 if(!hasAnyRole(req.user,['legal','admin','buyer']))fail(403,'Signing agreements are restricted');
 const parent=await load(req,m,id,session,'read',['legal','admin','buyer']);
 const doc=await OikSignature.findOne({_id:sigId,module:m,recordId:id}).session(session);
 if(!doc||!same(doc.clientId,parent.details.clientId))fail(404,'Agreement not found');
 if(role(req)==='buyer'&&!same(doc.clientId,req.user.clientId))fail(403,'Agreement belongs to another client');
 return {doc,parent};
}
export async function signingDocument(req,m,id,sigId){
 const {doc}=await envelope(req,m,id,sigId);
 if(doc.status==='cancelled')fail(409,'Agreement was cancelled');
 const file=await storedFile(doc.fileId);
 if(file.sha256!==doc.fileSha256)fail(409,'Document version mismatch');
 const bytes=fileBytes(file);await audit(req,'signing_document_downloaded',m,id,{after:{signatureId:doc.id,fileSha256:doc.fileSha256}});
 return {file,bytes};
}
export async function signAgreement(req,m,id,sigId,input,atomic){
 const {doc}=await envelope(req,m,id,sigId);
 if(!isSuperAdmin(req)&&!hasAnyRole(req.user,['buyer','legal']))fail(403,'Only designated signers can sign');
 if((role(req)==='buyer'&&doc.status!=='awaiting_client')||((hasAnyRole(req.user,['legal'])||isSuperAdmin(req))&&(doc.status!=='awaiting_company'||same(doc.createdBy,req.user.id))))fail(403,'This signing step is not assigned to you');
 if(input?.documentHash!==doc.fileSha256)fail(409,'Review the current document version before signing');
 const signer=await verifySigningIdentity(req,input);
 return atomic(async session=>{
  const {doc:current,parent}=await envelope(req,m,id,sigId,session);
  if(current.expiresAt<=new Date()||current.termsHash!==terms(parent,m,current.kind,current.renewalEnd))fail(409,'Agreement expired or transaction terms changed; request a new version');
  checkStage(parent,m,current.kind,current.renewalEnd);
  // Touch the parent to serialize against financial or lease changes.
  await parent.constructor.updateOne({_id:parent._id},{$inc:{'details.signatureRevision':1}},{session});
  const file=await storedFile(current.fileId,session);if(file.sha256!==current.fileSha256)fail(409,'Document version mismatch');fileBytes(file);
  if(signer.role==='buyer'){
   if(current.status!=='awaiting_client'||!same(current.clientId,req.user.clientId))fail(409,'Client has already signed');
   current.clientSignature=signer;current.status='awaiting_company';
   const officers=await User.find({active:true,role:{$in:['legal','super_admin']},_id:{$ne:current.createdBy}}).select('_id').session(session);for(const u of officers)await queueMail({key:'sign-company:'+current.id+':'+u.id,recipientType:'user',recipientId:u.id,kind:'signature_request',module:m,recordId:id,subject:'Agreement awaiting company signature',text:'A client has electronically signed an agreement. Sign in to review the document and countersign if authorized.',reminder:{type:'signature',signatureId:current.id,status:'awaiting_company'}},session);
  }else{
   await allowed(req,'client_document','approve',['legal']);
   if(current.status!=='awaiting_company'||same(current.createdBy,signer.userId)||same(current.clientSignature?.userId,signer.userId))fail(403,'A different authorized company signatory must countersign');
   current.companySignature=signer;current.completedAt=new Date();current.status='completed';current.seal=signatureSeal(sealPayload(current));
  }
  await current.save({session});
  await audit(req,'agreement_signed',m,id,{after:{signatureId:current.id,role:signer.role,status:current.status,fileSha256:current.fileSha256,sealed:current.status==='completed'}},session);
  if(current.status==='completed')await queueClient('sign-complete:'+current.id,current.clientId,'signature_completed',m,id,'Electronic agreement completed','Both parties have signed. Download your original agreement and signing certificate from the OiK client portal.',session);
  return meta(current);
 });
}
export async function cancelSignature(req,m,id,sigId,session){
 hardRole(req,'legal');await allowed(req,'client_document','create',['legal']);
 const {doc}=await envelope(req,m,id,sigId,session);
 if(!['awaiting_client','awaiting_company'].includes(doc.status))fail(409,'Only unsigned or partly signed requests can be cancelled');
 doc.status='cancelled';await doc.save({session});await audit(req,'signature_cancelled',m,id,{after:{signatureId:doc.id}},session);return meta(doc);
}
export async function completedAgreement(parent,m,kind,session,renewalEnd=null){
 const normalized=renewalEnd?normalizeDate(renewalEnd):null;
 const doc=await OikSignature.findOne({module:m,recordId:parent.id,clientId:parent.details.clientId,kind,status:'completed',termsHash:terms(parent,m,kind,normalized),renewalEnd:normalized}).sort({completedAt:-1}).session(session);
 if(!doc||!doc.clientSignature||!doc.companySignature||!verifySeal(sealPayload(doc),doc.seal))fail(409,'A completed, verified electronic '+kind.replace(/_/g,' ')+' is required');
 const file=await storedFile(doc.fileId,session);if(file.sha256!==doc.fileSha256)fail(409,'Signed document version mismatch');fileBytes(file);
 return doc.id;
}
export async function signingCertificate(req,m,id,sigId){
 const {doc}=await envelope(req,m,id,sigId);
 if(doc.status!=='completed'||!verifySeal(sealPayload(doc),doc.seal))fail(409,'Signing record is incomplete or failed integrity verification');
 const file=await storedFile(doc.fileId);if(file.sha256!==doc.fileSha256)fail(409,'Document version mismatch');fileBytes(file);
 const lines=[
  {text:'OiK Investments | Electronic signing certificate',size:17,bold:true},
  {text:'Agreement: '+doc.kind.replace(/_/g,' '),bold:true},{text:'Transaction ID: '+doc.recordId},
  {text:'Signing record: '+doc.id},{text:'Original PDF SHA-256:'},{text:doc.fileSha256,size:8},
  {text:'Client signatory: '+doc.clientSignature.name,bold:true},{text:'Signed: '+new Date(doc.clientSignature.signedAt).toISOString()},
  {text:'Company signatory: '+doc.companySignature.name,bold:true},{text:'Signed: '+new Date(doc.companySignature.signedAt).toISOString()},
  {text:'Authentication: named account, password, fresh TOTP and explicit consent.'},
  {text:'Completion: '+new Date(doc.completedAt).toISOString()},{text:'Server integrity seal (HMAC-SHA256):'},{text:doc.seal,size:8},
  {text:'This certificate accompanies the unchanged original PDF.',bold:true},
  {text:'It records electronic assent and is not a third-party digital certificate.'}
 ];
 await audit(req,'signature_certificate_downloaded',m,id,{after:{signatureId:doc.id}});
 return buildSimplePdf(lines);
}
