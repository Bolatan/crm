import {createHash} from 'node:crypto';
import {facebookPageChoices} from '../services/facebookPublishing.js';

export const SOCIAL_CHANNELS=['facebook','instagram','linkedin','tiktok','whatsapp'];
export const PUBLISH_ROLES=['sales_head','telesales','telesales_supervisor','field_sales'];
const digest=value=>createHash('sha256').update(value).digest('hex');
export function destinations(connectors,env=process.env){
 const out=[];
 const add=(platform,connectorId,target,label,version)=>out.push({key:platform+':'+connectorId+':'+target,platform,connectorId,target,label,...(version?{version}:{})});
 const active=connectors.filter(c=>['connected','expiring'].includes(c.status));
 for(const page of facebookPageChoices(active))add('facebook','page',page.id,page.name+' ('+page.id+')');
 for(const c of active){
  const id=String(c._id),name=c.accountName||c.name||id;
  if(c.provider==='meta'){
   for(const p of c.pages||[])if(p.enabled&&p.instagramAccountId&&(p.pageAccessToken||c.accessToken))add('instagram',id,p.instagramAccountId,(p.instagramUsername||p.pageName||name)+' ('+p.instagramAccountId+')');
   const phone=c.config?.phoneNumberId||env.WHATSAPP_PHONE_NUMBER_ID;
   if(phone&&(env.WHATSAPP_ACCESS_TOKEN||c.accessToken))add('whatsapp',id,String(phone),name+' — phone ID '+phone);
  }
  if(c.provider==='linkedin'){
   const author=c.config?.marketing?.authorUrn||env.LINKEDIN_AUTHOR_URN;
   if(author&&c.accessToken)add('linkedin',id,author,name+' ('+author+')');
  }
 }
 if(env.TIKTOK_CONTENT_ACCESS_TOKEN)add('tiktok','environment','configured','Configured TikTok Content Posting account',digest(env.TIKTOK_CONTENT_ACCESS_TOKEN));
 return out;
}
export function sameDestination(saved,current){
 return !!current&&saved.key===current.key&&saved.platform===current.platform&&saved.connectorId===current.connectorId&&saved.target===current.target&&saved.version===current.version;
}
export function publicationStatus(platform,result){
 if(platform==='tiktok')return result?.publishId?'processing':'delivery_uncertain';
 if(platform==='whatsapp')return Array.isArray(result?.messageIds)&&result.messageIds.length>0&&result.messageIds.every(Boolean)?'accepted':'delivery_uncertain';
 return result?.id?'published':'delivery_uncertain';
}
