export const LEAD_PROVIDERS=['meta','linkedin'];
export const usableConnection=(c,now=new Date())=>Boolean(c&&LEAD_PROVIDERS.includes(c.provider)&&['connected','expiring'].includes(c.status)&&c.accessToken&&(!c.tokenExpiresAt||new Date(c.tokenExpiresAt)>now));
export const providerId=v=>typeof v==='string'&&/^[A-Za-z0-9:_-]{1,180}$/.test(v);
export function selectedLeadForm(connector,pageId,formId,now=new Date()){
 if(!usableConnection(connector,now)||!providerId(pageId)||!providerId(formId))return null;
 const page=connector.pages?.find(p=>String(p.pageId)===pageId&&p.enabled===true);
 const form=page?.forms?.find(f=>String(f.formId)===formId&&f.enabled===true);
 if(!form||connector.provider==='meta'&&!page.pageAccessToken)return null;
 return {page,form};
}
// Increment the version for a future intentional recovery migration, not each deployment.
export const META_INTEREST_RECOVERY_VERSION=2;
export const needsMetaInterestRecovery=(connector,form)=>connector.provider==='meta'&&(form.recoveryBackfillVersion||0)<META_INTEREST_RECOVERY_VERSION;
// First pull newly discovered forms using their incremental startup window.
export const scheduledLeadSyncDays=(connector,form)=>form.autoDiscoveredAt&&!form.lastSyncedAt?0:needsMetaInterestRecovery(connector,form)?90:0;
export function recoveryBackfillCheckpoint(connector,form,days,result,now){
 if(days!==90||!needsMetaInterestRecovery(connector,form)||result.failed!==0||result.incomplete)return {};
 return {recoveryBackfillVersion:META_INTEREST_RECOVERY_VERSION,recoveryBackfillAt:now,recoveryInterestsRestored:(form.recoveryInterestsRestored||0)+(result.interestUpdated||0)};
}
// Public diagnostics must never include provider response bodies, tokens or lead data.
export function recoveryFailureReason(error){
 const message=String(error?.message||'');
 if(error?.name==='TimeoutError'||error?.name==='AbortError')return 'Provider request timed out';
 if(/pagination limit/i.test(message))return 'Meta pagination limit reached; historical retrieval incomplete';
 if(/No access token/i.test(message))return 'Missing Meta access token';
 if(/LEAD_FORM_NOT_ENABLED|not enabled|disconnected/i.test(message))return 'Form disabled or connection changed';
 if(/Graph (?:poll|API) 429/.test(message)||[4,17,32,613].includes(error?.providerCode))return 'Meta API rate limit reached';
 if(error?.providerCode===190||/Graph (?:poll|API) 401/.test(message))return 'Meta access token rejected or expired';
 if([10,200,294].includes(error?.providerCode)||/Graph (?:poll|API) 403/.test(message))return 'Meta lead access permission denied';
 if(/Graph (?:poll|API) 5\d\d/.test(message))return 'Meta API service error';
 const http=message.match(/^Graph (?:poll|API) (\d{3}):/);
 if(http)return 'Meta API rejected the request (HTTP '+http[1]+')'+(Number.isInteger(error?.providerCode)?'; provider code '+error.providerCode:'');
 if(/Meta lead response incomplete/.test(message))return 'Meta returned an incomplete lead response';
 if(error?.name==='TypeError'&&/fetch failed/i.test(message))return 'Provider network request failed';
 return 'Lead recovery processing failed; inspect server logs';
}
export function recoveryStatus(connector,page,form,now=new Date()){
 const pending=needsMetaInterestRecovery(connector,form);
 const eligible=Boolean(selectedLeadForm(connector,String(page.pageId),String(form.formId),now));
 const attempt=form.recoveryBackfillAttemptAt?new Date(form.recoveryBackfillAttemptAt):null;
 const running=pending&&form.recoveryAttemptState==='running'&&attempt&&+now-+attempt<120000;
 const state=!page.enabled||!form.enabled?'disabled':!pending?'complete':!eligible?'blocked':running?'running':form.recoveryAttemptState==='pending'?'pending':attempt?'retry':'pending';
 // Checked against vercel.json: production poll is daily at 00:00 UTC (01:00 WAT).
 const next=new Date(now);next.setUTCHours(0,0,0,0);next.setUTCDate(next.getUTCDate()+1);
 return {recoveryPending:pending,recoveryState:state,recoveryAttemptCount:form.recoveryAttemptCount||0,
  recoveryLastError:state==='retry'?(form.recoveryLastError||(form.recoveryAttemptState==='running'?'Attempt ended without a completion record (possible timeout)':'Previous attempt did not record a failure reason')):null,
  recoveryNextRetryAt:eligible&&pending?next:null};
}
export function dueLeadForms(connectors,now){
 return connectors.filter(c=>usableConnection(c,now)).flatMap(c=>c.pages.flatMap(p=>p.forms.filter(f=>selectedLeadForm(c,p.pageId,f.formId,now)&&(!f.syncLeaseUntil||+new Date(f.syncLeaseUntil)<=+now)&&(!f.lastAttemptAt||+now-+new Date(f.lastAttemptAt)>=c.pollIntervalMinutes*60000)).map(f=>({c,p,f})))).sort((a,b)=>Number(Boolean(b.f.autoDiscoveredAt&&!b.f.lastSyncedAt))-Number(Boolean(a.f.autoDiscoveredAt&&!a.f.lastSyncedAt))||(+new Date(a.f.lastAttemptAt||0))-(+new Date(b.f.lastAttemptAt||0)));
}
const txt=(v,max=500)=>typeof v==='string'?v.trim().slice(0,max):v==null?null:String(v).slice(0,max);
function safeFields(value){
 if(!value||typeof value!=='object'||Array.isArray(value))return {};
 const result={};
 for(const [k,v] of Object.entries(value).slice(0,100)){
  if(!/^[A-Za-z0-9_ -]{1,100}$/.test(k)||['__proto__','constructor','prototype'].includes(k))continue;
  if(['string','number','boolean'].includes(typeof v))result[k]=typeof v==='string'?v.slice(0,4000):v;
 }
 return result;
}
// Meta custom questions may have long keys, underscores, punctuation and varied wording.
const questionKey=key=>String(key).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const nonempty=v=>typeof v==='string'&&v.trim().length>0;
function interestQuestion(key){
 const q=questionKey(key);
 if(/\b(consent|agree|permission|marketing|privacy|terms|contact|budget|price|interest rate|phone|email|id)\b/.test(q))return false;
 return /\b(interest|interested|interests)\b/.test(q)
  || /^(property|estate|project|property title|property type|estate name|project name|preferred property|preferred estate|preferred location|desired property|unit type)$/.test(q)
  || (/\b(propert(?:y|ies)|estates?|projects?|houses?|apartments?|land|units?)\b/.test(q)&&/\b(which|what|preferred|prefer|select|choose|looking|want|type|name|location)\b/.test(q));
}
// Meta choice values often use underscores instead of spaces. Keep the original answers intact.
const readableMetaInterest=value=>txt(typeof value==='string'?value.replace(/[ \t]*_+[ \t_]*/g,' '):value,1000);
export function metaLeadInterest(mapped){
 const explicit=mapped.custom_fields?.interest;
 if(nonempty(explicit)){
  const readable=readableMetaInterest(explicit);
  if(nonempty(readable))return readable;
 }
 const values=[];
 for(const fields of [mapped.answers,mapped.custom_fields]){
  for(const [key,value] of Object.entries(fields||{}).slice(0,100)){
   if(!interestQuestion(key)||!nonempty(value))continue;
   const answer=readableMetaInterest(value);
   if(!nonempty(answer)||/^(yes|no|true|false|n\/a|none)$/i.test(answer))continue;
   if(!values.includes(answer))values.push(answer);
  }
 }
 return values.length?txt(values.join('; '),1000):readableMetaInterest(mapped.message);
}
// Match only a verified Meta submission and fill a blank field; never overwrite staff notes.
export function metaInterestRepair(identity,interest,leadId){
 if(!leadId||!nonempty(interest)||!providerId(identity.id)||!providerId(identity.pageId)||!providerId(identity.formId))return null;
 return {updateOne:{filter:{_id:leadId,platform:{$in:['facebook','instagram']},platform_lead_id:identity.id,page_id:identity.pageId,form_id:identity.formId,deletedAt:null,custom_fields:{$type:'object'},$or:[{'custom_fields.interest':null},{'custom_fields.interest':/^\s*$/}]},update:{$set:{'custom_fields.interest':txt(interest,1000)}}}};
}
export function controlledLeadFields(mapped,provider,id,page,form,now=new Date()){
 if(!LEAD_PROVIDERS.includes(provider)||!providerId(id))throw Error('Invalid provider lead identity');
 const source=provider==='linkedin'?'linkedin':mapped.platform==='instagram'?'instagram':'facebook';
 const answers=safeFields(mapped.answers),custom=safeFields(mapped.custom_fields);
 // Never accept mapped workflow, owner, status, notes or consent controls.
 delete custom.nextAction;delete custom.nextActionDate;delete custom.nextActionTime;
 const interest=provider==='meta'?metaLeadInterest(mapped):txt(custom.interest||mapped.message||answers.interest||answers.property_title,1000);
 const data={name:txt(mapped.name,200)||'Social enquiry',email:txt(mapped.email,320),phone:txt(mapped.phone,80),company:txt(mapped.company,200),message:txt(mapped.message,5000),source,platform:source,platform_lead_id:id,page_id:String(page.pageId),page_name:txt(page.pageName,200),form_id:String(form.formId),form_name:txt(form.formName,200),answers,custom_fields:{...custom,...(interest?{interest}:{})},status:'new',consent_marketing:false,consent_email:false,owner:null};
 for(const k of ['campaign_id','campaign','adset_id','ad_set','ad_id','ad_name','utm_source','utm_medium','utm_campaign','utm_content','utm_term'])if(mapped[k]!=null)data[k]=txt(mapped[k]);
 const submitted=mapped.submission_time?new Date(mapped.submission_time):null;data.submission_time=submitted&&Number.isFinite(+submitted)&&+submitted>0&&submitted<=now?submitted:null;
 return data;
}
export function leadEventIdentity(provider,item){
 const id=provider==='linkedin'?item.payload?.linkedinResponseId||item.externalId?.split('@')[0]:item.externalId;
 const pageId=String(item.pageId||''),formId=String(item.formId||'');
 if(!LEAD_PROVIDERS.includes(provider)||!providerId(id)||!providerId(pageId)||!providerId(formId))return null;
 return {id,pageId,formId};
}

