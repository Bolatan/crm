import Lead from '../models/Lead.js';
import { findDuplicate } from './duplicates.js';
export const MAX_ATTEMPTS = 5;
const safeKey = (name) => String(name).replace(/\./g, '_').replace(/^\$/, '_');
export async function fetchMetaLead(id) {
 const token=process.env.META_PAGE_ACCESS_TOKEN, version=process.env.META_GRAPH_VERSION;
 if(!token||!version) throw new Error('META_PAGE_ACCESS_TOKEN and META_GRAPH_VERSION must be set');
 const url=new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(id)}`);url.searchParams.set('access_token',token);
 const res=await fetch(url,{signal:AbortSignal.timeout(8000)});if(!res.ok){const body=await res.json().catch(()=>({}));throw new Error(`Graph API ${res.status}: ${body?.error?.message??'request failed'}`);}return res.json();
}
export function mapMetaLead(raw,hook={}) {
 const answers={};for(const f of raw.field_data??[])answers[safeKey(f.name)]=(f.values??[]).join(', ');
 const name=answers.full_name||[answers.first_name,answers.last_name].filter(Boolean).join(' ')||'Meta lead';
 const platform=raw.platform==='ig'?'instagram':'facebook';
 return {name,email:answers.email?.toLowerCase()||null,phone:answers.phone_number||null,company:answers.company_name||null,answers,
 source:platform,platform,platform_lead_id:String(raw.id),page_name:hook.page_id?String(hook.page_id):null,
 form_name:String(raw.form_id??hook.form_id??'')||null,ad_set:raw.adset_name??null,ad_name:raw.ad_name??null,
 submission_time:raw.created_time?new Date(raw.created_time):null,
 source_meta:{provider:'meta',pageId:hook.page_id?String(hook.page_id):null,formId:raw.form_id??hook.form_id??null,campaignId:raw.campaign_id,campaignName:raw.campaign_name,adsetId:raw.adset_id??hook.adgroup_id,adId:raw.ad_id??hook.ad_id}};
}
export async function processMetaEvent(event) {
 try {
  const raw=await fetchMetaLead(event.externalId), mapped=mapMetaLead(raw,event.payload);
  const filter={platform:mapped.platform,platform_lead_id:mapped.platform_lead_id};
  let lead=await Lead.findOne(filter).select('_id');
  if(!lead){const duplicate=await findDuplicate(mapped);try{lead=await Lead.create({...mapped,normalised_email:mapped.email,normalised_phone:mapped.phone,is_duplicate:Boolean(duplicate),duplicate_of:duplicate?._id??null});}catch(err){if(err?.code!==11000)throw err;lead=await Lead.findOne(filter).select('_id');}}
  event.status='processed';event.leadId=lead._id;event.error=undefined;event.processedAt=new Date();
 } catch(err){event.status='failed';event.error=String(err?.message??err).slice(0,500);}
 event.attempts+=1;await event.save();return event;
}
