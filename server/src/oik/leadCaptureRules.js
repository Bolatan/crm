import {WEBSITE_FORMS} from './websiteLeadFields.js';
const text=v=>typeof v==='string'&&v.trim()?v.trim().slice(0,200):null;
export const validCaptureDate=v=>{
 if(!(v instanceof Date)&&typeof v!=='string')return null;
 const date=new Date(v);
 return Number.isFinite(+date)&&+date>0?date:null;
};
export const isMetaLead=x=>['facebook','instagram'].includes(x.platform||x.source);
export function actualFormName(name,id){
 const value=text(name);
 return value&&value!==id&&value!=='Form '+id?value:null;
}
export function captureFormId(x){
 const touch=x.first_touch;
 return text(x.form_id)||text(x.source==='website'?(x.answers?.form_id||x.custom_fields?.form_id):null)||
  (touch&&(touch.platform||touch.source)===(x.platform||x.source)?text(touch.form_id):null)||null;
}
export function leadCaptureDetails(x){
 const submitted=validCaptureDate(x.submission_time),created=validCaptureDate(x.created_at);
 const details={capturedAt:submitted||created||null,captureDateBasis:submitted?'Original submission':created?'CRM creation (submission date unavailable)':'Not recorded'};
 if(x.source==='website'||isMetaLead(x)){
  const id=captureFormId(x)||(x.source==='website'&&Object.hasOwn(WEBSITE_FORMS,x.form_name)?x.form_name:null);
  const touch=x.first_touch;
  const stored=actualFormName(x.form_name,id);
  const historical=touch&&(touch.platform||touch.source)===(x.platform||x.source)&&(!id||touch.form_id===id)?actualFormName(touch.form_name,id):null;
  details.formName=stored||historical||(x.source==='website'?(Object.hasOwn(WEBSITE_FORMS,id)?WEBSITE_FORMS[id]:actualFormName(x.answers?.form_name||x.custom_fields?.form_name,id)):null)||null;
  details.sourceFormId=id;
 }
 return details;
}
// Only consult stored Meta form definitions for the exact form and, when known,
// the exact page. Conflicting names are left unresolved rather than guessed.
export function matchingMetaFormName(x,connectors){
 const id=captureFormId(x);if(!id||!isMetaLead(x))return null;
 const pageId=text(x.page_id);
 const names=new Set();
 for(const c of connectors||[])if(c.provider==='meta')for(const p of c.pages||[]){
  if(pageId&&String(p.pageId)!==pageId)continue;
  for(const f of p.forms||[])if(String(f.formId)===id){
   const name=actualFormName(f.formName,id);if(name)names.add(name);
  }
 }
 return names.size===1?[...names][0]:null;
}
// A verified provider submission can repair old ingestion-time placeholders.
// No workflow fields, notes, ownership, consent, or deleted leads are changed.
export function metaCaptureRepairs(identity,data,leadId){
 if(!leadId||!['id','pageId','formId'].every(k=>typeof identity[k]==='string'&&/^[A-Za-z0-9:_-]{1,180}$/.test(identity[k])))return [];
 const exact={_id:leadId,platform:{$in:['facebook','instagram']},platform_lead_id:identity.id,page_id:identity.pageId,form_id:identity.formId,deletedAt:null};
 const name=actualFormName(data.form_name,identity.formId),submitted=validCaptureDate(data.submission_time);
 const ops=[];
 if(name)ops.push({updateOne:{filter:{...exact,$or:[{form_name:null},{form_name:/^\s*$/},{form_name:identity.formId},{form_name:'Form '+identity.formId}]},update:{$set:{form_name:name}},timestamps:false}});
 if(submitted)ops.push({updateOne:{filter:{...exact,submission_time:{$ne:submitted}},update:{$set:{submission_time:submitted,capture_sort_at:submitted}},timestamps:false}});
 return ops;
}
