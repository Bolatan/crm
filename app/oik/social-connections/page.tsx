'use client';
import {useCallback,useEffect,useState} from 'react';
import Link from 'next/link';
import {apiFetch} from '@/lib/api';

type Provider={provider:string;configured:boolean;callbackValid:boolean;redirectUri:string|null;redirectEnv:string};
type LeadForm={id:string;name:string;enabled:boolean;lastSyncedAt?:string|null;lastAttemptAt?:string|null;lastSyncError?:string|null;lastBackfillAt?:string|null;recoveryPending?:boolean;recoveryState?:string;recoveryAttemptCount?:number;recoveryLastError?:string|null;recoveryNextRetryAt?:string|null;recoveryBackfillAttemptAt?:string|null;recoveryBackfillAt?:string|null;recoveryInterestsRestored?:number};
type Page={id:string;name:string;enabled:boolean;instagramAccountId?:string;instagramUsername?:string;hasPageToken:boolean;subscribedWebhook?:boolean;webhookError?:boolean;forms?:LeadForm[]};
type Connection={id:string;provider:string;name:string;accountId:string;status:string;tokenExpiresAt:string|null;scopes:string[];hasRefreshToken:boolean;hasAccessToken:boolean;authorUrn:string;phoneNumberId:string;whatsappBusinessAccountId:string;webhookStatus?:string;lastPollAt?:string|null;lastWebhookAt?:string|null;lastUnmatchedWebhookAt?:string|null;leadQueue?:{pending:number;failed:number;deadLetter:number};pages:Page[]};
type Data={channels:Record<string,boolean>;providers:Provider[];connectors:Connection[];environment:{tiktokContentToken:boolean;whatsappToken:boolean;whatsappPhone:string|null;whatsappBusinessAccountId:string|null;linkedinAuthor:string|null}};
const names:Record<string,string>={meta:'Facebook, Instagram & WhatsApp (Meta)',linkedin:'LinkedIn',tiktok:'TikTok Business / Lead Ads','tiktok-content':'TikTok Content Posting OAuth'};
const envKeys:Record<string,string>={meta:'META_APP_ID, META_APP_SECRET, META_OAUTH_REDIRECT_URI',linkedin:'LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, LINKEDIN_REDIRECT_URI',tiktok:'TIKTOK_APP_ID, TIKTOK_APP_SECRET, TIKTOK_REDIRECT_URI','tiktok-content':'TIKTOK_CONTENT_CLIENT_KEY, TIKTOK_CONTENT_CLIENT_SECRET, TIKTOK_CONTENT_REDIRECT_URI'};
const primary='rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-50';
const secondary='rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:opacity-50';
const input='w-full rounded-lg border border-slate-300 px-3 py-2 text-sm';
const base='/backend/v1/oik/social-connections';
async function call(path='',method='GET',body?:unknown){
 const r=await apiFetch(base+path,{method,cache:'no-store',...(body!==undefined?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Request failed');return d;
}
export default function SocialConnections(){
 const [data,setData]=useState<Data|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const [recoveryProgress,setRecoveryProgress]=useState('');
 const [origin,setOrigin]=useState('');
 const [settings,setSettings]=useState<Record<string,string>>({});
 const [wabaSettings,setWabaSettings]=useState<Record<string,string>>({});
 const refresh=useCallback(async()=>{try{const d:Data=await call();setData(d);setWabaSettings(Object.fromEntries(d.connectors.map(c=>[c.id,c.whatsappBusinessAccountId||''])));setSettings(Object.fromEntries(d.connectors.map(c=>[c.id,c.provider==='meta'?c.phoneNumberId:c.authorUrn])));}catch(e){setError((e as Error).message);}},[]);
 useEffect(()=>{setOrigin(window.location.origin);const q=new URLSearchParams(window.location.search);const status=q.get('status');if(status==='connected')setMessage('OAuth account connected. Review the discovered destinations below.');else if(status==='denied')setError('Authorization was cancelled or denied.');else if(status==='failed')setError('OAuth could not verify the account or discover its assets. Check app configuration and authorize again.');if(status)window.history.replaceState(null,'',window.location.pathname);void refresh();},[refresh]);
 // Refresh recovery diagnostics without resetting unsaved account settings.
 const refreshRecovery=useCallback(async()=>{const d:Data=await call();setData(d);},[]);
 useEffect(()=>{if(busy)return;const timer=window.setInterval(()=>{void refreshRecovery().catch(()=>{});},30000);return()=>window.clearInterval(timer);},[busy,refreshRecovery]);
 const forms=data?.connectors.filter(c=>c.provider==='meta').flatMap(c=>c.pages.filter(p=>p.enabled).flatMap(p=>(p.forms||[]).filter(f=>f.enabled).map(f=>({c,p,f}))))||[];
 const pending=forms.filter(({f})=>f.recoveryPending!==false);
 const eligible=pending.filter(({c,p,f})=>['connected','expiring'].includes(c.status)&&p.hasPageToken&&f.recoveryState!=='running'&&f.recoveryState!=='blocked');
 const retryAll=async()=>{
  if(!eligible.length||!window.confirm('Retry '+eligible.length+' pending 90-day Meta backfills? Existing lead assignments and nonblank interests are preserved.'))return;
  setBusy(true);setError('');setMessage('');let completed=0,failed=0,skipped=0,restored=0,queued=0;
  try{
   for(let i=0;i<eligible.length;i++){
    const {c,p,f}=eligible[i];
    setRecoveryProgress('Retrying '+(i+1)+' of '+eligible.length+': '+f.name);
    try{const result=await call('/'+c.id+'/lead-sync','POST',{pageId:p.id,formId:f.id,days:90,recoveryOnly:true});
     restored+=result.interestUpdated||0;queued+=result.queued||0;
     if(result.skipped)skipped++;else if(result.recoveryCompleted&&!result.failed&&!result.incomplete)completed++;else failed++;
    }catch{failed++;}
    await refreshRecovery().catch(()=>{});
   }
   setMessage('Recovery attempts finished: '+completed+' completed, '+failed+' pending retry, '+skipped+' already completed; '+restored+' interests restored, '+queued+' queued.');
   if(failed)setError('Some forms remain pending. Review the recorded recovery reasons below.');
  }finally{setBusy(false);setRecoveryProgress('');await refreshRecovery().catch(()=>{});}
 };
 const recoverToday=async(c:Connection,page:Page)=>{
  const enabled=(page.forms||[]).filter(f=>f.enabled);
  if(!enabled.length||!window.confirm('Recover submissions since midnight WAT for '+enabled.length+' enabled form(s) on '+page.name+'? Existing leads are deduplicated.'))return;
  setBusy(true);setError('');setMessage('');
  let fetched=0,created=0,duplicates=0,queued=0,failed=0,failedForms=0;
  try{
   for(let i=0;i<enabled.length;i++){
    const f=enabled[i];setRecoveryProgress('Recovering today · '+(i+1)+' of '+enabled.length+' · '+f.name);
    try{
     const r=await call('/'+c.id+'/lead-sync','POST',{pageId:page.id,formId:f.id,today:true});
     fetched+=r.fetched||0;created+=r.created||0;duplicates+=r.duplicate||0;queued+=r.queued||0;failed+=r.failed||0;
     if(r.incomplete||r.failed)failedForms++;
    }catch{failedForms++;}
   }
   setMessage('Today’s recovery for '+page.name+': '+fetched+' fetched · '+created+' created · '+duplicates+' duplicates · '+queued+' queued · '+failed+' failed records.');
   if(failedForms)setError(failedForms+' form(s) did not complete. Review last sync errors, then retry.');
  }finally{setBusy(false);setRecoveryProgress('');await refreshRecovery().catch(()=>{});}
 };
 const run=async(fn:()=>Promise<unknown>,success:string)=>{setBusy(true);setError('');setMessage('');try{await fn();setMessage(success);await refresh();}catch(e){setError((e as Error).message);await refreshRecovery().catch(()=>{});}finally{setBusy(false);}};
 const connect=async(provider:string,id?:string)=>{setBusy(true);setError('');setMessage('');try{const d=await call('/'+provider+'/oauth/start','POST',id?{connectorId:id}:{});window.location.assign(d.url);}catch(e){setError((e as Error).message);setBusy(false);}};
 return <main className="min-h-screen bg-slate-50 text-slate-900"><div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-8">
 <div className="flex flex-wrap gap-4 text-sm"><Link href="/oik" className="text-emerald-800 underline">Back to OiK workspace</Link><Link href="/oik/social-publishing" className="text-emerald-800 underline">Social Media Publishing</Link></div>
 <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-semibold">Social Connections &amp; OAuth</h1><p className="text-sm text-slate-600">Connect, reconnect and configure approved business accounts. Access tokens stay on the server.</p></div><button className={secondary} disabled={busy} onClick={()=>{setError('');void refresh();}}>Refresh</button></header>
 {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{message&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
 {!data&&!error&&<p>Loading connections…</p>}
 {data&&forms.length>0&&<section className="rounded-xl border bg-white p-4 sm:p-6 space-y-3">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Meta interest recovery</h2><p className="text-sm text-slate-600">{forms.length-pending.length} of {forms.length} enabled forms recovered · {pending.length} pending · {eligible.length} available to retry</p></div><button className={primary} disabled={busy||!eligible.length} onClick={()=>void retryAll()}>Retry all pending backfills</button></div>
  <progress className="h-3 w-full accent-emerald-700" value={forms.length-pending.length} max={forms.length} aria-label="Interest recovery progress"/>
  <p className="text-xs text-slate-600">Daily scheduler: 1:00 AM WAT (up to three forms per run). Retry estimates are the next scheduled opportunity, not a guaranteed completion time.</p>
 </section>}
 {recoveryProgress&&<p role="status" className="rounded-lg border border-emerald-200 bg-white p-3 text-sm text-emerald-800">{recoveryProgress}</p>}
 {data&&<section className="rounded-xl border bg-white p-4 sm:p-6 space-y-3"><h2 className="font-semibold">Individual publishing channels</h2><p className="text-sm text-slate-600">Enable only the channels your organization uses. Disabled channels cannot be selected for new posts or dispatched from approved or scheduled posts.</p><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{['facebook','instagram','tiktok','whatsapp','linkedin'].map(channel=><label key={channel} className="flex justify-between items-center gap-2 rounded-lg border p-3 text-sm"><span className="capitalize">{channel}</span><span className="flex gap-2 items-center"><span className="text-xs text-slate-500">{data.channels[channel]?'Enabled':'Disabled'}</span><input type="checkbox" checked={data.channels[channel]===true} disabled={busy} onChange={e=>{const enabled=e.target.checked;if(!enabled&&!window.confirm('Disable this channel? Existing approved and scheduled posts will be blocked from dispatch.'))return;void run(()=>call('/channels/'+channel,'PATCH',{enabled}),'Channel configuration updated.');}}/></span></label>)}</div></section>}
 {data?.providers.map(p=><section key={p.provider} className="rounded-xl border bg-white p-4 sm:p-6 space-y-4">
 <div className="flex flex-wrap gap-3 items-center justify-between"><div><h2 className="font-semibold">{names[p.provider]||p.provider}</h2><p className="text-xs text-slate-600">{p.configured&&p.callbackValid?'OAuth configured':'OAuth setup required'}</p></div><button className={primary} disabled={busy||!p.configured||!p.callbackValid} onClick={()=>void connect(p.provider)}>Connect account</button></div>
 <details className="rounded-lg border p-3 text-sm"><summary className="cursor-pointer font-medium">OAuth app configuration</summary><p className="mt-2 text-slate-600">Configure these server-only environment variables in Vercel: <span className="break-all font-mono">{envKeys[p.provider]}</span></p><p className="mt-2">Registered redirect URI ({p.redirectEnv}):</p><code className="block break-all rounded bg-slate-50 p-2 text-xs">{p.redirectUri||origin+'/backend/v1/connectors/'+p.provider+'/oauth/callback'}</code>{!p.callbackValid&&<p className="mt-2 text-xs text-amber-800">Use the HTTPS CRM host and the supported exact callback path; register the same URI in the provider developer portal.</p>}
 {p.provider==='linkedin'&&<p className="mt-2 text-xs text-slate-600">For publishing, the app must be approved for the applicable member or organization posting permission. Configure LINKEDIN_OAUTH_SCOPES and reconnect; recorded scopes do not prove publishing permission.</p>}
 </details>
 {p.provider==='tiktok'&&<p className="text-xs text-slate-600">This OAuth connection authorizes TikTok Business advertiser assets, not creator video publishing.</p>}
 {p.provider==='tiktok-content'&&<p className="rounded bg-amber-50 p-3 text-xs text-amber-900">This connects and refreshes Login Kit creator tokens. Newly connected creator accounts are not activated for Direct Post until the required creator privacy choices and explicit posting consent flow are implemented. Existing deployment token: {data.environment.tiktokContentToken?'configured':'not configured'}.</p>}
 {data.connectors.filter(c=>c.provider===p.provider).length===0&&<p className="text-sm text-slate-500">No accounts connected.</p>}
 {data.connectors.filter(c=>c.provider===p.provider).map(c=><article key={c.id} className="space-y-3 rounded-lg border p-4">
 <div className="flex flex-wrap gap-3 justify-between"><div><h3 className="font-medium">{c.name}</h3><p className="break-all text-xs text-slate-600">{c.accountId}</p></div><span className="rounded bg-slate-100 px-2 py-1 text-xs self-start">{c.status}</span></div>
 <p className="text-xs text-slate-600">Token expiry: {c.tokenExpiresAt?new Date(c.tokenExpiresAt).toLocaleString():'Not reported'} · Access token: {c.hasAccessToken?'stored':'not stored'} · Refresh token: {c.hasRefreshToken?'stored':'not stored'}</p>
 {c.scopes.length>0&&<p className="break-words text-xs text-slate-600">Recorded scopes: {c.scopes.join(', ')}</p>}
 {c.provider==='meta'&&<div className="space-y-3"><h4 className="text-sm font-medium">Discovered Pages and Instagram accounts</h4>{c.pages.length===0&&<p className="text-xs text-slate-600">Connect a Meta account that manages the desired Pages.</p>}{c.pages.map(page=><div key={page.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm"><div>{page.name||page.id}<p className="text-xs text-slate-600">Page {page.id} · {page.instagramUsername?'@'+page.instagramUsername:page.instagramAccountId||'No Instagram account'} · {page.hasPageToken?'Page token stored':'No Page token'}</p></div><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={page.enabled} disabled={busy} onChange={e=>void run(()=>call('/'+c.id+'/settings','PATCH',{pageId:page.id,enabled:e.target.checked}),'Page availability updated.')}/>Enabled</label></div>)}
 <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void run(()=>call('/'+c.id+'/settings','PATCH',{phoneNumberId:settings[c.id]||'',whatsappBusinessAccountId:wabaSettings[c.id]||''}),'WhatsApp account settings saved.');}}><label className="flex-1 min-w-[180px] text-sm">WhatsApp Business phone number ID<input className={input} value={settings[c.id]??''} onChange={e=>setSettings(s=>({...s,[c.id]:e.target.value}))} placeholder={data.environment.whatsappPhone||'Phone number ID'}/></label><label className="flex-1 min-w-[180px] text-sm">WhatsApp Business Account ID (WABA)<input className={input} value={wabaSettings[c.id]??''} onChange={e=>setWabaSettings(s=>({...s,[c.id]:e.target.value}))} placeholder={data.environment.whatsappBusinessAccountId||'Business Account ID'}/></label><button className={secondary} disabled={busy}>Save</button></form><p className="text-xs text-slate-600">Existing server WhatsApp token: {data.environment.whatsappToken?'configured':'not configured; Meta OAuth token is used'}. Template discovery requires whatsapp_business_management; sending requires whatsapp_business_messaging.</p></div>}
 {['meta','linkedin'].includes(c.provider)&&<section className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
  <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="font-semibold text-sm">Advertising lead forms</h4><p className="text-xs text-slate-600">Webhook: {c.webhookStatus||'pending'} · Last poll: {c.lastPollAt?new Date(c.lastPollAt).toLocaleString():'Not polled'}</p></div><div className="flex flex-wrap gap-2"><button className={secondary} disabled={busy||!['connected','expiring'].includes(c.status)} onClick={()=>void run(()=>call('/'+c.id+'/lead-discover','POST',{}),'Advertising assets refreshed.')}>Discover forms</button><button className={secondary} disabled={busy||!['connected','expiring'].includes(c.status)} onClick={()=>void run(async()=>{const d=await call('/'+c.id+'/lead-register','POST',{});if(d.failed)throw Error(d.subscribed+' subscriptions confirmed; '+d.failed+' failed. Verify app webhook and permissions.');if(d.remaining)throw Error(d.subscribed+' subscriptions confirmed; '+d.remaining+' remain in this batch. Register again.');if(!d.subscribed)throw Error('No enabled discovered forms to register.');},'Lead webhook subscriptions confirmed.')}>Register webhooks</button></div></div>
  <div className="rounded-lg border bg-white p-3 text-xs space-y-2">
   <p>Last signed lead webhook: {c.lastWebhookAt?new Date(c.lastWebhookAt).toLocaleString():'Not recorded yet'}</p>
   {c.lastUnmatchedWebhookAt&&<p className="text-amber-800">Last unmatched webhook: {new Date(c.lastUnmatchedWebhookAt).toLocaleString()} · Check newly created or disabled forms via Discover forms. Unapproved form submissions are not imported.</p>}
   {c.leadQueue&&<div className="flex flex-wrap items-center gap-3"><span>Pending/retryable: <b>{c.leadQueue.pending}</b></span><span>Failed: <b>{c.leadQueue.failed}</b></span><span className={c.leadQueue.deadLetter?'text-red-700':''}>Needs review: <b>{c.leadQueue.deadLetter}</b></span><button className={secondary} disabled={busy||!c.leadQueue.pending||!['connected','expiring'].includes(c.status)} onClick={()=>void run(async()=>{const r=await call('/'+c.id+'/lead-retry','POST',{});if(r.failed)throw Error(r.created+' created · '+r.failed+' failed · '+r.queued+' remain queued.');window.alert(r.picked+' due events checked · '+r.created+' created · '+r.duplicate+' duplicates · '+r.queued+' still queued.');},'Queued lead retry completed.')}>Retry queued leads</button></div>}
   <p className="text-slate-500">Failed includes retryable and exhausted events. &quot;Needs review&quot; means automatic retries have been exhausted. Daily polling remains a fallback.</p>
  </div>
  <p className="text-xs text-slate-600">Enabled forms are imported from verified webhooks as quickly as possible. Submissions begin without promotional consent. Use today’s recovery to recheck a Page since midnight WAT. The 90-day interest backfill is separate.</p>
  {c.pages.length===0&&<p className="text-sm text-slate-500">No advertising assets discovered.</p>}
  {c.pages.map(page=><div key={page.id} className="space-y-2 border-t border-emerald-100 pt-2"><p className="text-sm font-medium">{page.name||page.id} <span className="text-xs font-normal text-slate-600">· {page.subscribedWebhook?'Subscribed':page.webhookError?'Registration failed':'Not subscribed'}{!page.enabled?' · Disabled asset':''}</span></p>
  {page.enabled&&Boolean(page.forms?.some(f=>f.enabled))&&<button className={secondary} disabled={busy||!['connected','expiring'].includes(c.status)||(c.provider==='meta'&&!page.hasPageToken)} onClick={()=>void recoverToday(c,page)}>Recover today&apos;s leads</button>}
  {!page.forms?.length&&<p className="text-xs text-slate-600">No lead forms discovered.</p>}
  {(page.forms||[]).map(form=><div key={form.id} className="rounded-lg border bg-white p-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-medium">{form.name||form.id}</p><p className="text-xs text-slate-600">Last sync: {form.lastSyncedAt?new Date(form.lastSyncedAt).toLocaleString():'Not synced'} · Backfill: {form.lastBackfillAt?new Date(form.lastBackfillAt).toLocaleDateString():'None'}</p>{form.lastSyncError&&<p className="text-xs text-red-700">Last sync error: {form.lastSyncError}</p>} {c.provider==='meta'&&<div className="mt-1 space-y-1 text-xs text-slate-600"><p>Interest recovery: {!form.enabled||!page.enabled?'Disabled — not scheduled':form.recoveryPending===false?'Backfill fetched / queued'+(form.recoveryBackfillAt?' '+new Date(form.recoveryBackfillAt).toLocaleDateString():'')+' · '+(form.recoveryInterestsRestored||0)+' interests restored':form.recoveryState==='running'?'Recovery in progress':form.recoveryState==='blocked'?'Pending — reconnect account or restore Page token':form.recoveryBackfillAttemptAt?'Pending completion / retry':'Pending automatic backfill'}</p><p>Recorded attempts: {form.recoveryAttemptCount||0}{form.recoveryBackfillAttemptAt?' · Last attempt: '+new Date(form.recoveryBackfillAttemptAt).toLocaleString():''}</p>{form.recoveryLastError&&<p className="text-red-700">Reason: {form.recoveryLastError}</p>}{form.recoveryNextRetryAt&&<p>Next scheduled opportunity: {new Date(form.recoveryNextRetryAt).toLocaleString('en-NG',{timeZone:'Africa/Lagos'})} WAT</p>}</div>}</div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.enabled} disabled={busy} onChange={ev=>void run(()=>call('/'+c.id+'/lead-form','PATCH',{pageId:page.id,formId:form.id,enabled:ev.target.checked}),'Form setting updated.')}/>Import enabled</label></div>
  <div className="mt-2 flex flex-wrap gap-2">{[0,90].map(days=><button key={days} type="button" className={secondary} disabled={busy||!form.enabled||!page.enabled||!['connected','expiring'].includes(c.status)} onClick={()=>{if(days&&!window.confirm('Backfill up to 90 days of submissions for this form?'))return;void run(async()=>{const data=await call('/'+c.id+'/lead-sync','POST',{pageId:page.id,formId:form.id,days});const msg='Fetched '+data.fetched+' · created '+data.created+' · duplicates '+data.duplicate+' · interests restored '+(data.interestUpdated||0)+' · queued '+(data.queued||0)+' · failed '+data.failed;if(data.incomplete||data.failed)throw Error(msg+'; sync incomplete, retry or wait for the scheduler.');window.alert(msg);},'Lead form sync completed.');}}>{days?'90-day backfill':'Sync now'}</button>)}</div></div>)}</div>)}
 </section>}
 {c.provider==='linkedin'&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void run(()=>call('/'+c.id+'/settings','PATCH',{authorUrn:settings[c.id]||''}),'LinkedIn author saved.');}}><label className="flex-1 min-w-[180px] text-sm">LinkedIn publishing author URN<input className={input} value={settings[c.id]??''} onChange={e=>setSettings(s=>({...s,[c.id]:e.target.value}))} placeholder={data.environment.linkedinAuthor||'urn:li:organization:123456'}/></label><button className={secondary} disabled={busy}>Save</button></form>}
 <div className="flex flex-wrap gap-2"><button className={secondary} disabled={busy||!p.configured||!p.callbackValid} onClick={()=>void connect(c.provider,c.id)}>Reconnect</button>{c.provider==='tiktok-content'&&c.hasRefreshToken&&c.status!=='disconnected'&&<button className={secondary} disabled={busy||!p.configured} onClick={()=>void run(()=>call('/'+c.id+'/refresh','POST',{}),'Creator access token refreshed.')}>Refresh token</button>}{c.status!=='disconnected'&&<button className={secondary+' text-red-700'} disabled={busy} onClick={()=>{if(window.confirm('Disconnect locally? Stored credentials will be removed and approved posts using this connection can no longer send. Provider permissions are not remotely revoked.'))void run(()=>call('/'+c.id+'/disconnect','POST',{}),'Account disconnected locally.');}}>Disconnect</button>}</div>
 </article>)}
 </section>)}
 <p className="text-xs text-slate-500">Disconnecting locally does not revoke authorization on provider websites. OAuth app secrets are managed in Vercel and are never sent to this interface. Publishing still requires separate compliance approval and sales authorization.</p>
 </div></main>;
}

