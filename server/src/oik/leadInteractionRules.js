import {DomainError} from '../services/domainError.js';
const fail=message=>{throw new DomainError(422,message);};
const has=(o,k)=>Object.hasOwn(o,k);
export const CONTACT_CHANNELS=['phone','whatsapp','email','meeting','other'];
export const INTEREST_LEVELS=['high','medium','low','not_interested','unknown'];
export function contactCommentInput(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['comment','channel','interestLevel'].includes(k)))fail('Invalid interaction details');
 const {comment,channel,interestLevel}=input;
 if(typeof comment!=='string'||!comment.trim()||comment.length>5000)fail('Enter contact comments (up to 5000 characters)');
 if(channel!=null&&channel!==''&&!CONTACT_CHANNELS.includes(channel))fail('Invalid contact channel');
 if(interestLevel!=null&&interestLevel!==''&&!INTEREST_LEVELS.includes(interestLevel))fail('Invalid interest level');
 return {body:comment.trim(),channel:channel||null,interestLevel:interestLevel||null};
}
const watDate=value=>{
 const date=new Date(value);
 return Number.isFinite(+date)?new Date(+date+3600000).toISOString().slice(0,10):null;
};
const timeValid=value=>typeof value==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const dayValid=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
// Store the actual UTC due instant in nextActionDate, retaining an optional WAT time label.
export function leadFollowupChanges(current={},input={}){
 current=current||{};
 const dateTouched=has(input,'nextActionDate'),timeTouched=has(input,'nextActionTime'),actionTouched=has(input,'nextAction');
 if(!dateTouched&&!timeTouched&&!actionTouched)return {};
 const out={};
 if(actionTouched){
  if(input.nextAction!=null&&typeof input.nextAction!=='string')fail('Invalid next action');
  if((input.nextAction||'').length>4000)fail('Next action is too long');
  out.nextAction=input.nextAction?.trim()||null;
 }
 if(!dateTouched&&!timeTouched)return out;
 const time=timeTouched?(input.nextActionTime==null||input.nextActionTime===''?null:input.nextActionTime):(current.nextActionTime||null);
 if(time!==null&&!timeValid(time))fail('Enter a valid next action time (HH:mm, WAT)');
 const value=dateTouched?input.nextActionDate:current.nextActionDate;
 if(value==null||value===''){
  if(timeTouched&&time)fail('Select the next action date before setting a time');
  return {...out,nextActionDate:null,nextActionTime:null};
 }
 if(typeof value!=='string')fail('Invalid next action date');
 // Legacy callers may supply ISO timestamps; do not reinterpret an explicit instant.
 if(!dayValid(value)){
  if(!/^\d{4}-\d{2}-\d{2}T/.test(value)||!Number.isFinite(Date.parse(value)))fail('Invalid next action date');
  if(!timeTouched)return {...out,nextActionDate:new Date(value).toISOString(),nextActionTime:null};
 }
 const day=dayValid(value)?value:watDate(value);
 if(!day)fail('Invalid next action date');
 if(time&&!(out.nextAction??(actionTouched?null:current.nextAction))?.trim())fail('Enter the next action before scheduling a time');
 return {...out,nextActionDate:new Date(day+'T'+(time||'00:00')+':00+01:00').toISOString(),nextActionTime:time};
}
export function publicContactComment(activity){
 return {id:String(activity._id),comment:activity.details?.body||'',channel:activity.details?.channel||null,interestLevel:activity.details?.interestLevel||null,author:activity.details?.authorName||'Staff member',createdAt:activity.created_at};
}
