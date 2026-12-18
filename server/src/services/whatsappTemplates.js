import {createHash} from 'node:crypto';

// The sender currently supports templates with no runtime components.
export function describeTemplate(row){
 if(!row||row.status!=='APPROVED'||!/^\d+$/.test(String(row.id||''))||! /^[a-z0-9_]+$/.test(row.name||'')||! /^[a-zA-Z_]+$/.test(row.language||'')||!Array.isArray(row.components))return null;
 const components=row.components.map(c=>({
  type:String(c.type||''),...(c.format?{format:String(c.format)}:{}),
  ...(typeof c.text==='string'?{text:c.text}:{}),
  ...(Array.isArray(c.buttons)?{buttons:c.buttons.map(b=>({type:String(b.type||''),text:String(b.text||''),...(typeof b.url==='string'?{url:b.url}:{}),...(typeof b.phone_number==='string'?{phone_number:b.phone_number}:{})}))}:{})
 }));
 const snapshot={id:String(row.id),name:row.name,language:row.language,status:row.status,category:String(row.category||''),components};
 const preview=components.map(c=>[c.type+(c.format?' ('+c.format+')':''),c.text,...(c.buttons||[]).map(b=>[b.type,b.text,b.url,b.phone_number].filter(Boolean).join(' — '))].filter(Boolean).join('\n')).join('\n\n');
 const supported=components.filter(c=>c.type==='BODY').length===1&&components.every(c=>['HEADER','BODY','FOOTER'].includes(c.type)&&(!c.format||c.format==='TEXT')&&typeof c.text==='string'&&c.text.trim()&&!/\{\{|\}\}/.test(c.text)&&!c.buttons)&&preview.length<=3000;
 return {...snapshot,preview,supported,reason:supported?'':'Requires variables, buttons, media or other components not supported by the current CRM sender.',fingerprint:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')};
}
const problem=(message,status=422)=>Object.assign(new Error(message),{status,statusCode:status});
export async function getApprovedWhatsAppTemplates({wabaId,phoneId,token,version='v27.0',fetchImpl=fetch}){
 if(!/^\d+$/.test(wabaId||''))throw problem('Configure the WhatsApp Business Account ID in Social Connections or WHATSAPP_BUSINESS_ACCOUNT_ID.');
 if(!/^\d+$/.test(phoneId||'')||!token||!/^v\d+\.\d+$/.test(version))throw problem('WhatsApp phone, token or Graph API version is not configured.');
 const signal=AbortSignal.timeout(12000);
 async function pages(edge,fields){
  const all=[],seen=new Set();let after;
  for(let n=0;n<20;n++){
   const url=new URL('https://graph.facebook.com/'+version+'/'+wabaId+'/'+edge);
   url.searchParams.set('fields',fields);url.searchParams.set('limit','100');
   if(after)url.searchParams.set('after',after);
   let response,data;
   try{response=await fetchImpl(url.toString(),{headers:{Authorization:'Bearer '+token},signal,redirect:'error'});data=await response.json();}
   catch{throw problem('Meta template discovery timed out or could not connect. Try refreshing.',502);}
   if(!response.ok||data?.error||!Array.isArray(data?.data))throw problem('Meta denied WhatsApp account or template access. Check the account ID, token and whatsapp_business_management permission.',502);
   all.push(...data.data);
   if(!data.paging?.next)return all;
   after=data.paging?.cursors?.after;
   if(typeof after!=='string'||!after||seen.has(after))throw problem('Meta returned incomplete template pagination. Try refreshing.',502);
   seen.add(after);
  }
  throw problem('Meta returned too many pages to verify safely.',502);
 }
 const phones=await pages('phone_numbers','id');
 if(!phones.some(p=>String(p.id)===String(phoneId)))throw problem('The selected phone number does not belong to the configured WhatsApp Business Account.');
 const rows=await pages('message_templates','id,name,language,status,category,components');
 const templates=rows.map(describeTemplate).filter(Boolean).sort((a,b)=>a.name.localeCompare(b.name)||a.language.localeCompare(b.language));
 return {wabaId,templates};
}
export function selectVerifiedTemplate(result,id,fingerprint){
 const template=result.templates.find(t=>t.id===id);
 if(!template||!template.supported||template.fingerprint!==fingerprint)throw problem('The WhatsApp template changed, is no longer approved, or is unsupported. Refresh and submit it for approval again.',409);
 return template;
}
