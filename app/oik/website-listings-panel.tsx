'use client';
import {useCallback,useEffect,useState,type FormEvent} from 'react';
import {apiFetch} from '@/lib/api';
type ListingOption={optionNumber:number;availabilityStatus?:'available'|'not available';priceMinor:number;priceLabel?:string;description?:string;bedrooms?:number;bqRooms?:number;bathrooms?:number;parkingSpaces?:number;areaSqm?:number};
type Snapshot={variants?:ListingOption[];title:string;listingId?:string;location?:string;state?:string;type:string;status:string;listingStatus:string;priceMinor:number;priceLabel?:string;description?:string;bedrooms?:number;bqRooms?:number;bathrooms?:number;parkingSpaces?:number;areaSqm?:number;featured?:boolean;verified?:boolean;verificationStatus?:string;image?:string;images?:string[];virtualTourUrl?:string;media?:{id:string;type:string;name?:string;url:string}[]};
type Listing={id:string;revision:number;removed:boolean;snapshot:Snapshot|null;unitId?:string|null;importedUnitId?:string|null;importBlockReason?:string|null;receivedAt:string};
type Unit={id:string;title:string;status:string;details?:{estateId?:string;blockCode?:string;unitCount?:number;code?:string}};
const base='/backend/v1/oik';
async function request(path:string,options?:RequestInit){const r=await apiFetch(base+path,options);const d=await r.json();if(!r.ok)throw new Error(d.error||'Request failed');return d;}
const button='rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50';
const money=(n:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'}).format(n/100);
function ListingSpecs({details}:{details:Pick<ListingOption,'areaSqm'|'bedrooms'|'bqRooms'|'bathrooms'|'parkingSpaces'>}){
 return <><p className="text-sm">{details.areaSqm==null?'Area not specified':details.areaSqm+' m²'} · {details.bedrooms??'—'} beds · {details.bathrooms??'—'} baths · {details.parkingSpaces??'—'} parking</p><p className="text-sm">Boys’ Quarters (BQ): {details.bqRooms==null?'Not specified':details.bqRooms===0?'None':details.bqRooms+' room'+(details.bqRooms===1?'':'s')}</p></>;
}
function ListingOptions({snapshot,removed}:{snapshot:Snapshot;removed:boolean}){
 const options=snapshot.variants||[];
 const available=(option:ListingOption)=>!removed&&snapshot.listingStatus==='available'&&snapshot.status!=='sold'&&option.availabilityStatus!=='not available';
 if(options.length<2)return <><p className="font-semibold">{money(snapshot.priceMinor)} {snapshot.priceLabel||''}</p><ListingSpecs details={snapshot}/><p className="text-sm whitespace-pre-wrap">{snapshot.description}</p></>;
 return <section aria-label="Property options" className="space-y-3">
  <h3 className="text-sm font-semibold text-emerald-800">{options.filter(available).length} of {options.length} property options available</h3>
  <div className="space-y-2">{options.map(option=><div key={option.optionNumber} className="rounded-lg border bg-slate-50 p-3 space-y-1"><div className="flex flex-wrap justify-between gap-2"><p className="text-sm font-semibold">Option {option.optionNumber} · {money(option.priceMinor)} {option.priceLabel||''}</p><span className={available(option)?"rounded-full bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-800":"rounded-full bg-slate-200 px-2 py-1 text-xs font-medium text-slate-700"}>{available(option)?'Available':'Not available'}</span></div><ListingSpecs details={option}/>{option.description&&<p className="text-sm whitespace-pre-wrap">{option.description}</p>}</div>)}</div>
  <p className="text-xs text-slate-600">Options share the listing identity but each has its own availability. Synchronization does not create or update CRM units.</p>
 </section>;
}
function Link({href,label}:{href:string;label:string}){return <a className="text-emerald-800 underline break-all" href={href} target="_blank" rel="noopener noreferrer">{label}</a>}
const field='w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const assetTypes:Record<string,string>={land:'plot',plot:'plot',house:'house',apartment:'flat',flat:'flat',commercial:'commercial'};
const categories=['house','plot','flat','commercial'];
const assetTypeFor=(type:string)=>Object.prototype.hasOwnProperty.call(assetTypes,type)?assetTypes[type]:'';
const categoryLabel=(type:string)=>{const category=assetTypeFor(type);return category?category[0].toUpperCase()+category.slice(1):'Unknown category';};
function toMinor(value:string){
 if(!/^\d+(\.\d{1,2})?$/.test(value.trim()))throw new Error('Enter a valid amount in naira, with at most two decimal places.');
 const minor=Math.round(Number(value)*100);
 if(!Number.isSafeInteger(minor)||minor<=0)throw new Error('Enter a positive amount in naira.');
 return minor;
}
function ImportUnitForm({row,onClose,onCreated}:{row:Listing;onClose:()=>void;onCreated:(unit:Unit)=>void}){
 const p=row.snapshot!;
 const rental=p.status==='rent'||p.status==='lease';
 const [estates,setEstates]=useState<Unit[]>([]),[blocks,setBlocks]=useState<Unit[]>([]);
 const [title,setTitle]=useState(p.title),[estateId,setEstateId]=useState(''),[blockId,setBlockId]=useState(''),[assetType,setAssetType]=useState(assetTypeFor(p.type));
 const [area,setArea]=useState(p.areaSqm&&p.areaSqm>0?String(p.areaSqm):''),[price,setPrice]=useState(!rental&&p.priceMinor>0?(p.priceMinor/100).toFixed(2):''),[rent,setRent]=useState(''),[bedrooms,setBedrooms]=useState(p.bedrooms===undefined?'':String(p.bedrooms)),[confirmed,setConfirmed]=useState(false);
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let active=true;Promise.all([request('/records/estate'),request('/records/block')]).then(([e,b])=>{if(active){setEstates(e.records);setBlocks(b.records);}}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[]);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();setBusy(true);setError('');
  try{
   const details={estateId,...(blockId?{blockId}:{}),assetType,areaSqm:Number(area),priceMinor:toMinor(price),...(bedrooms!==''?{bedrooms:Number(bedrooms)}:{}),...(rent!==''?{annualRentMinor:toMinor(rent)}:{})};
   const result=await request('/website-listings/'+row.id+'/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:row.revision,title:title.trim(),confirmedAvailable:confirmed,details})});
   onCreated({id:result.unitId,title:result.title,status:result.status});
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <form className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 space-y-3" onSubmit={submit}>
  <h3 className="font-semibold">Import as CRM unit</h3>
  <p className="text-xs text-slate-700">Review the suggested values and select the actual estate. The unit reference is automatically generated on save. A new available unit is created using the standard CRM workflow. Legal title clearance is still required.</p>
  {loading&&<p role="status">Loading estates and blocks…</p>}
  {!loading&&!estates.length&&<p className="text-sm text-amber-800">Create or obtain access to an estate in Property → Estates first.</p>}
  <div className="grid gap-3 sm:grid-cols-2">
   <label className="text-sm sm:col-span-2">Unit title<input className={field} required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/></label>
   <label className="text-sm">Estate *<select className={field} required value={estateId} onChange={e=>{setEstateId(e.target.value);setBlockId('');}}><option value="">Select estate</option>{estates.map(e=><option key={e.id} value={e.id}>{e.title}{e.details?.code?' · '+e.details.code:''}</option>)}</select></label>
   <label className="text-sm">Block / Phase (optional)<select className={field} disabled={!estateId} value={blockId} onChange={e=>setBlockId(e.target.value)}><option value="">No block</option>{blocks.filter(b=>b.details?.estateId===estateId).map(b=><option key={b.id} value={b.id}>{b.title}{b.details?.blockCode?' · '+b.details.blockCode:''}</option>)}</select></label>
   <label className="text-sm">Unique unit reference<input className={field+' bg-slate-50 text-slate-500'} readOnly value="Automatically assigned on save"/></label>
   <label className="text-sm">Property type *<select className={field} required value={assetType} onChange={e=>setAssetType(e.target.value)}>{categories.map(t=><option key={t} value={t}>{categoryLabel(t)}</option>)}</select></label>
   <label className="text-sm">Area (m²) *<input className={field} required type="number" min="0.01" step="any" value={area} onChange={e=>setArea(e.target.value)}/></label>
   <label className="text-sm">Sale price (₦) *<input className={field} required type="number" min="0.01" step="0.01" value={price} onChange={e=>setPrice(e.target.value)}/></label>
   <label className="text-sm">Bedrooms<input className={field} type="number" min="0" step="1" value={bedrooms} onChange={e=>setBedrooms(e.target.value)}/></label>
   <label className="text-sm">Annual rent (₦){rental?' *':' (optional)'}<input className={field} required={rental} type="number" min="0.01" step="0.01" value={rent} onChange={e=>setRent(e.target.value)}/></label>
  </div>
  {rental&&<p className="text-xs text-slate-700">For rental/lease listings, enter the verified sale price required by CRM inventory and the actual annual rent. The website asking price is not automatically treated as annual rent or sale price.</p>}
  <label className="flex items-start gap-2 text-sm"><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I confirm this unit represents actual available stock, its values are correct and it does not already exist in CRM inventory.</label>
  {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
  <div className="flex flex-wrap gap-2"><button type="submit" disabled={busy||loading||!estates.length||!confirmed} className="rounded-lg bg-emerald-800 text-white px-3 py-2 text-sm disabled:opacity-50">{busy?'Importing…':'Create and link CRM unit'}</button><button type="button" disabled={busy} className={button} onClick={onClose}>Cancel</button></div>
 </form>;
}
export default function WebsiteListingsPanel({canLink}:{canLink:boolean}){
 const [rows,setRows]=useState<Listing[]>([]),[units,setUnits]=useState<Unit[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[search,setSearch]=useState(''),[showRemoved,setShowRemoved]=useState(false),[selected,setSelected]=useState<Record<string,string>>({});
 const [importing,setImporting]=useState<string|null>(null),[notice,setNotice]=useState('');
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
 const visible=rows.filter(r=>(showRemoved||!r.removed)&&[r.snapshot?.title,r.snapshot?.location,r.snapshot?.state,r.snapshot?.listingStatus,r.snapshot?.listingId,...(r.snapshot?.variants||[]).map(option=>option.description)].join(' ').toLowerCase().includes(search.toLowerCase()));
 return <section className="space-y-4">
  <p className="text-sm text-slate-600">Listings synchronized from the property website. Administrators can link an existing unit or explicitly import an available listing as new CRM inventory. Website verification is not title clearance; subsequent website changes do not overwrite CRM inventory.</p>
  <div className="flex flex-wrap items-center gap-3"><input aria-label="Search loaded website listings" placeholder="Search loaded listings" className="rounded-lg border p-2 text-sm" value={search} onChange={e=>setSearch(e.target.value)}/><label className="text-sm"><input type="checkbox" checked={showRemoved} onChange={e=>setShowRemoved(e.target.checked)}/> Show removed</label><button className={button} disabled={busy} onClick={()=>{setSelected({});setImporting(null);setNotice('');void fetchPage();}}>Refresh</button></div>
  {error&&<p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
  {notice&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{notice}</p>}
  {busy&&<p role="status">Working…</p>}
  {!busy&&!visible.length&&<p className="rounded-lg border bg-white p-5 text-slate-600">No matching website listings on the loaded pages.</p>}
  <div className="grid gap-4 xl:grid-cols-2">{visible.map(row=>{const p=row.snapshot;return <article key={row.id} className="rounded-xl border bg-white p-4 space-y-3">
   <div className="flex flex-wrap justify-between gap-2"><h2 className="font-semibold">{p?.title||'Removed website listing'}</h2><span className="rounded-full bg-slate-100 px-3 py-1 text-xs">{row.removed?'Removed':p?.listingStatus}</span></div>
   {p&&<><p className="text-sm text-slate-600">{[p.location,p.state,categoryLabel(p.type),p.status].filter(Boolean).join(' · ')}</p><ListingOptions snapshot={p} removed={row.removed}/>
    <p className="text-sm">Website verification: {p.verificationStatus||(p.verified?'verified':'not verified')}{p.featured?' · Featured':''}</p>
    {!row.removed&&<div className="flex flex-wrap gap-3 text-sm">{p.image&&<Link href={p.image} label="Cover image"/>}{p.images?.map((href,i)=><Link key={i} href={href} label={'Gallery '+(i+1)}/>)}{p.media?.map(m=><Link key={m.id} href={m.url} label={m.name||m.type}/>)}{p.virtualTourUrl&&<Link href={p.virtualTourUrl} label="Virtual tour"/>}</div>}</>}
   <p className="text-xs text-slate-500 break-all">Website reference: {p?.listingId||row.id} · Synced {new Date(row.receivedAt).toLocaleString()}</p>
   {row.unitId&&<p className="text-sm">Linked CRM unit: {units.find(u=>u.id===row.unitId)?.title||row.unitId}</p>}
   {row.importedUnitId&&<p className="text-sm font-medium text-emerald-800">Imported into CRM Unit Inventory</p>}
   {canLink&&!row.importedUnitId&&(!row.removed||row.unitId)&&<div className="flex flex-wrap gap-2 items-center"><select aria-label="Link to CRM unit" disabled={busy||Boolean(importing)} className="max-w-full rounded border p-2 text-sm" value={selected[row.id]??row.unitId??''} onChange={e=>setSelected(old=>({...old,[row.id]:e.target.value}))}><option value="">No linked unit</option>{!row.removed&&units.map(u=><option key={u.id} value={u.id}>{u.title} ({u.status})</option>)}{row.unitId&&!units.some(u=>u.id===row.unitId)&&<option value={row.unitId}>{row.unitId}</option>}</select><button className={button} disabled={busy||Boolean(importing)||selected[row.id]===undefined} onClick={()=>void link(row)}>Save link</button></div>}
   {canLink&&!row.unitId&&!row.importedUnitId&&!row.removed&&p&&<>{row.importBlockReason?<p className="text-xs text-slate-600">{row.importBlockReason}</p>:importing===row.id?<ImportUnitForm key={row.id+':'+row.revision} row={row} onClose={()=>setImporting(null)} onCreated={unit=>{setUnits(old=>[unit,...old.filter(u=>u.id!==unit.id)]);setRows(old=>old.map(r=>r.id===row.id?{...r,unitId:unit.id,importedUnitId:unit.id,importBlockReason:'This website listing has already been imported'}:r));setImporting(null);setNotice(unit.title+' imported and linked. Open Property → Unit Inventory to manage it.');}}/>:<button type="button" className="rounded-lg bg-emerald-800 text-white px-3 py-2 text-sm disabled:opacity-50" disabled={busy||Boolean(importing)} onClick={()=>{setNotice('');setImporting(row.id);}}>Import as CRM unit</button>}</>}
  </article>})}</div>
  {cursor&&<button className={button} disabled={busy} onClick={()=>void fetchPage(cursor)}>Load more listings</button>}
 </section>;
}
