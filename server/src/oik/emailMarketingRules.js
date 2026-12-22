import {createHmac,timingSafeEqual} from 'node:crypto';
export const MAX_CAMPAIGN_RECIPIENTS=2000;
export const MAX_SCAN=10000;
const own=(o,k)=>Object.hasOwn(o,k);
const fail=message=>{throw Error(message);};
const obj=(v,keys)=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Invalid email marketing settings');return v;};
const text=(v,max,required=false)=>{if(v===undefined&&!required)return '';if(typeof v!=='string'||v.length>max||required&&!v.trim())fail('Enter valid campaign text');return v.trim();};
const https=(v)=>{if(!v)return '';if(typeof v!=='string'||v.length>2000)fail('Enter a valid HTTPS URL');let u;try{u=new URL(v);}catch{fail('Enter a valid HTTPS URL');}if(u.protocol!=='https:'||u.username||u.password)fail('Only HTTPS URLs without credentials are allowed');return u.toString();};
export const objectId=v=>typeof v==='string'&&/^[a-f0-9]{24}$/i.test(v);
export function marketingEmail(v){
 if(typeof v!=='string')return null;
 const email=v.trim().toLowerCase();
 const match=/^([a-z0-9.!#$%&'*+/=?^_`{|}~-]+)@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)$/.exec(email);
 return email.length<=254&&match&&match[1].length<=64&&!match[1].startsWith('.')&&!match[1].endsWith('.')&&!match[1].includes('..')?email:null;
}
export function emailContent(value){
 const c=obj(value,['subject','heading','body','propertyDetails','imageUrl','ctaLabel','ctaUrl']);
 const subject=text(c.subject,180,true);
 if(/[\r\n\u0000]/.test(subject))fail('Subject must be one line');
 const ctaLabel=text(c.ctaLabel,80),ctaUrl=https(c.ctaUrl);
 if(Boolean(ctaLabel)!==Boolean(ctaUrl))fail('Provide both the button label and HTTPS destination');
 return {subject,heading:text(c.heading,180),body:text(c.body,10000,true),propertyDetails:text(c.propertyDetails,3000),imageUrl:https(c.imageUrl),ctaLabel,ctaUrl};
}
const SOURCES=['facebook','instagram','tiktok','google','website','manual','linkedin','whatsapp','messenger','x','snapchat','pinterest','generic'];
const STATUSES=['new','contacted','qualified','nurturing','disqualified','converted','won','lost'];
export function audienceInput(value){
 const a=obj(value,['all','estate','interest','source','status','location','ownerId']);
 const result={all:a.all===true,estate:text(a.estate,200),interest:text(a.interest,200),source:text(a.source,40),status:text(a.status,40),location:text(a.location,200),ownerId:text(a.ownerId,24)};
 if(result.source&&!SOURCES.includes(result.source)||result.status&&!STATUSES.includes(result.status)||result.ownerId&&!objectId(result.ownerId))fail('Invalid audience filter');
 const filtered=Object.entries(result).some(([k,v])=>k!=='all'&&v);
 if(result.all&&filtered||!result.all&&!filtered)fail('Select filters or explicitly select all opted-in leads');
 return result;
}
export const regex=v=>new RegExp(v.replace(/[.*+?^$${}()|[\]\\]/g,'\\$&'),'i');
export function audienceFilter(a){
 const filters=[{deletedAt:null,consent_marketing:true,consent_email:true,'emailMarketingConsent.email':{$type:'string'},'emailMarketingConsent.evidence':{$type:'string'}}];
 if(a.source)filters.push({source:a.source});if(a.status)filters.push({status:a.status});if(a.ownerId)filters.push({owner:a.ownerId});
 if(a.estate)filters.push({$or:['custom_fields.estateName','custom_fields.estate','custom_fields.estateId','custom_fields.property_title','custom_fields.property_id','answers.property_title','answers.estate','custom_fields.interest'].map(k=>({[k]:regex(a.estate)}))});
 if(a.interest)filters.push({$or:['custom_fields.interest','custom_fields.property_title','answers.property_title','message'].map(k=>({[k]:regex(a.interest)}))});
 if(a.location)filters.push({$or:['country','territory','custom_fields.location','custom_fields.state','answers.location','answers.state'].map(k=>({[k]:regex(a.location)}))});
 return {$and:filters};
}
export function campaignInput(body){
 const b=obj(body,['name','content','audience','category','estateId']);
 if(!['property_advertisement','general'].includes(b.category)||b.category==='property_advertisement'&&!objectId(b.estateId)||b.category==='general'&&b.estateId)fail('Choose a property campaign with a linked estate, or general marketing without property claims');
 return {category:b.category,estateId:b.estateId||null,name:text(b.name,160,true),content:emailContent(b.content),audience:audienceInput(b.audience)};
}
export function templateInput(body){
 const b=obj(body,['name','content']);return {name:text(b.name,160,true),content:emailContent(b.content)};
}
export function consentInput(body,now=new Date()){
 const b=obj(body,['optIn','confirm','evidence','consentedAt']);
 if(b.confirm!==true||typeof b.optIn!=='boolean')fail('Confirm the recorded marketing email preference');
 const evidence=text(b.evidence,2000,true);
 if(!b.optIn)return {optIn:false,evidence};
 const consentedAt=new Date(b.consentedAt);
 if(typeof b.consentedAt!=='string'||!Number.isFinite(+consentedAt)||consentedAt>now)fail('Enter the actual opt-in date, not a future date');
 return {optIn:true,evidence,consentedAt};
}
export function eligibleLead(lead,now=new Date()){
 const email=marketingEmail(lead?.email),c=lead?.emailMarketingConsent;
 if(!email||lead.deletedAt||lead.consent_marketing!==true||lead.consent_email!==true||c?.email!==email||typeof c?.evidence!=='string'||!c.evidence.trim()||!c.consentedAt||!Number.isFinite(+new Date(c.consentedAt))||new Date(c.consentedAt)>now)return null;
 return email;
}
export function eligibleRecipients(leads,suppressed,now=new Date()){
 const seen=new Set(),out=[];
 for(const lead of leads){const email=eligibleLead(lead,now);if(!email||suppressed.has(email)||seen.has(email))continue;seen.add(email);out.push({leadId:String(lead._id),email});}return out;
}
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const plain=v=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,500);
const personalise=(v,lead)=>v.replace(/\{\{\s*(name|interest|estate)\s*\}\}/g,(_,k)=>plain(k==='name'?lead.name||'there':k==='interest'?lead.custom_fields?.interest||'your property enquiry':lead.custom_fields?.estateName||lead.custom_fields?.property_title||'our properties'));
export function renderMarketingMail(content,lead,unsubscribeUrl,company='OiK Investments'){
 const fill=v=>personalise(v,lead);
 const lines=v=>esc(fill(v)).replace(/\n/g,'<br>');
 const subject=fill(content.subject).replace(/[\r\n\u0000]/g,' ').slice(0,250);
 const heading=fill(content.heading),body=fill(content.body),property=fill(content.propertyDetails),cta=fill(content.ctaLabel);
 const html='<div style="max-width:600px;margin:auto;font-family:Arial,sans-serif;color:#17252c"><p style="font-weight:bold">'+esc(company)+'</p>'+(heading?'<h1>'+esc(heading)+'</h1>':'')+(content.imageUrl?'<img src="'+esc(content.imageUrl)+'" alt="Property image" width="560" style="max-width:100%;height:auto;border-radius:8px">':'')+'<p style="line-height:1.6">'+lines(content.body)+'</p>'+(property?'<p style="line-height:1.6;background:#f2f6f4;padding:14px">'+lines(content.propertyDetails)+'</p>':'')+(content.ctaUrl?'<p><a style="background:#16654a;color:#fff;padding:12px 18px;text-decoration:none;border-radius:5px" href="'+esc(content.ctaUrl)+'">'+esc(cta)+'</a></p>':'')+'<hr><p style="font-size:12px;color:#54616a">You received this promotional email because your marketing email opt-in was recorded. <a href="'+esc(unsubscribeUrl)+'">Unsubscribe</a>.</p></div>';
 const textBody=[company,heading,body,property,content.ctaUrl?cta+': '+content.ctaUrl:'','Unsubscribe from promotional emails: '+unsubscribeUrl].filter(Boolean).join('\n\n');
 return {subject,text:textBody,html};
}
const mac=(id,key)=>createHmac('sha256',key).update('oik-marketing-unsubscribe:'+id).digest('base64url');
export function unsubscribeToken(id,key){
 if(!objectId(id)||typeof key!=='string'||key.length<32)fail('Unsubscribe link signing is not configured');
 return id+'.'+mac(id,key);
}
export function verifyUnsubscribeToken(token,key){
 if(typeof token!=='string'||typeof key!=='string'||key.length<32)return null;
 const [id,sig,...rest]=token.split('.');
 if(rest.length||!objectId(id)||!sig||!/^[A-Za-z0-9_-]{43}$/.test(sig))return null;
 const a=Buffer.from(sig),b=Buffer.from(mac(id,key));return a.length===b.length&&timingSafeEqual(a,b)?id:null;
}
export function classifySmtpError(e){
 const status=Number(e?.responseCode),code=String(e?.code||'');
 if(code==='EENVELOPE'&&status>=500&&status<600&&String(e.command||'').toUpperCase().startsWith('RCPT'))return {status:'bounced',code:'SMTP_RECIPIENT_REJECTED',hard:true};
 const safe=['EAUTH','ECONNECTION','ETIMEDOUT','ESOCKET','EENVELOPE','EMESSAGE','EPROTO','ENOTFOUND','ECONNREFUSED','ECONNRESET','SMTP_TIMEOUT','SMTP_REJECTED'].includes(code)?code:'DELIVERY_ERROR';
 return {status:'failed',code:safe,hard:false};
}
export function campaignSchedule(body,now=new Date()){
 const b=obj(body,['when','scheduledAt','confirm']);
 if(b.confirm!==true||!['now','schedule'].includes(b.when))fail('Confirm campaign delivery');
 if(b.when==='now')return now;
 const date=new Date(b.scheduledAt);if(typeof b.scheduledAt!=='string'||!Number.isFinite(+date)||date<=now)fail('Choose a future schedule date');
 return date;
}
