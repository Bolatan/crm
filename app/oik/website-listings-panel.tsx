'use client';
import {useCallback,useEffect,useState} from 'react';
import {apiFetch} from '@/lib/api';
type Snapshot={title:string;listingId?:string;location?:string;state?:string;type:string;status:string;listingStatus:string;priceMinor:number;priceLabel?:string;description?:string;bedrooms?:number;bathrooms?:number;parkingSpaces?:number;areaSqm?:number;featured?:boolean;verified?:boolean;verificationStatus?:string;image?:string;images?:string[];virtualTourUrl?:string;media?:{id:string;type:string;name?:string;url:string}[]};
type Listing={id:string;revision:number;removed:boolean;snapshot:Snapshot|null;unitId?:string|null;receivedAt:string};
type Unit={id:string;title:string;status:string};
const base='/backend/v1/oik';
async function request(path:string,options?:RequestInit){const r=await apiFetch(base+path,options);const d=await r.json();if(!r.ok)throw new Error(d.error||'Request failed');return d;}
const button='rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50';
const money=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'}).format(n/100);
function Link({href,label}:{href:string;label:string}){return <a className="text-emerald-800 underline break-all" href={href} target="_blank" rel="noopener noreferrer">{label}</a>}
export default function WebsiteListingsPanel({canLink}:{canLink:boolean}){
 const [rows,setRows]=useState<Listing[]>([]),[units,setUnits]=useState<Unit[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[search,setSearch]=useState(''),[showRemoved,setShowRemoved]=useState(false),[selected,setSelected]=useState<Record<string,string>>({});
 const fetchPage=useCallback(async(after?:string)=>{
  setBusy(true);setError('');
  try{const d=await request('/website-listings'+(after?'?after='+encodeURIComponent(after):''));setRows(old=>after?[...old,...d.listings]:d.listings);setCursor(d.next);}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 },[]);
 useEffect(()=>{void fetchPage();if(canLink)request('/records/property_unit').then(d=>setUnits(d.records)).catch(e=>setError(e.message));},[fetchPage,canLink]);
 async function link(row:Listing){
  setBusy(true);setError('');
  try{await request('/website-listings/'+row.id+'/link',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({unitId:selected[row.id]||null})});setRows(old=>old.map(r=>r.id===row.id?{...r,unitId:selected[row.id]||null}:r));}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 const visible=rows.filter(r=>(showRemoved||!r.removed)&&[r.snapshot?.title,r.snapshot?.location,r.snapshot?.state,r.snapshot?.listingStatus,r.snapshot?.listingId].join(' ').toLowerCase().includes(search.toLowerCase()));
 return <section className="space-y-4">
  <p className="text-sm text-slate-600">Listings synchronized from the property website. Website verification and asking prices are informational; linking does not change CRM inventory, ownership or title clearance.</p>
  <div className="flex flex-wrap items-center gap-3"><input aria-label="Search loaded website listings" placeholder="Search loaded listings" className="rounded-lg border p-2 text-sm" value={search} onChange={e=>setSearch(e.target.value)}/><label className="text-sm"><input type="checkbox" checked={showRemoved} onChange={e=>setShowRemoved(e.target.checked)}/> Show removed</label><button className={button} disabled={busy} onClick={()=>{setSelected({});void fetchPage();}}>Refresh</button></div>
  {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
  {busy&&<p role="status">Working…</p>}
  {!busy&&!visible.length&&<p className="rounded-lg border bg-white p-5 text-slate-600">No matching website listings on the loaded pages.</p>}
  <div className="grid gap-4 xl:grid-cols-2">{visible.map(row=>{const p=row.snapshot;return <article key={row.id} className="rounded-xl border bg-white p-4 space-y-3">
   <div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold">{p?.title||'Removed website listing'}</h2><span className="rounded-full bg-slate-100 px-3 py-1 text-xs">{row.removed?'Removed':p?.listingStatus}</span></div>
   {p&&<><p className="text-sm text-slate-600">{[p.location,p.state,p.type,p.status].filter(Boolean).join(' · ')}</p><p className="font-semibold">{money(p.priceMinor)} {p.priceLabel||''}</p>
    <p className="text-sm">{p.areaSqm??'—'} m² · {p.bedrooms??'—'} beds · {p.bathrooms??'—'} baths · {p.parkingSpaces??'—'} parking</p>
    <p className="text-sm">Website verification: {p.verificationStatus||(p.verified?'verified':'not verified')}{p.featured?' · Featured':''}</p>
    <p className="text-sm whitespace-pre-wrap">{p.description}</p>
    {!row.removed&&<div className="flex flex-wrap gap-3 text-sm">{p.image&&<Link href={p.image} label="Cover image"/>}{p.images?.map((href,i)=><Link key={i} href={href} label={'Gallery '+(i+1)}/>)}{p.media?.map(m=><Link key={m.id} href={m.url} label={m.name||m.type}/>)}{p.virtualTourUrl&&<Link href={p.virtualTourUrl} label="Virtual tour"/>}</div>}</>}
   <p className="text-xs text-slate-500 break-all">Website reference: {p?.listingId||row.id} · Synced {new Date(row.receivedAt).toLocaleString()}</p>
   {row.unitId&&<p className="text-sm">Linked CRM unit: {units.find(u=>u.id===row.unitId)?.title||row.unitId}</p>}
   {canLink&&(!row.removed||row.unitId)&&<div className="flex flex-wrap gap-2 items-center"><select aria-label="Link to CRM unit" className="max-w-full rounded border p-2 text-sm" value={selected[row.id]??row.unitId??''} onChange={e=>setSelected(old=>({...old,[row.id]:e.target.value}))}><option value="">No linked unit</option>{!row.removed&&units.map(u=><option key={u.id} value={u.id}>{u.title} ({u.status})</option>)}{row.unitId&&!units.some(u=>u.id===row.unitId)&&<option value={row.unitId}>{row.unitId}</option>}</select><button className={button} disabled={busy||selected[row.id]===undefined} onClick={()=>void link(row)}>Save link</button></div>}
  </article>})}</div>
  {cursor&&<button className={button} disabled={busy} onClick={()=>void fetchPage(cursor)}>Load more listings</button>}
 </section>;
}
