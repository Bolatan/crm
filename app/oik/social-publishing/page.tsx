'use client';

import {useCallback,useEffect,useState} from 'react';
import Link from 'next/link';
import {apiFetch} from '@/lib/api';

type Destination={key:string;platform:string;label:string};
type ContentCategory={id:string;label:string;requiresEstate:boolean};
type Entry={id:string;title:string;status:string;details:{channel:string;content:string;estateId?:string;unitId?:string;mediaReference?:string;approvalReference?:string;socialPublication:{category?:string;destination:Destination;mediaType:string;scheduledAt?:string;whatsapp?:{recipients:string[];templateName:string};result?:Record<string,unknown>;message?:string}}};
type Data={contentCategories:ContentCategory[];channels?:Record<string,boolean>;records:Entry[];destinations:Destination[];canSubmit:boolean;canReview:boolean;canPublish:boolean;canManageConnections?:boolean};
type Estate={id:string;title:string;details?:{estateId?:string;titleLocked?:boolean}};
const base='/backend/v1/oik';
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
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const selected=data?.destinations.find(d=>d.key===destination);
 const contentCategory=data?.contentCategories.find(c=>c.id===category);
 const propertyPost=contentCategory?.requiresEstate===true;
 const [inventoryLoading,setInventoryLoading]=useState(false),[estateError,setEstateError]=useState(''),[unitError,setUnitError]=useState('');
 const eligibleEstates=estates.filter(r=>r.details?.titleLocked===false);
 const selectedEstateReady=eligibleEstates.some(r=>r.id===estate);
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
 const submit=()=>run(async()=>{
  await call('/social-publishing',{title,category,...(propertyPost?{estateId:estate,...(unit?{unitId:unit}:{})}:{}),destination,content,mediaType,...(mediaUrl?{mediaUrl}:{}),...(schedule?{scheduledAt:new Date(schedule).toISOString()}:{}),...(selected?.platform==='whatsapp'?{templateName:template,recipients:recipients.split(/[\n,;]+/).map(n=>n.trim()).filter(Boolean)}:{})});
  setTitle('');setCategory('');setEstate('');setUnit('');setContent('');setMediaUrl('');setSchedule('');setTemplate('');setRecipients('');
 },'Submitted for compliance approval. Nothing has been sent.');
 const review=(row:Entry,action:'approve'|'reject')=>{
  const general=action==='approve'&&!!row.details.socialPublication.category&&row.details.socialPublication.category!=='property_advertisement';
  if(general&&!window.confirm('Confirm that this content does not promote or make claims about a specific estate, property or unit. Otherwise reject and request a property advertisement.'))return;
  const value=window.prompt(action==='approve'?'Enter compliance approval evidence':'Enter rejection reason');
  if(value?.trim())void run(()=>call('/records/marketing_item/'+row.id+'/actions/'+action,{value:general?{evidence:value,nonPropertyConfirmed:true}:value}),action==='approve'?'Approved. Authorized sales staff can now publish.':'Rejected.');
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
     <div className="space-y-1"><label className="block text-sm">Estate (required)<select required className={input} value={estate} disabled={inventoryLoading} onChange={e=>{setEstate(e.target.value);setUnit('');}}><option value="">{inventoryLoading?'Loading estates…':'Select title-cleared estate'}</option>{estates.map(r=><option key={r.id} value={r.id} disabled={r.details?.titleLocked!==false}>{r.title}{r.details?.titleLocked!==false?' (title clearance pending)':''}</option>)}</select></label>
      {!inventoryLoading&&(estateError?<p className="text-xs text-red-700">{estateError}</p>:estates.length===0?<p className="text-xs text-amber-800">No estates available. Create an estate under <Link href="/oik" className="underline">Property → Estates</Link> or check account access.</p>:eligibleEstates.length===0?<p className="text-xs text-amber-800">No listed estate currently has verified title clearance. Legal must complete or verify all six title due-diligence checks with evidence under <Link href="/oik" className="underline">Property → Due Diligence</Link>.</p>:<p className="text-xs text-slate-600">{eligibleEstates.length} of {estates.length} estates title-cleared and selectable. Pending options are intentionally disabled.</p>)}
     </div>
     <div><label className="block text-sm">Unit (optional)<select className={input} value={unit} disabled={!selectedEstateReady||inventoryLoading||!!unitError} onChange={e=>setUnit(e.target.value)}><option value="">Whole estate</option>{units.filter(r=>r.details?.estateId===estate).map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select></label>{unitError&&<p className="text-xs text-amber-800">{unitError}</p>}</div>
    </>}
    {contentCategory&&!propertyPost&&<p className="text-xs text-slate-600 sm:col-span-2">No estate is required for this category. Do not use it for offers or claims about specific properties; compliance must confirm this before approval.</p>}
    <label className="text-sm">Platform and destination<select required className={input} value={destination} onChange={e=>{setDestination(e.target.value);setMediaType('none');setMediaUrl('');}}><option value="">Choose connected destination</option>{data.destinations.map(d=><option key={d.key} value={d.key}>{d.platform} — {d.label}</option>)}</select></label>
   </div>
   <label className="block text-sm">{selected?.platform==='whatsapp'?'Template content reference for review (provider sends the template, not this text)':'Exact post text'}<textarea required rows={4} maxLength={selected?.platform==='tiktok'?2200:3000} className={input} value={content} onChange={e=>setContent(e.target.value)}/></label>
   {selected&&['facebook','instagram','tiktok'].includes(selected.platform)&&<div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Media type<select value={mediaType} className={input} onChange={e=>setMediaType(e.target.value)}><option value="none">None / link</option><option value="image">Image</option><option value="video">Video</option></select></label><label className="text-sm">Public HTTPS media URL<input type="url" className={input} value={mediaUrl} onChange={e=>setMediaUrl(e.target.value)}/></label></div>}
   {selected?.platform==='whatsapp'&&<div className="space-y-3"><label className="block text-sm">Approved English (US) template name<input required className={input} value={template} onChange={e=>setTemplate(e.target.value)}/></label><label className="block text-sm">Opted-in recipients (E.164, maximum 50)<textarea required rows={3} className={input} value={recipients} onChange={e=>setRecipients(e.target.value)} placeholder="+2348012345678"/></label><p className="text-xs text-slate-500">Sends approved WhatsApp Business template messages, not WhatsApp Status posts.</p></div>}
   <label className="block text-sm">Schedule (optional, local time)<input type="datetime-local" className={input} value={schedule} onChange={e=>setSchedule(e.target.value)}/></label><p className="text-xs text-slate-500">Scheduled posts must be approved and queued by authorized sales staff. The existing daily background job handles due posts; exact-time delivery is not guaranteed.</p>
   <button disabled={busy||!selected||!contentCategory||(propertyPost&&(!selectedEstateReady||inventoryLoading))} className={button}>Submit for approval</button>
  </form>}
  <section className="rounded-xl border bg-white p-4 sm:p-6 space-y-3">
   <h2 className="font-semibold">Approval and publishing queue</h2>
   {!data?<p className="text-sm text-slate-500">Loading queue…</p>:data.records.length===0?<p className="text-sm text-slate-500">No controlled social posts yet.</p>:data.records.map(r=>{const p=r.details.socialPublication;return <article key={r.id} className="rounded-lg border p-4 space-y-2">
    <div className="flex flex-wrap justify-between gap-2"><h3 className="font-medium">{r.title}</h3><span className="rounded bg-slate-100 px-2 py-1 text-xs">{r.status.replace(/_/g,' ')}</span></div>
    <p className="text-sm capitalize">{r.details.channel} — {p.destination.label}</p><p className="text-xs text-slate-600">Category: {data.contentCategories.find(c=>c.id===(p.category||'property_advertisement'))?.label||p.category||'Property advertisement'}{r.details.estateId?' · Estate: '+(estates.find(e=>e.id===r.details.estateId)?.title||r.details.estateId):' · No estate linked'}</p><p className="whitespace-pre-wrap break-words text-sm">{r.details.content}</p>
    {r.details.mediaReference&&<p className="break-all text-xs text-slate-600">Media: {r.details.mediaReference}</p>}
    {p.whatsapp&&<div className="text-xs text-slate-600 break-words">Template: {p.whatsapp.templateName} · Recipients: {p.whatsapp.recipients.join(', ')}</div>}
    {p.scheduledAt&&<p className="text-xs text-slate-600">Scheduled: {new Date(p.scheduledAt).toLocaleString()}</p>}
    {r.details.approvalReference&&<p className="text-xs text-slate-600">Approval: {r.details.approvalReference}</p>}
    {p.message&&<p className="text-sm text-amber-800">{p.message}</p>}{p.result&&<p className="break-all text-xs text-slate-600">Provider result: {JSON.stringify(p.result)}</p>}
    {r.status==='publishing'&&<p className="text-xs text-amber-800">In progress or interrupted. Check the destination; do not duplicate the post.</p>}
    <div className="flex flex-wrap gap-2">{data.canReview&&r.status==='submitted'&&<><button disabled={busy} className={button} onClick={()=>review(r,'approve')}>Approve</button><button disabled={busy} className={secondary} onClick={()=>review(r,'reject')}>Reject</button></>}
    {data.canPublish&&r.status==='approved'&&<button disabled={busy} className={button} onClick={()=>{if(window.confirm('Submit this exact approved post to its selected destination?'))void run(()=>call('/social-publishing/'+r.id+'/publish',{}),'Request completed. Check the queue for the actual status.');}}>{p.scheduledAt&&new Date(p.scheduledAt)>new Date()?'Queue scheduled post':'Publish approved post'}</button>}
    {data.canPublish&&r.status==='scheduled'&&<button disabled={busy} className={secondary} onClick={()=>{if(window.confirm('Cancel this scheduled post?'))void run(()=>call('/social-publishing/'+r.id+'/cancel',{}),'Scheduled post cancelled.');}}>Cancel scheduled post</button>}</div>
   </article>;})}
  </section>
 </div></main>;
}
