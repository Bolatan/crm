import mongoose from 'mongoose';
import {OikFile} from './artifactModels.js';
import {parseFile,sealFile,openFile} from './artifacts.js';
import {role,load,fail,idValid,allowed,grants,permittedRole} from './access.js';
import {audit} from './models.js';
import {isSuperAdmin,operationalRoles} from './policy.js';
const fileRole=req=>isSuperAdmin(req)?['super_admin']:operationalRoles(req.user);
const permits=(roles,r)=>(Array.isArray(r)?r:[r]).some(role=>role==='super_admin'||roles.includes(role));

const legal=['legal','admin','compliance'];
const rules={
 lead:{consent_evidence:{write:['admin','sales_head','telesales_supervisor','telesales','field_sales'],read:['admin','sales_head','telesales_supervisor','telesales','field_sales','compliance']}},
 client:{kyc:{write:['admin','legal'],read:legal}},
 estate:{property_image:{write:['admin'],read:['admin','legal','compliance','sales_head','telesales_supervisor','telesales','field_sales','facility','finance','board']},survey_plan:{write:['legal','admin'],read:legal},title:{write:['legal','admin'],read:legal},due_diligence:{write:['legal'],read:legal}},
 property_unit:{property_image:{write:['admin','facility'],read:['admin','legal','compliance','sales_head','telesales_supervisor','telesales','field_sales','facility','finance','board','buyer']},survey_plan:{write:['legal','admin'],read:legal}},
 due_diligence:{due_diligence:{write:['legal'],read:legal}},
 title_document:{title:{write:['legal'],read:legal},survey_plan:{write:['legal'],read:legal}},
 client_document:{issued_document:{write:['legal'],read:['admin','legal','compliance','buyer']}},
 subscription:{agreement:{write:['legal'],read:['legal','admin']}},
 tenancy:{agreement:{write:['legal'],read:['legal','admin']}},
 purchase_receipt:{bank_confirmation:{write:['finance'],read:['finance','admin','compliance']}},
 referral_commission:{commission_payout:{write:['finance'],read:['finance','admin']}},
 resale:{resale_title:{write:['legal'],read:legal},resale_settlement:{write:['finance'],read:['finance','admin','legal','compliance']},resale_transfer:{write:['legal'],read:[...legal,'buyer']}}
};
const rule=(m,c)=>Object.hasOwn(rules,m)&&Object.hasOwn(rules[m],c)?rules[m][c]:null;
const aad=f=>JSON.stringify([String(f._id),f.module,f.recordId,f.category,f.sha256]);
export function fileCapabilities(r,m){return Object.fromEntries(Object.entries(rules[m]||{}).filter(([,a])=>permits(a.read,r)||permits(a.write,r)).map(([k,a])=>[k,{read:permits(a.read,r),write:m!=='lead'&&permits(a.write,r)}]));}
export const fileMeta=f=>({id:String(f._id),module:f.module,recordId:f.recordId,category:f.category,name:f.name,mime:f.mime,size:f.size,sha256:f.sha256,createdAt:f.createdAt});
export async function uploadFile(req,m,id,input,session,{leadConsent=false}={}){
 if(m==='lead'&&!leadConsent)fail(403,'Upload consent evidence through Edit Leads so it is linked to the lawful basis');
 const category=input?.category,a=rule(m,category);
 if(!a||!permits(a.write,fileRole(req)))fail(403,'File type is restricted to an authorized department');
 const action=m==='lead'?'edit':'read';const parent=await load(req,m,id,session,action,a.write);
 const r=await permittedRole(req,m,action,a.write);
 if(m==='client_document'&&parent.status!=='draft')fail(409,'Issued documents cannot be altered');
 if(m==='title_document'&&parent.status!=='pending')fail(409,'Verified title documents cannot be altered');
 if(m==='purchase_receipt'){await allowed(req,m,'approve',a.write);if(parent.status!=='claimed')fail(409,'Bank evidence must be attached before receipt confirmation');}
 if(m==='referral_commission'){await allowed(req,m,'approve',a.write);if(parent.status!=='approved'||String(parent.details.approvedBy)===req.user.id)fail(409,'A separate Finance officer must attach payout evidence after approval');}
 if(m==='resale'){await allowed(req,m,'approve',a.write);if(!({resale_title:['submitted','approved','listed'],resale_settlement:['offered'],resale_transfer:['settled']}[category]||[]).includes(parent.status))fail(409,'Evidence does not match the current resale step');}
 if(r==='legal'&&m!=='resale'){await allowed(req,['client','estate','property_unit'].includes(m)?(m==='client'?'client':'title_document'):m==='subscription'||m==='tenancy'?'client_document':m,m==='client'?'approve':'create',['legal']);}
 if(['client_document','title_document'].includes(m))await parent.constructor.updateOne({_id:parent._id},{$inc:{'details.fileRevision':1}},{session});
 const data=parseFile(input);
 if(category==='agreement'&&data.mime!=='application/pdf')fail(422,'Signing agreements must be uploaded as PDF');
 if(category==='property_image'&&data.mime==='application/pdf')fail(422,'Property images must be PNG or JPEG');
 const doc={_id:new mongoose.Types.ObjectId(),module:m,recordId:id,category,name:data.name,mime:data.mime,size:data.size,sha256:data.sha256,uploadedBy:req.user.id};
 const encrypted=sealFile(data.bytes,aad(doc));
 const [file]=await OikFile.create([{...doc,...encrypted}],{session});
 await audit(req,'file_uploaded',m,id,{after:{fileId:file.id,category,sha256:data.sha256,size:data.size}},session);
 return fileMeta(file);
}
export async function listFiles(req,m,id){
 const parent=await load(req,m,id);
 const caps=fileCapabilities(fileRole(req),m);
 if(role(req)==='buyer'&&m==='client_document'&&parent.status!=='issued')return [];
 if(role(req)==='buyer'&&m==='resale'&&parent.status!=='transferred')return [];
 const categories=[];for(const [k,v] of Object.entries(caps)){if(!v.read)continue;try{await load(req,m,id,null,'read',rule(m,k).read);categories.push(k);}catch(e){if(e.status!==403&&e.status!==404)throw e;}}
 if(!categories.length)return [];
 const files=await OikFile.find({module:m,recordId:id,category:{$in:categories},...(role(req)==='buyer'&&m==='client_document'?{_id:idValid(parent.details.file)?parent.details.file:null}:role(req)==='buyer'&&m==='resale'?{_id:idValid(parent.details.transferEvidence)?parent.details.transferEvidence:null}:{})}).sort({createdAt:-1}).limit(100).lean();
 return files.map(fileMeta);
}
export async function storedFile(id,session=null){
 if(!idValid(id))fail(400,'Invalid file reference');
 const file=await OikFile.findById(id).select('+iv +tag +ciphertext').session(session);
 if(!file)fail(404,'Stored file not found');return file;
}
export function fileBytes(file){return openFile(file,aad(file));}
export async function downloadFile(req,m,id,fileId){
 const parent=await load(req,m,id);
 const file=await storedFile(fileId);
 if(file.module!==m||file.recordId!==id||!rule(m,file.category)||!permits(rule(m,file.category).read,fileRole(req)))fail(404,'File is not available in your scope');
 if(role(req)==='buyer'&&m==='client_document'&&(parent.status!=='issued'||String(parent.details.file)!==file.id))fail(404,'Document has not been issued');
 if(role(req)==='buyer'&&m==='resale'&&(parent.status!=='transferred'||String(parent.details.transferEvidence)!==file.id))fail(404,'Transfer document has not been issued');
 await load(req,m,id,null,'read',rule(m,file.category).read);
 const bytes=fileBytes(file);await audit(req,'file_downloaded',m,id,{after:{fileId:file.id,sha256:file.sha256}});return {file,bytes};
}
export async function requireEvidence(id,module,recordId,categories,session){
 if(!idValid(id))fail(422,'Upload the evidence and enter its MongoDB file ID');
 const file=await OikFile.findOne({_id:id,module,recordId,category:{$in:categories}}).session(session).select('+iv +tag +ciphertext');
 if(!file)fail(422,'Evidence must be an uploaded file belonging to this record');fileBytes(file);return file.id;
}
export function sendAttachment(res,file,bytes){
 res.set('Cache-Control','private, no-store').set('X-Content-Type-Options','nosniff').set('Content-Security-Policy',"default-src 'none'; sandbox").set('Content-Disposition','attachment; filename="'+file.name.replace(/[^A-Za-z0-9._ -]/g,'_')+'"').type(file.mime).send(bytes);
}
