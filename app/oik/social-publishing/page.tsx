'use client';

import {useCallback,useEffect,useState} from 'react';
import Link from 'next/link';
import {apiFetch} from '@/lib/api';

type Destination={key:string;platform:string;label:string};
type ContentCategory={id:string;label:string;requiresEstate:boolean};
type WhatsAppTemplate={id:string;name:string;language:string;category:string;status:string;preview:string;supported:boolean;reason:string;fingerprint:string};
type Entry={id:string;title:string;status:string;details:{channel:string;content:string;reviewAuthority?:string;estateId?:string;unitId?:string;mediaReference?:string;approvalReference?:string;socialPublication:{publisherAuthority?:string;category?:string;destination:Destination;mediaType:string;mediaAsset?:{storage?:string;assetId:string};mediaAssets?:{storage?:string;assetId:string}[];scheduledAt?:string;whatsapp?:{recipients:string[];templateName:string;language?:string;templateFingerprint?:string;template?:WhatsAppTemplate};result?:Record<string,unknown>;message?:string}}};
type MediaAsset={assetId:string;previewUrl:string;fileName:string};
const galleryLimit=10;
const previewPath=(id:string)=>'/backend/v1/oik/social-publishing/media/'+id+'/preview';
type Data={mediaUploadEnabled?:boolean;role?:string;assignedRoles?:string[];contentCategories:ContentCategory[];channels?:Record<string,boolean>;records:Entry[];destinations:Destination[];canSubmit:boolean;canReview:boolean;canPublish:boolean;canManageConnections?:boolean};
type Estate={id:string;title:string;details?:{estateId?:string;titleLocked?:boolean;titleOverrideActive?:boolean}};
const base='/backend/v1/oik';
const mediaChoices=(platform?:string)=>platform==='facebook'?['none','image','video']:platform==='instagram'?['image','video']:platform==='tiktok'?['video']:['none'];
function MediaPreview({url,type}:{url:string;type:string}){
 const uploaded=/^\/backend\/v1\/oik\/social-publishing\/media\/[a-f0-9-]{36}\/preview$/i.test(url);
 if(!uploaded){let parsed:URL;try{parsed=new URL(url);}catch{return null;}if(parsed.protocol!=='https:'||parsed.username||parsed.password)return null;}
 return <div className="space-y-2">
  {uploaded&&type==='image'&&<img src={url} alt="Social post image preview" className="max-h-64 max-w-full rounded-lg border object-contain" referrerPolicy="no-referrer"/>}
  {uploaded&&type==='video'&&<video src={url} controls preload="metadata" className="max-h-64 w-full max-w-lg rounded-lg border bg-black"/>}
  <a href={url} target="_blank" rel="noopener noreferrer" className="block break-all text-xs text-emerald-800 underline">Open {type==='none'?'link':type} in a new tab</a>
 </div>;
}
function localInputValue(value?:string){
 if(!value)return '';
 const date=new Date(value);if(!Number.isFinite(+date)||+date<=Date.now())return '';
 return new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
const roleLabel=(value?:string)=>({admin:'System Administrator',compliance:'Compliance Officer',social_media_manager:'Social Media Manager',sales_head:'Head of Sales & Marketing',telesales:'Telesales Executive',telesales_supervisor:'Telesales Supervisor',field_sales:'Field Sales / Marketer'} as Record<string,string>)[value||'']||value||'Not available';
const input='w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white';
const button='rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-50';
const secondary='rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:opacity-50';
async function call(path:string,body?:unknown){
 const r=await apiFetch(base+path,{cache:'no-store',...(body!==undefined?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Request failed');return d;
}
export default function SocialPublishing(){
 const [data,setData]=useState<Data|null>(null),[estates,setEstates]=useState<Estate[]>([]),[units,setUnits]=useState<Estate[]>([]);
 const [title,setTitle]=useState(''),[category,setCategory]=useState(''),[estate,setEstate]=useState(''),[unit,setUnit]=useState(''),[destination,setDestination]=useState(''),[content,setContent]=useState(''),[mediaType,setMediaType]=useState('none'),[mediaUrl,setMediaUrl]=useState(''),[schedule,setSchedule]=useState(''),[template,setTemplate]=useState(''),[recipients,setRecipients]=useState('');
 const [mediaAssets,setMediaAssets]=useState<MediaAsset[]>([]),[uploading,setUploading]=useState(false),[uploadPercent,setUploadPercent]=useState(0);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [reviewNotes,setReviewNotes]=useState<Record<string,string>>({}),[nonPropertyConfirmed,setNonPropertyConfirmed]=useState<Record<string,boolean>>({}),[scheduleDates,setScheduleDates]=useState<Record<string,string>>({});
 const selected=data?.destinations.find(d=>d.key===destination);
 const [templateList,setTemplateList]=useState<WhatsAppTemplate[]>([]),[templateError,setTemplateError]=useState(''),[templateLoading,setTemplateLoading]=useState(false),[templateRefresh,setTemplateRefresh]=useState(0),[templateDestination,setTemplateDestination]=useState('');
 const selectedTemplate=templateDestination===destination?templateList.find(t=>t.id===template):undefined;
 useEffect(()=>{
  let active=true;setTemplate('');setTemplateList([]);setTemplateDestination('');setTemplateError('');setTemplateLoading(false);
  if(selected?.platform!=='whatsapp')return;
  setTemplateLoading(true);
  void call('/social-publishing/whatsapp-templates?destination='+encodeURIComponent(destination)).then(result=>{
   if(active){setTemplateList(result.templates||[]);setTemplateDestination(destination);}
  }).catch(e=>{if(active)setTemplateError((e as Error).message);}).finally(()=>{if(active)setTemplateLoading(false);});
  return ()=>{active=false;};
 },[destination,selected?.platform,templateRefresh]);
 const contentCategory=data?.contentCategories.find(c=>c.id===category);
 const propertyPost=contentCategory?.requiresEstate===true;
 const [inventoryLoading,setInventoryLoading]=useState(false),[estateError,setEstateError]=useState(''),[unitError,setUnitError]=useState('');
 const eligibleEstates=estates.filter(r=>r.details?.titleLocked===false||units.some(u=>u.details?.estateId===r.id&&u.details?.titleLocked===false));
 const selectedEstateReady=eligibleEstates.some(r=>r.id===estate);
 const selectedEstateClear=estates.some(r=>r.id===estate&&r.details?.titleLocked===false);
 const eligibleUnits=units.filter(r=>r.details?.estateId===estate&&r.details?.titleLocked===false);
 const selectedPropertyReady=unit?selectedEstateReady&&eligibleUnits.some(r=>r.id===unit):selectedEstateClear;
 const refresh=useCallback(async()=>{
   try{const result:Data=await call('/social-publishing');setData(result);if(result.canSubmit){
    setInventoryLoading(true);setEstateError('');setUnitError('');
    try{
     const [e,u]=await Promise.allSettled([call('/records/estate'),call('/records/property_unit')]);
     if(e.status==='fulfilled')setEstates(e.value.records||[]);else{setEstates([]);setEstateError('Estate inventory could not be loaded. Refresh or check your property permissions.');}
     if(u.status==='fulfilled')setUnits(u.value.records||[]);else{setUnits([]);setUnitError('Unit inventory could not be loaded. Whole-estate posts are still available.');}
    }finally{setInventoryLoading(false);}
   }}catch(e){setError((e as Error).message);}
 },[]);
 useEffect(()=>{void refresh();},[refresh]);
 const run=async(fn:()=>Promise<unknown>,notice:string)=>{setBusy(true);setError('');setMessage('');try{await fn();setMessage(notice);await refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const clearMedia=()=>{setMediaUrl('');setMediaAssets([]);};
 const upload=async(files:File[])=>{
  if(!selected||uploading||!files.length||!['image','video'].includes(mediaType))return;
  const type=mediaType,platform=selected.platform;
  const valid=type==='video'?['video/mp4']:platform==='instagram'?['image/jpeg']:['image/jpeg','image/png'];
  const max=(type==='video'?50:8)*1024*1024;
  if(files.some(file=>!valid.includes(file.type)||file.size===0||file.size>max)){setError(type==='video'?'Select an MP4 video up to 50 MB.':platform==='instagram'?'Select a JPEG image up to 8 MB.':'Select a JPEG or PNG image up to 8 MB.');return;}
  const gallery=platform==='facebook'&&type==='image';
  if((gallery&&mediaAssets.length+files.length>galleryLimit)||(!gallery&&files.length!==1)){setError(gallery?'Maximum 10 photos per Facebook post.':'Select one media file.');return;}
  setUploading(true);setUploadPercent(0);setError('');setMessage('');
  const completed:MediaAsset[]=[];
  try{
   for(const file of files){
   const started=await call('/social-publishing/media-upload',{destination,mediaType:type,mime:file.type,size:file.size});
   const {assetId,chunkBytes,chunkCount}=started;
   if(typeof assetId!=='string'||!Number.isInteger(chunkBytes)||chunkBytes<=0||chunkBytes>2*1024*1024||chunkCount!==Math.ceil(file.size/chunkBytes))throw Error('Invalid upload session');
   for(let index=0;index<chunkCount;index++){
    const bytes=new Uint8Array(await file.slice(index*chunkBytes,Math.min(file.size,(index+1)*chunkBytes)).arrayBuffer());
    let binary='';for(let start=0;start<bytes.length;start+=32768)binary+=String.fromCharCode(...Array.from(bytes.subarray(start,start+32768)));
    const payload={index,data:btoa(binary)};
    const result=await call('/social-publishing/media/'+assetId+'/chunk',payload);
    if(result.nextIndex!==index+1)throw Error('Media upload did not confirm this chunk');
    setUploadPercent(Math.floor(100*(completed.length+(index+1)/chunkCount)/files.length));
   }
   const result=await call('/social-publishing/media/'+assetId+'/finish',{});
   if(result.assetId!==assetId||result.storage!=='mongodb'||typeof result.previewUrl!=='string')throw Error('Upload could not be verified');
   completed.push({assetId,previewUrl:result.previewUrl,fileName:file.name});
   }
   setMediaAssets(previous=>gallery?[...previous,...completed]:completed);
  }catch(e){setError((e as Error).message);}finally{setUploading(false);}
 };
 const submit=()=>{if(busy||uploading)return;return run(async()=>{
  await call('/social-publishing',{title,category,...(propertyPost?{estateId:estate,...(unit?{unitId:unit}:{})}:{}),destination,...(selected?.platform==='whatsapp'?{}:{content}),mediaType,...(mediaType==='none'&&mediaUrl?{mediaUrl}:{}),...(mediaAssets.length>1?{mediaAssets:mediaAssets.map(a=>({assetId:a.assetId}))}:mediaAssets.length===1?{mediaAsset:{assetId:mediaAssets[0].assetId}}:{}),...(schedule?{scheduledAt:new Date(schedule).toISOString()}:{}),...(selected?.platform==='whatsapp'?{templateId:selectedTemplate?.id,templateFingerprint:selectedTemplate?.fingerprint,recipients:recipients.split(/[\n,;]+/).map(n=>n.trim()).filter(Boolean)}:{})});
  setTitle('');setCategory('');setEstate('');setUnit('');setContent('');clearMedia();setSchedule('');setTemplate('');setRecipients('');
 },'Submitted for approval. Nothing has been sent.');};
 const review=(row:Entry,action:'approve'|'reject')=>{
  const general=action==='approve'&&!!row.details.socialPublication.category&&row.details.socialPublication.category!=='property_advertisement';
  const evidence=(reviewNotes[row.id]||'').trim();
  if(!evidence||(general&&!nonPropertyConfirmed[row.id]))return;
  void run(async()=>{await call('/records/marketing_item/'+row.id+'/actions/'+action,{value:general?{evidence,nonPropertyConfirmed:true}:evidence});setReviewNotes(notes=>({...notes,[row.id]:''}));},action==='approve'?'Approved. An authorized publisher can now post immediately or schedule.':'Rejected.');
 };
 const postNow=(r:Entry)=>{
  if(window.confirm('Post this exact approved content now? Any existing schedule will be replaced.'))void run(()=>call('/social-publishing/'+r.id+'/publish',{mode:'now'}),'Publishing request completed. Review the provider status in the queue.');
 };
 const schedulePost=(r:Entry,value:string)=>{
  const date=new Date(value);
  if(!Number.isFinite(+date)||+date<=Date.now()){setError('Choose a future scheduled date and time.');return;}
  if(!window.confirm('Schedule this exact approved post for '+date.toLocaleString()+'?'))return;
  void run(async()=>{await call('/social-publishing/'+r.id+'/schedule',{scheduledAt:date.toISOString()});setScheduleDates(d=>({...d,[r.id]:value}));},'Post scheduled. It will be processed by the next background run after the selected time.');
 };
 return <main className="min-h-screen bg-slate-50 text-slate-900"><div className="mx-auto max-w-6xl p-4 sm:p-8 space-y-5">
  <Link href="/oik" className="text-sm text-emerald-800 underline">Back to OiK workspace</Link>
  <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-semibold">Social Media Publishing</h1><p className="text-sm text-slate-600">Submit exact content for compliance approval, then publish to a connected destination.</p></div><button disabled={busy} className={secondary} onClick={()=>{setError('');void refresh();}}>Refresh</button></header>
  {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}{message&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
  {data&&<section className="rounded-xl border bg-white p-4"><div className="flex flex-wrap justify-between items-center gap-2"><h2 className="font-semibold">Connected destinations</h2>{data.canManageConnections&&<Link href="/oik/social-connections" className="text-sm text-emerald-800 underline">Manage social connections</Link>}</div><div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{['facebook','instagram','linkedin','tiktok','whatsapp'].map(platform=><div key={platform} className="rounded-lg border p-3"><p className="font-medium capitalize">{platform}</p>{data.channels?.[platform]===false?<p className="text-xs text-slate-500">Disabled by administrator</p>:data.destinations.filter(d=>d.platform===platform).length?data.destinations.filter(d=>d.platform===platform).map(d=><p key={d.key} className="break-words text-xs text-slate-600">{d.label}</p>):<p className="text-xs text-amber-700">No configured destination</p>}</div>)}</div><p className="mt-3 text-xs text-slate-500">Existing connector credentials are reused; availability here does not verify provider publishing permissions.</p></section>}
  {data?.canSubmit&&<form className="rounded-xl border bg-white p-4 sm:p-6 space-y-4" onSubmit={e=>{e.preventDefault();void submit();}}>
   <h2 className="font-semibold">New approval request</h2>
   <div className="grid gap-3 sm:grid-cols-2">
    <label className="text-sm">Title<input required maxLength={200} className={input} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label className="text-sm">Content category<select required className={input} value={category} onChange={e=>{setCategory(e.target.value);setEstate('');setUnit('');}}><option value="">Select content category</option>{data.contentCategories.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
    {propertyPost&&<>
     <div className="space-y-1"><label className="block text-sm">Estate (required)<select required className={input} value={estate} disabled={inventoryLoading} onChange={e=>{setEstate(e.target.value);setUnit('');}}><option value="">{inventoryLoading?'Loading estates…':'Select an eligible estate'}</option>{estates.map(r=><option key={r.id} value={r.id} disabled={!eligibleEstates.some(e=>e.id===r.id)}>{r.title}{r.details?.titleLocked!==false?(eligibleEstates.some(e=>e.id===r.id)?' (eligible units only)':' (title clearance pending)'):''}</option>)}</select></label>
      {!inventoryLoading&&(estateError?<p className="text-xs text-red-700">{estateError}</p>:estates.length===0?<p className="text-xs text-amber-800">No estates available. Create an estate under <Link href="/oik" className="underline">Property → Estates</Link> or check account access.</p>:eligibleEstates.length===0?<p className="text-xs text-amber-800">No estate or unit is eligible. Legal must complete title checks or an administrator must unlock a specific unit. Review checks under <Link href="/oik" className="underline">Property → Due Diligence</Link>.</p>:<p className="text-xs text-slate-600">{eligibleEstates.length} of {estates.length} estates have eligible property options. An uncleared estate requires selection of an eligible unit.</p>)}
     </div>
     <div><label className="block text-sm">Unit {selectedEstateClear?'(optional)':'(required for an uncleared estate)'}<select className={input} value={unit} required={!selectedEstateClear} disabled={!selectedEstateReady||inventoryLoading||!!unitError} onChange={e=>setUnit(e.target.value)}><option value="">{selectedEstateClear?'Whole estate':'Select eligible unit'}</option>{eligibleUnits.map(r=><option key={r.id} value={r.id}>{r.title}{r.details?.titleOverrideActive?' (admin unlocked; not legal verification)':''}</option>)}</select></label>{unitError&&<p className="text-xs text-amber-800">{unitError}</p>}</div>
    </>}
    {contentCategory&&!propertyPost&&<p className="text-xs text-slate-600 sm:col-span-2">No estate is required for this category. Do not use it for offers or claims about specific properties; the reviewer must confirm this before approval.</p>}
    <label className="text-sm">Platform and destination<select required className={input} value={destination} disabled={busy||uploading} onChange={e=>{const next=data.destinations.find(d=>d.key===e.target.value);setTemplate('');setTemplateDestination('');setDestination(e.target.value);setMediaType(mediaChoices(next?.platform)[0]);clearMedia();}}><option value="">Choose connected destination</option>{data.destinations.map(d=><option key={d.key} value={d.key}>{d.platform} — {d.label}</option>)}</select></label>
   </div>
   {selected?.platform!=='whatsapp'&&<label className="block text-sm">Exact post text<textarea required rows={4} maxLength={selected?.platform==='tiktok'?2200:3000} className={input} value={content} onChange={e=>setContent(e.target.value)}/></label>}
   {selected&&['facebook','instagram','tiktok'].includes(selected.platform)&&<fieldset className="rounded-lg border border-slate-200 p-4 space-y-3" disabled={busy||uploading}>
    <legend className="px-1 text-sm font-medium">Post media {selected.platform==='facebook'?'(optional)':'(required)'}</legend>
    <label className="block text-sm">Content type<select value={mediaType} className={input} onChange={e=>{setMediaType(e.target.value);clearMedia();}}>{mediaChoices(selected.platform).map(type=><option key={type} value={type}>{type==='none'?'Text only / link':type==='image'?(selected.platform==='facebook'?'Photos + text':'Image + text'):'Single video + text'}</option>)}</select></label>
    {mediaType!=='none'&&data.mediaUploadEnabled&&<label className="block text-sm">{selected.platform==='facebook'&&mediaType==='image'?'Upload photos (up to 10 per post)':'Upload '+mediaType+' from your device'}<input type="file" multiple={selected.platform==='facebook'&&mediaType==='image'} className={input} accept={mediaType==='video'?'video/mp4':selected.platform==='instagram'?'image/jpeg':'image/jpeg,image/png'} onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value='';if(files.length)void upload(files);}}/><span className="text-xs text-slate-500">{mediaType==='video'?'MP4, up to 50 MB':selected.platform==='instagram'?'JPEG, up to 8 MB':'JPEG or PNG, up to 8 MB each'}. Only upload content intended for public sharing.</span></label>}
    {uploading&&<div role="status" className="text-sm text-emerald-800"><p>Saving to MongoDB… {uploadPercent}%</p><progress className="w-full" max={100} value={uploadPercent}/></div>}
    {mediaType==='none'&&<label className="block text-sm">Web link (optional)<input type="url" className={input} value={mediaUrl} onChange={e=>setMediaUrl(e.target.value)} placeholder="https://…"/></label>}
    {mediaAssets.length>0&&<div className="grid gap-3 sm:grid-cols-2">{mediaAssets.map((a,i)=><div key={a.assetId} className="rounded border p-2 space-y-2 min-w-0"><div className="flex justify-between gap-2 items-center"><span className="text-xs break-all text-slate-600">{i+1}. {a.fileName}</span><button type="button" className={secondary} onClick={()=>setMediaAssets(list=>list.filter(item=>item.assetId!==a.assetId))}>Remove</button></div><MediaPreview url={a.previewUrl} type={mediaType}/></div>)}</div>}{mediaUrl&&<><button type="button" className={secondary} onClick={clearMedia}>Remove link</button><MediaPreview url={mediaUrl} type={mediaType}/></>}
    {selected.platform==='tiktok'&&<p className="text-xs text-amber-800">Direct Post requires a video URL on a domain or URL prefix verified with TikTok. Verify the CRM's public media URL prefix with TikTok before publishing.</p>}
    <p className="text-xs text-slate-500">Media is saved in MongoDB and the exact attachment is retained with the approval record. It is shared with the provider only when publishing begins.</p>
   </fieldset>}
   {selected?.platform==='linkedin'&&<p className="text-xs text-slate-600">This LinkedIn connector currently supports text posts only.</p>}
   {selected?.platform==='whatsapp'&&<div className="space-y-3"><div className="flex items-end gap-2"><label className="block flex-1 text-sm">Meta-approved WhatsApp template<select required className={input} value={template} disabled={busy||templateLoading||templateDestination!==destination} onChange={e=>setTemplate(e.target.value)}><option value="">{templateLoading?'Loading approved templates…':'Choose an approved template'}</option>{templateList.map(t=><option key={t.id} value={t.id}>{t.name} · {t.language}{t.supported?'':' (preview only)'}</option>)}</select></label><button type="button" className={secondary} disabled={busy||templateLoading} onClick={()=>{setTemplate('');setTemplateDestination('');setTemplateRefresh(n=>n+1);}}>Refresh templates</button></div>
    {templateError&&<p className="text-sm text-red-700" role="alert">{templateError}</p>}
    {!templateLoading&&!templateError&&templateDestination===destination&&!templateList.length&&<p className="text-sm text-amber-800">No Meta-approved templates found for this account.</p>}
    {selectedTemplate&&<div className="rounded-lg border bg-emerald-50 p-4 space-y-2"><p className="font-medium text-sm">Actual Meta template content</p><p className="text-xs text-slate-600">{selectedTemplate.category} · {selectedTemplate.language} · {selectedTemplate.status}</p><div className="whitespace-pre-wrap break-words text-sm rounded-lg bg-white p-3">{selectedTemplate.preview||'No text components returned by Meta.'}</div>{!selectedTemplate.supported&&<p className="text-sm text-amber-800">{selectedTemplate.reason} You can review it but cannot submit it for sending.</p>}</div>}<label className="block text-sm">Opted-in recipients (E.164, maximum 50)<textarea required rows={3} className={input} value={recipients} onChange={e=>setRecipients(e.target.value)} placeholder="+2348012345678"/></label><p className="text-xs text-slate-500">Sends approved WhatsApp Business template messages, not WhatsApp Status posts.</p></div>}
   <label className="block text-sm">Proposed schedule (optional, local time)<input type="datetime-local" className={input} value={schedule} onChange={e=>setSchedule(e.target.value)}/></label><p className="text-xs text-slate-500">After approval, an authorized publisher can choose Post now or Schedule and change the proposed time. The daily background job handles due posts; exact-time delivery is not guaranteed.</p>
   <button disabled={busy||uploading||!selected||!contentCategory||(selected.platform==='whatsapp'&&(!selectedTemplate?.supported||templateLoading))||(mediaType!=='none'&&!mediaAssets.length)||(propertyPost&&(!selectedPropertyReady||inventoryLoading))} className={button}>Submit for approval</button>
  </form>}
  <section className="rounded-xl border bg-white p-4 sm:p-6 space-y-3">
   <h2 className="font-semibold">Approval and publishing queue</h2>
   {data&&<div className="rounded-lg border bg-slate-50 p-3 space-y-1 text-sm"><p><strong>Signed-in role:</strong> {(data.assignedRoles?.length?data.assignedRoles:[data.role]).map(roleLabel).join(', ')}</p><p className="text-xs text-slate-600">{data.role==='admin'?'Administrator override: you can approve or reject posts, including your own, then post now or schedule. Approval evidence and all publishing checks remain required.':(data.assignedRoles||[data.role]).includes('social_media_manager')?'You can create, review, approve or reject posts (including your own), and publish or schedule approved content. Approval evidence and all publishing checks remain required.':data.canReview?'You can review submitted posts. Enter evidence and approve or reject.':data.canPublish?'You can post approved content now or schedule it.':'Approving requires a Compliance Officer, Social Media Manager or Administrator. Publishing requires an authorized sales or marketing officer, Social Media Manager or Administrator.'}</p></div>}
   {!data?<p className="text-sm text-slate-500">Loading queue…</p>:data.records.length===0?<p className="text-sm text-slate-500">No controlled social posts yet.</p>:data.records.map(r=>{const p=r.details.socialPublication;const general=!!p.category&&p.category!=='property_advertisement';const date=scheduleDates[r.id]??localInputValue(p.scheduledAt);const channelEnabled=data.channels?.[r.details.channel]!==false;const recordAssets=p.mediaAssets|| (p.mediaAsset?[p.mediaAsset]:[]);const legacyMedia=['image','video'].includes(p.mediaType)&&(!recordAssets.length||recordAssets.some(a=>a.storage!=='mongodb'));const legacyTemplate=r.details.channel==='whatsapp'&&!p.whatsapp?.templateFingerprint;return <article key={r.id} className="rounded-lg border p-4 space-y-2">
    <div className="flex flex-wrap justify-between gap-2"><h3 className="font-medium">{r.title}</h3><span className="rounded bg-slate-100 px-2 py-1 text-xs">{r.status.replace(/_/g,' ')}</span></div>
    <p className="text-sm capitalize">{r.details.channel} — {p.destination.label}</p><p className="text-xs text-slate-600">Category: {data.contentCategories.find(c=>c.id===(p.category||'property_advertisement'))?.label||p.category||'Property advertisement'}{r.details.estateId?' · Estate: '+(estates.find(e=>e.id===r.details.estateId)?.title||r.details.estateId):' · No estate linked'}</p><p className="whitespace-pre-wrap break-words text-sm">{r.details.content}</p>
    {legacyMedia&&['submitted','approved','scheduled','processing','blocked'].includes(r.status)&&<p className="text-xs text-amber-800">This legacy attachment is not stored in MongoDB. Upload the original file in a new approval before publishing. Check any earlier processing attempt at the provider.</p>}
    {p.mediaAssets?.length?<div className="rounded-lg bg-slate-50 p-3"><p className="mb-2 text-xs font-medium">{p.mediaAssets.length} attached photos</p><div className="grid gap-3 sm:grid-cols-2">{p.mediaAssets.map((a,i)=><div key={a.assetId} className="min-w-0"><p className="text-xs text-slate-600">Photo {i+1}</p><MediaPreview url={previewPath(a.assetId)} type="image"/></div>)}</div></div>:r.details.mediaReference&&<div className="rounded-lg bg-slate-50 p-3"><p className="mb-2 text-xs font-medium capitalize">{p.mediaType==='none'?'Linked page':p.mediaType+' attachment'}</p><MediaPreview url={r.details.mediaReference} type={p.mediaType}/><p className="mt-2 break-all text-xs text-slate-500">{r.details.mediaReference}</p></div>}
    {p.whatsapp&&<div className="text-xs text-slate-600 break-words">Template: {p.whatsapp.templateName} · {p.whatsapp.language||'Unknown language'} · Recipients: {p.whatsapp.recipients.join(', ')}{!p.whatsapp.templateFingerprint&&<p className="text-amber-800">Legacy template reference: submit a new post using the verified Meta template before publishing.</p>}</div>}
    {p.scheduledAt&&<p className="text-xs text-slate-600">{['submitted','approved'].includes(r.status)?'Proposed schedule':'Scheduled'}: {new Date(p.scheduledAt).toLocaleString()}</p>}
    {r.details.approvalReference&&<p className="text-xs text-slate-600">Approval: {r.details.approvalReference}{r.details.reviewAuthority==='admin_override'?' · Administrator override':''}</p>}{p.publisherAuthority==='admin_override'&&<p className="text-xs text-slate-600">Publishing action: Administrator override</p>}
    {p.message&&<p className="text-sm text-amber-800">{p.message}</p>}{p.result&&<p className="break-all text-xs text-slate-600">Provider result: {JSON.stringify(p.result)}</p>}
    {r.status==='processing'&&r.details.channel==='instagram'&&p.mediaType==='video'&&<div className="rounded-lg border bg-slate-50 p-3 space-y-2"><p className="text-xs text-slate-600">Wait at least one minute for Instagram to prepare the video before completing publication. This reuses the existing container and will not create another video post.</p>{data.canPublish&&<button disabled={busy||!channelEnabled||legacyMedia||legacyTemplate} className={secondary} onClick={()=>void run(()=>call('/social-publishing/'+r.id+'/complete-instagram',{}),'Instagram status checked. Review the publication result.')}>Complete Instagram publication</button>}</div>}
    {r.status==='publishing'&&<p className="text-xs text-amber-800">In progress or interrupted. Check the destination; do not duplicate the post.</p>}
    {r.status==='submitted'&&(data.canReview?<div className="rounded-lg border bg-slate-50 p-3 space-y-3"><label className="block text-sm font-medium">Approval evidence or rejection reason<textarea rows={2} className={input} value={reviewNotes[r.id]||''} onChange={e=>setReviewNotes(n=>({...n,[r.id]:e.target.value}))}/></label>{general&&<label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={!!nonPropertyConfirmed[r.id]} onChange={e=>setNonPropertyConfirmed(n=>({...n,[r.id]:e.target.checked}))}/>I confirm this content does not advertise or make claims about a specific estate, property or unit.</label>}<div className="flex flex-wrap gap-2"><button disabled={busy||legacyMedia||(r.details.channel==='whatsapp'&&!p.whatsapp?.templateFingerprint)||!reviewNotes[r.id]?.trim()||(general&&!nonPropertyConfirmed[r.id])} className={button} onClick={()=>review(r,'approve')}>Approve</button><button disabled={busy||!reviewNotes[r.id]?.trim()} className={secondary} onClick={()=>review(r,'reject')}>Reject</button></div></div>:<p className="text-xs text-amber-800">Awaiting approval from a Compliance Officer, Social Media Manager or Administrator.</p>)}
    {['approved','scheduled'].includes(r.status)&&(data.canPublish?<div className="rounded-lg border bg-slate-50 p-3 space-y-3">{!channelEnabled&&<p className="text-xs text-amber-800">Publishing channel disabled. An administrator must enable it before dispatch.</p>}<div className="flex flex-wrap items-end gap-2"><button disabled={busy||!channelEnabled||legacyMedia||legacyTemplate} className={button} onClick={()=>postNow(r)}>Post now</button><label className="text-sm min-w-0 flex-1">Schedule date and time (local time)<input type="datetime-local" className={input} value={date} onChange={e=>setScheduleDates(d=>({...d,[r.id]:e.target.value}))}/></label><button disabled={busy||!channelEnabled||legacyMedia||legacyTemplate||!date} className={secondary} onClick={()=>schedulePost(r,date)}>{r.status==='scheduled'?'Reschedule':'Schedule'}</button>{r.status==='scheduled'&&<button disabled={busy} className={secondary} onClick={()=>{if(window.confirm('Cancel this scheduled post?'))void run(()=>call('/social-publishing/'+r.id+'/cancel',{}),'Scheduled post cancelled.');}}>Cancel scheduled post</button>}</div><p className="text-xs text-slate-600">The daily background job sends due posts after the selected time; exact-time publication cannot be guaranteed.</p></div>:<p className="text-xs text-slate-600">An authorized sales or marketing officer or System Administrator can choose Post now or Schedule.</p>)}
   </article>;})}
  </section>
 </div></main>;
}
