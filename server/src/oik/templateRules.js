import {DomainError} from '../services/domainError.js';
const fail=msg=>{throw new DomainError(422,msg);};
export const TEMPLATE_KINDS=['subscription_form','purchase_contract','tenancy_agreement','deed','allocation_letter'];
export const TEMPLATE_FIELDS=['company','client','unit','unit_reference','estate','transaction_reference','amount','lease_start','lease_end','template_version'];
export function validateTemplate(body){
 if(typeof body!=='string'||!body.trim()||body.length>3500)fail('Template must contain 1–3500 characters');
 const tokens=Array.from(body.matchAll(/{{\s*([a-z_]+)\s*}}/g),m=>m[1]);
 if(tokens.some(t=>!TEMPLATE_FIELDS.includes(t))||body.replace(/{{\s*[a-z_]+\s*}}/g,'').includes('{{')||body.replace(/{{\s*[a-z_]+\s*}}/g,'').includes('}}'))fail('Unknown or malformed template placeholder');
 return body.trim();
}
export function templateLines(body,values){
 const rendered=validateTemplate(body).replace(/{{\s*([a-z_]+)\s*}}/g,(_,key)=>{
  if(typeof values[key]!=='string'||!values[key].trim())fail('Missing transaction field: '+key);
  return values[key].replace(/[\r\n]/g,' ');
 });
 const lines=[];
 for(const line of rendered.split(/\r?\n/)){
  let part='';
  for(const word of line.split(/\s+/)){
   if(word.length>85)fail('A document field is too long to print on one line');
   if(part&&part.length+word.length+1>85){lines.push(part);part=word;}else part+=(part?' ':'')+word;
  }
  lines.push(part);
 }
 if(lines.length>36)fail('Draft exceeds one page; shorten the approved template or create a reviewed attachment');
 return lines;
}
export function templateCompatible(kind,module,record){
 if(module==='subscription')return ['subscription_form','purchase_contract'].includes(kind);
 if(module==='tenancy')return kind==='tenancy_agreement';
 if(module==='client_document')return kind==='deed'&&record?.details?.documentType==='deed';
 if(module==='allocation')return kind==='allocation_letter';
 return false;
}
