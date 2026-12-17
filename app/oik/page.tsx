'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RecordArtifacts,MailQueuePanel,type FileCapabilities } from './artifacts-panel';
import { apiFetch, signOut } from '@/lib/api';
import { Building2, ChevronDown, ChevronRight, ClipboardCheck, LayoutDashboard, LogOut, Menu, Search, ShieldCheck, X } from 'lucide-react';

type Cell={scope:string;create:boolean;edit:boolean;delete:boolean;export:boolean;approve:boolean};
type Field={label:string,type:string,required?:boolean,options?:string[],module?:string};
type RecordRow={id:string,title:string,status:string,details:Record<string,any>,amountMinor?:number,paidMinor?:number};
type Meta={role:string,roles:Record<string,string>,modules:Record<string,string>,permissions:Record<string,Cell>,fields:Record<string,Record<string,Field>>,actions:Record<string,string[][]>,banks:{id:string,label:string}[],privacyNotice:string|null;fileCapabilities:Record<string,FileCapabilities>};
type Staff={id:string,name:string,email?:string,role:string,team?:string,active?:boolean,clientId?:string};
type Matrix=Record<string,Record<string,Cell>>;
const base='/backend/v1/oik';
const groups=[
 ['Overview','dashboard','reports'],
 ['Sales','lead','opportunity','client','company','referral','inspection'],
 ['Property','estate','block','property_unit','due_diligence','resale','tenancy','maintenance'],
 ['Transactions','subscription','payment_plan','purchase_receipt','allocation','title_document','client_document'],
 ['Service & Compliance','ticket','marketing_item','privacy_request'],
 ['Administration','users','permissions','audit','migration'],
];
const pretty=(s:string)=>s.replace(/_/g,' ').replace(/^./,x=>x.toUpperCase());
const money=(v:number)=>new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'}).format(v/100);
const render=(v:any):string=>v==null?'—':typeof v==='boolean'?(v?'Yes':'No'):typeof v==='object'?JSON.stringify(v):String(v);
async function call(path:string,method='GET',body?:any){
 const res=await apiFetch(base+path,{method,headers:{'Content-Type':'application/json'},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw new Error(data.error||'Request failed');
 return data;
}
const inputClass='w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600';
const buttonClass='rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-50';
const secondary='rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50';
const editable:Record<string,string[]>={
 estate:['class','lifecycle','location','lga','state','grossArea','netArea','priceBasis','titleRoute','launchDate','layoutReference','accessRoad'],
 block:['unitCount','sizeBand'],property_unit:['areaSqm','premiumFlags','bedrooms','condition','annualRentMinor','serviceChargeMinor','furnishing','handoverDate'],
 lead:['interest','nextAction','nextActionDate','value','consentBasis','consentDate','consentEvidence'],
 client:['address','diaspora','consentBasis','consentDate','consentEvidence'],company:['sector'],opportunity:['probability','closeDate'],referral:['contact','agreementReference','commissionBasis'],inspection:['scheduledAt','inspectionType'],ticket:['description'],maintenance:['assignee','costMinor','issue'],privacy_request:['owner','dueAt'],
};
const archiveKinds=['lead','referral','opportunity','ticket','privacy_request'];
const createRoles:Record<string,string[]>={due_diligence:['legal'],title_document:['legal'],subscription:['telesales','telesales_supervisor'],allocation:['sales_head'],client_document:['legal'],tenancy:['facility'],purchase_receipt:['telesales','telesales_supervisor','sales_head','facility']};
const roleAction:Record<string,string[]>={
 verify_kyc:['legal'],confirm:['finance'],verify:['legal'],issue:['legal'],attend:['field_sales','facility'],no_show:['field_sales','facility'],approve:['compliance','legal'],reject:['compliance','finance'],publish:['sales_head','telesales','telesales_supervisor','field_sales'],reserve:['telesales','telesales_supervisor'],disclosure:['telesales','telesales_supervisor'],inspection:['telesales','telesales_supervisor'],list:['sales_head'],
};
function RecordForm({meta,module,row,onClose,onSaved}:{meta:Meta,module:string,row?:RecordRow,onClose:()=>void,onSaved:()=>void}){
 const fields=Object.entries(meta.fields[module]||{}).filter(([key])=>!row||editable[module]?.includes(key));
 const [title,setTitle]=useState(row?.title||'');
 const [values,setValues]=useState<Record<string,any>>(row?.details?Object.fromEntries(fields.map(([k])=>[k,row.details[k]])):{});
 const [references,setReferences]=useState<Record<string,RecordRow[]>>({});
 const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 useEffect(()=>{
  const modules=Array.from(new Set(Object.values(meta.fields[module]||{}).map(f=>f.module).filter((x):x is string=>!!x)));
  Promise.all(modules.map(async m=>[m,await call('/records/'+m).then(d=>d.records).catch(()=>[])] as const)).then(entries=>setReferences(Object.fromEntries(entries)));
 },[meta,module]);
 async function save(e:React.FormEvent){
  e.preventDefault();setBusy(true);setError('');
  try{
   const details=Object.fromEntries(Object.entries(values).filter(([,v])=>v!==''&&v!==undefined&&v!==null));
   await call('/records/'+module+(row?'/'+row.id:''),row?'PATCH':'POST',{title,details});onSaved();onClose();
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <div className="fixed inset-0 z-50 overflow-auto bg-slate-950/50 p-4 sm:p-8"><form onSubmit={save} className="mx-auto max-w-3xl rounded-2xl bg-white p-5 shadow-xl">
  <div className="mb-5 flex items-center justify-between"><h2 className="text-lg font-semibold">{row?'Edit':'Create'} {meta.modules[module]}</h2><button type="button" className={secondary} onClick={onClose}>Close</button></div>
  {!row&&<label className="mb-4 block text-sm font-medium">Name / title<input className={inputClass} required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/></label>}
  <div className="grid gap-4 sm:grid-cols-2">{fields.map(([key,f])=>{
   const choices=f.type==='reference'?(references[f.module||'']||[]).map(x=>({id:x.id,label:x.title+' · '+pretty(x.status)})):f.type==='bank'?meta.banks:(f.options||[]).map(o=>({id:o,label:pretty(o)}));
   const v=values[key]??'';
   return <label key={key} className="block text-sm font-medium text-slate-700">{f.label}{f.required?' *':''}
    {['select','reference','bank'].includes(f.type)?<select className={inputClass} required={!row&&f.required} value={v} onChange={e=>setValues(old=>({...old,[key]:e.target.value}))}><option value="">Select…</option>{choices.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select>
    :f.type==='boolean'?<input className="ml-3" type="checkbox" checked={!!v} onChange={e=>setValues(old=>({...old,[key]:e.target.checked}))}/>
    :<input className={inputClass} type={f.type==='date'?(key==='scheduledAt'?'datetime-local':'date'):f.type==='number'?'number':f.type==='email'?'email':'text'} min={f.type==='number'?0:undefined} step={f.type==='number'?'any':undefined} required={!row&&f.required} value={f.type==='date'&&v?String(v).slice(0,key==='scheduledAt'?16:10):v} onChange={e=>setValues(old=>({...old,[key]:f.type==='number'?(e.target.value===''?'':Number(e.target.value)):e.target.value}))}/>}
   </label>;
  })}</div>
  {module==='lead'||module==='client'?<p className="mt-4 text-xs text-slate-500">Record the lawful basis at collection. {meta.privacyNotice&&<a className="underline" href={meta.privacyNotice} target="_blank" rel="noreferrer">Privacy notice</a>}</p>:null}
  {error&&<p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
  <button disabled={busy} className={buttonClass+' mt-5'}>{busy?'Saving…':'Save record'}</button>
 </form></div>;
}
function PermissionGrid({meta}:{meta:Meta}){
 const [matrix,setMatrix]=useState<Matrix>({});const [caps,setCaps]=useState<Matrix>({});const [selected,setSelected]=useState('telesales');const [error,setError]=useState('');const [busy,setBusy]=useState('');
 useEffect(()=>{call('/permissions').then(d=>{setMatrix(d.matrix);setCaps(d.ceilings);}).catch(e=>setError(e.message));},[]);
 async function update(m:string,p:Cell){setBusy(m);setError('');try{const data=await call('/permissions/'+selected+'/'+m,'PUT',p);setMatrix(a=>({...a,[selected]:{...a[selected],[m]:data.cell}}));}catch(e){setError((e as Error).message);}finally{setBusy('');}}
 return <><div className="mb-4 max-w-sm"><label className="text-sm font-medium">Role<select className={inputClass} value={selected} onChange={e=>setSelected(e.target.value)}>{Object.entries(meta.roles).map(([r,l])=><option key={r} value={r}>{l}</option>)}</select></label></div>
 <p className="mb-3 text-sm text-slate-500">Changes apply immediately to every account in the role. Departmental restrictions cannot be expanded beyond the blueprint.</p>
 {error&&<p className="text-red-700">{error}</p>}<div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-100"><tr><th className="p-3">Module</th><th className="p-3">Visibility</th>{['Create','Edit','Delete','Export','Approve'].map(a=><th key={a} className="p-3">{a}</th>)}</tr></thead><tbody>
 {Object.entries(matrix[selected]||{}).map(([m,p])=><tr key={m} className="border-t"><td className="p-3">{meta.modules[m]}</td><td className="p-2"><select className={inputClass} disabled={!!busy||selected==='admin'} value={p.scope} onChange={e=>update(m,{...p,scope:e.target.value})}>{['none','own','team','all'].filter((x,i,a)=>i<=a.indexOf(caps[selected][m].scope)).map(x=><option key={x}>{x}</option>)}</select></td>{(['create','edit','delete','export','approve'] as const).map(k=><td key={k} className="p-3"><input aria-label={meta.modules[m]+' '+k} type="checkbox" checked={p[k]} disabled={!!busy||selected==='admin'||p.scope==='none'||!caps[selected][m][k]} onChange={e=>update(m,{...p,[k]:e.target.checked})}/></td>)}</tr>)}</tbody></table></div></>;
}
function UsersPanel({meta}:{meta:Meta}){
 const [users,setUsers]=useState<Staff[]>([]);const [clients,setClients]=useState<RecordRow[]>([]);const [name,setName]=useState('');const [email,setEmail]=useState('');const [r,setR]=useState('telesales');const [team,setTeam]=useState('');const [clientId,setClientId]=useState('');const [error,setError]=useState('');const [token,setToken]=useState('');
 const refresh=()=>call('/users').then(d=>setUsers(d.users)).catch(e=>setError(e.message));
 useEffect(()=>{refresh();call('/records/client').then(d=>setClients(d.records)).catch(()=>{});},[]);
 async function change(id:string,data:any){setError('');try{const result=await call('/users/'+id,'PATCH',data);if(result.inviteToken)setToken(window.location.origin+'/login?invite='+result.inviteToken);await refresh();}catch(e){setError((e as Error).message);}}
 async function create(e:React.FormEvent){e.preventDefault();setError('');try{const result=await call('/users','POST',{name,email,role:r,team,clientId});setToken(window.location.origin+'/login?invite='+result.inviteToken);setName('');setEmail('');await refresh();}catch(e){setError((e as Error).message);}}
 return <><form onSubmit={create} className="mb-5 grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-2"><h2 className="font-semibold sm:col-span-2">Invite named user</h2><input required className={inputClass} placeholder="Full name" value={name} onChange={e=>setName(e.target.value)}/><input required type="email" className={inputClass} placeholder="Email address" value={email} onChange={e=>setEmail(e.target.value)}/><select className={inputClass} value={r} onChange={e=>setR(e.target.value)}>{Object.entries(meta.roles).filter(([key])=>key!=='admin').map(([key,label])=><option value={key} key={key}>{label}</option>)}</select><input className={inputClass} placeholder="Team" value={team} onChange={e=>setTeam(e.target.value)}/>{r==='buyer'&&<select required className={inputClass} value={clientId} onChange={e=>setClientId(e.target.value)}><option value="">Select client</option>{clients.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select>}<button className={buttonClass}>Generate invitation</button></form>
 {token&&<div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm"><p>Share this single-use, 24-hour invitation privately with the verified user.</p><input className={inputClass+' mt-2'} readOnly value={token}/><button className={secondary+' mt-2'} onClick={()=>navigator.clipboard.writeText(token)}>Copy link</button><button className={secondary+' ml-2'} onClick={()=>setToken('')}>Hide</button></div>}
 {error&&<p className="mb-3 text-red-700">{error}</p>}{users.map(u=><div key={u.id} className="mb-3 grid gap-3 rounded-xl border bg-white p-4 lg:grid-cols-4 lg:items-center"><div><b>{u.name}</b><p className="text-xs text-slate-500">{u.email}</p></div><select className={inputClass} disabled={u.role==='admin'} value={u.role} onChange={e=>change(u.id,{role:e.target.value})}>{Object.entries(meta.roles).filter(([k])=>k!=='admin'||u.role==='admin').map(([key,label])=><option key={key} value={key}>{label}</option>)}</select><span className="text-sm">{u.team||'No team'} · {u.active?'Active':'Suspended'}</span><div className="flex flex-wrap gap-2"><button disabled={u.role==='admin'} className={secondary} onClick={()=>change(u.id,{active:!u.active})}>{u.active?'Suspend / revoke':'Restore'}</button><button disabled={u.role==='admin'} className={secondary} onClick={()=>change(u.id,{resetPassword:true})}>Reset invitation</button><button disabled={u.role==='admin'} className={secondary} onClick={()=>{const t=window.prompt('Team name',u.team||'');if(t!==null)change(u.id,{team:t});}}>Team</button></div></div>)}</>;
}
function MigrationPanel(){
 const [data,setData]=useState<any>(null);const [error,setError]=useState('');const [mapping,setMapping]=useState<Record<string,string>>({});
 const refresh=()=>call('/migration').then(setData).catch(e=>setError(e.message));
 useEffect(()=>{refresh();},[]);
 async function link(unitId:string){setError('');try{await call('/migration/link-unit','POST',{unitId,estateId:mapping[unitId]});await refresh();}catch(e){setError((e as Error).message);}}
 async function code(estateId:string){const value=window.prompt('Enter verified unique estate code');if(!value)return;try{await call('/migration/estate-code','POST',{estateId,code:value});await refresh();}catch(e){setError((e as Error).message);}}
 if(!data)return <p>{error||'Checking existing data…'}</p>;
 return <><p className="mb-4 text-sm text-slate-600">Reconcile unit references against registered layouts and historical payments against bank statements before cutover. Nothing here automatically confirms a title, payment or client identity.</p>{error&&<p className="text-sm text-red-700">{error}</p>}<div className="mb-4 grid gap-3 sm:grid-cols-3">{[['Units',data.totalUnits],['Unlinked units',data.unlinkedUnits.length],['Leads missing lawful basis',data.missingConsent],['Legacy sales',data.legacySales],['Legacy receipts',data.legacyReceipts],['Legacy rentals',data.legacyRentals]].map(([label,value])=><div key={label} className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-500">{label}</p><b className="text-2xl">{value}</b></div>)}</div><h2 className="mb-2 font-semibold">Estate codes</h2>{data.estates.map((e:any)=><div key={e.id} className="mb-2 flex items-center justify-between rounded-lg border bg-white p-3"><span>{e.title} · {e.code||'No code'}</span>{!e.code&&<button className={secondary} onClick={()=>code(e.id)}>Set code</button>}</div>)}<h2 className="mb-2 mt-5 font-semibold">Link existing units</h2>{data.unlinkedUnits.map((u:any)=><div key={u.id} className="mb-2 grid gap-2 rounded-lg border bg-white p-3 sm:grid-cols-3"><span>{u.reference||u.title} · {u.estateName||'No estate'} · {u.status}</span><select className={inputClass} value={mapping[u.id]||''} onChange={e=>setMapping(m=>({...m,[u.id]:e.target.value}))}><option value="">Verified estate</option>{data.estates.filter((e:any)=>e.code).map((e:any)=><option key={e.id} value={e.id}>{e.title}</option>)}</select><button disabled={!mapping[u.id]} className={secondary} onClick={()=>link(u.id)}>Link record</button></div>)}</>;
}
function AuditPanel(){const [events,setEvents]=useState<any[]>([]);const [err,setErr]=useState('');useEffect(()=>{call('/audit').then(d=>setEvents(d.events)).catch(e=>setErr(e.message));},[]);return <><p className="text-sm text-red-700">{err}</p><div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full text-left text-sm"><thead><tr>{['Timestamp','Role','Actor','Action','Module','Record','IP','Result','Reason'].map(x=><th className="p-3" key={x}>{x}</th>)}</tr></thead><tbody>{events.map(e=><tr key={e._id} className="border-t">{[new Date(e.createdAt).toLocaleString(),e.role,e.actor,e.action,e.module,e.recordId,e.ip,e.result,e.reason].map((v,i)=><td key={i} className="p-3">{render(v)}</td>)}</tr>)}</tbody></table></div></>;}
function Dashboard({meta}:{meta:Meta}){
 const [data,setData]=useState<Record<string,any>>({});const [notices,setNotices]=useState<any[]>([]);const [err,setErr]=useState('');useEffect(()=>{call('/dashboard').then(d=>{setData(d.metrics);setNotices(d.notices||[]);}).catch(e=>setErr(e.message));},[]);
 return <><p className="mb-4 text-sm text-slate-600">Records within your assigned scope. Weekly activity reflects the last seven days.</p>{err&&<p className="text-red-700">{err}</p>}{notices.length>0&&<div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4"><h2 className="mb-2 font-semibold">Workflow notifications</h2>{notices.map(n=><div key={n._id} className="border-t border-amber-100 py-2 text-sm"><b>{n.title}</b><p>{n.message}</p></div>)}</div>}<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{Object.entries(data).map(([m,d])=><section key={m} className="rounded-2xl border bg-white p-5"><p className="text-sm font-medium text-slate-600">{meta.modules[m]}</p><p className="my-2 text-3xl font-semibold tabular-nums">{d.count}</p><p className="mb-3 text-xs text-slate-500">{d.weekly} added this week</p>{Object.entries(d.byStatus||{}).map(([k,v])=><div className="flex justify-between border-t py-1.5 text-sm" key={k}><span>{pretty(k)}</span><b>{String(v)}</b></div>)}{d.confirmedMinor!==undefined&&<p className="mt-2 font-semibold text-emerald-800">Confirmed: {money(d.confirmedMinor)}</p>}{d.overdue!==undefined&&<p className="text-amber-700">Response overdue: {d.overdue}</p>}{d.arrears!==undefined&&<p className="text-amber-700">In arrears: {d.arrears}</p>}</section>)}</div></>;
}
function PasswordPanel({onClose}:{onClose:()=>void}){
 const [currentPassword,setCurrent]=useState(''),[password,setPassword]=useState(''),[otp,setOtp]=useState(''),[err,setErr]=useState(''),[busy,setBusy]=useState(false);
 async function save(e:React.FormEvent){e.preventDefault();setBusy(true);setErr('');try{const response=await fetch('/backend/v1/auth/change-password',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({currentPassword,password,otp})});const data=await response.json();if(!response.ok)throw Error(data.error);window.location.assign('/login');}catch(e){setErr((e as Error).message);}finally{setBusy(false);}}
 return <div className="fixed inset-0 z-50 bg-slate-950/50 p-6"><form onSubmit={save} className="mx-auto max-w-md space-y-4 rounded-xl bg-white p-5"><h2 className="text-lg font-semibold">Change password</h2><label className="block text-sm">Current password<input className={inputClass} required type="password" autoComplete="current-password" value={currentPassword} onChange={e=>setCurrent(e.target.value)}/></label><label className="block text-sm">New password<input className={inputClass} required type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)}/></label><p className="text-xs text-slate-500">Use at least 12 characters, including uppercase, lowercase, a number and a symbol.</p><label className="block text-sm">Fresh authenticator code<input className={inputClass} required inputMode="numeric" maxLength={6} pattern="[0-9]{6}" value={otp} onChange={e=>setOtp(e.target.value)}/></label>{err&&<p role="alert" className="text-sm text-red-700">{err}</p>}<button disabled={busy} className={buttonClass}>Save and sign out</button><button type="button" className={secondary+' ml-2'} onClick={onClose}>Cancel</button></form></div>;
}
export default function OikWorkspace(){
 const [meta,setMeta]=useState<Meta|null>(null);const [module,setModule]=useState('dashboard');const [records,setRecords]=useState<RecordRow[]>([]);const [search,setSearch]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState(false);const [form,setForm]=useState<{row?:RecordRow}|null>(null);const [opened,setOpened]=useState<string|null>(null);const [nav,setNav]=useState(false);const [passwordForm,setPasswordForm]=useState(false);
 const menuButton=useRef<HTMLButtonElement>(null);
 const headerRef=useRef<HTMLElement>(null);
 useEffect(()=>{
  if(!nav)return;
  const outside=(e:PointerEvent)=>{if(e.target instanceof Node&&!headerRef.current?.contains(e.target))setNav(false);};
  const desktop=window.matchMedia('(min-width: 1024px)');
  const closeOnDesktop=()=>{if(desktop.matches)setNav(false);};
  document.addEventListener('pointerdown',outside);desktop.addEventListener('change',closeOnDesktop);closeOnDesktop();
  return()=>{document.removeEventListener('pointerdown',outside);desktop.removeEventListener('change',closeOnDesktop);};
 },[nav]);
 const refresh=useCallback(async()=>{if(!meta?.fields[module])return;setBusy(true);setError('');try{const data=await call('/records/'+module);setRecords(data.records);}catch(e){setRecords([]);setError((e as Error).message);}finally{setBusy(false);}},[meta,module]);
 useEffect(()=>{call('/meta').then(setMeta).catch(e=>setError(e.message));},[]);
 useEffect(()=>{setRecords([]);setOpened(null);setSearch('');refresh();},[refresh]);
 if(!meta)return <main className="p-8"><h1 className="text-xl font-bold">OiK Client & Property Management</h1><p className="mt-3 text-slate-600">{error||'Loading workspace…'}</p>{error&&<a href="/" className="underline">Return to existing CRM</a>}</main>;
 const p=meta.permissions[module];const filtered=records.filter(x=>[x.title,x.status,JSON.stringify(x.details)].join(' ').toLowerCase().includes(search.toLowerCase()));
 const closeNav=()=>{setNav(false);menuButton.current?.focus();};
 const select=(m:string)=>{setModule(m);if(nav)closeNav();setForm(null);setError('');};
 async function act(row:RecordRow,action:string[],archive=false){let value:any; if(archive){if(!window.confirm('Archive this record? It will remain in the audit history.'))return;}else if(action[2]){value=window.prompt(action[1]+' — enter '+action[2]);if(value===null)return;}else if(!window.confirm(action[1]+'?'))return;setBusy(true);try{await call('/records/'+module+'/'+row.id+(archive?'/archive':'/actions/'+action[0]),'POST',{value});await refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function assign(row:RecordRow){try{const d=await call('/assignees');const choices=(d.users as Staff[]).map(x=>x.name+' ('+x.role+') — '+x.id).join('\n');const id=window.prompt('Paste the staff ID from the list:\n'+choices);if(id)await call('/records/'+module+'/'+row.id+'/assign','POST',{userId:id.trim()});await refresh();}catch(e){setError((e as Error).message);}}
 const navigation=<>
  {groups.map(([g,...mods])=>{const visible=mods.filter(m=>meta.permissions[m]&&meta.permissions[m].scope!=='none');return visible.length>0&&<section key={g} className="mb-4"><p className="mb-1 px-3 text-xs font-medium uppercase tracking-wider text-emerald-300">{g}</p>{visible.map(m=><button type="button" key={m} onClick={()=>select(m)} aria-current={module===m?'page':undefined} className={(module===m?'bg-white/15 text-white ':'text-emerald-100 hover:bg-white/10 ')+'mb-0.5 flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300'}><span>{meta.modules[m]}</span>{module===m&&<ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true"/>}</button>)}</section>;})}
  <div className="border-t border-emerald-800 pt-2">
   {(['admin','cx'].includes(meta.role)&&meta.permissions.ticket?.scope==='all'&&meta.permissions.ticket?.edit)&&<a href="/conversations" className="flex min-h-[44px] items-center rounded-lg px-3 text-sm text-emerald-100 hover:bg-white/10">Conversations</a>}
   <button type="button" className="flex min-h-[44px] w-full items-center rounded-lg px-3 text-left text-sm text-emerald-100 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-emerald-300" onClick={()=>{setNav(false);setPasswordForm(true);}}>Change password</button>
   <button type="button" className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 text-left text-sm text-emerald-100 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-emerald-300" onClick={signOut}><LogOut className="h-4 w-4" aria-hidden="true"/>Sign out</button>
  </div>
 </>;
 return <div className="min-h-screen bg-slate-50 text-slate-900 lg:flex">
 <aside className="hidden w-64 shrink-0 border-r border-emerald-900 bg-emerald-950 p-4 text-white lg:sticky lg:top-0 lg:block lg:h-screen lg:overflow-y-auto">
  <div className="mb-6 flex items-center gap-3"><Building2 className="h-7 w-7 shrink-0 text-emerald-300" aria-hidden="true"/><div><b className="text-lg">OiK Investments</b><p className="text-xs text-emerald-200">Client & property management</p></div></div>
  <nav aria-label="Workspace modules">{navigation}</nav>
 </aside>
 <main className="min-w-0 flex-1">
  <header ref={headerRef} className="sticky top-0 z-30 border-b bg-white shadow-sm lg:static lg:shadow-none" onKeyDown={e=>{if(e.key==='Escape'&&nav){e.preventDefault();closeNav();}}}>
   <div className="flex min-h-[64px] items-center justify-between gap-2 px-3 py-2 sm:px-4 lg:px-8">
    <div className="flex min-w-0 flex-1 items-center gap-2.5">
     <Building2 className="h-6 w-6 shrink-0 text-emerald-800 lg:hidden" aria-hidden="true"/>
     <ShieldCheck className="hidden h-5 w-5 shrink-0 text-emerald-800 lg:block" aria-hidden="true"/>
     <div className="min-w-0">
      <p className="truncate text-base font-semibold leading-tight lg:hidden" title="OiK Investments">OiK Investments</p>
      <p className="truncate text-xs text-slate-600 lg:text-sm" title={meta.roles[meta.role]||meta.role}>{meta.roles[meta.role]||meta.role}</p>
     </div>
    </div>
    <button ref={menuButton} type="button" aria-label={nav?'Close module navigation':'Open module navigation'} aria-expanded={nav} aria-controls="oik-mobile-navigation" onClick={()=>setNav(open=>!open)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 lg:hidden">{nav?<X className="h-5 w-5" aria-hidden="true"/>:<Menu className="h-5 w-5" aria-hidden="true"/>}</button>
   </div>
   <nav id="oik-mobile-navigation" aria-label="Workspace modules" className={(nav?'block ':'hidden ')+'absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-t border-emerald-800 bg-emerald-950 p-3 text-white shadow-lg lg:hidden'}>{navigation}</nav>
  </header>
 <section className="p-4 lg:p-8"><div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-semibold tracking-tight">{meta.modules[module]}</h1>{meta.fields[module]&&p.create&&(!createRoles[module]||createRoles[module].includes(meta.role))&&<button className={buttonClass} onClick={()=>setForm({})}>+ Add record</button>}</div>
 {error&&<div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
 {module==='dashboard'||module==='reports'?<><Dashboard meta={meta}/>{module==='dashboard'&&meta.role==='admin'&&<MailQueuePanel/>}</>:module==='permissions'?<PermissionGrid meta={meta}/>:module==='users'?<UsersPanel meta={meta}/>:module==='audit'?<AuditPanel/>:module==='migration'?<MigrationPanel/>:<>
 <div className="mb-4 flex flex-wrap gap-2"><div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border bg-white px-3"><Search className="h-4 w-4 text-slate-400"/><input className="w-full py-2 text-sm outline-none" placeholder="Search records" value={search} onChange={e=>setSearch(e.target.value)}/></div><button className={secondary} onClick={refresh}>Refresh</button>{p.export&&<a className={secondary} href={base+'/export/'+module}>Export JSON</a>}</div>
 {busy&&<p className="mb-3 text-sm text-slate-500">Loading…</p>}{!busy&&!filtered.length&&<div className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">No records in your scope.</div>}
 {module==='opportunity'&&<div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-5">{['enquiry','qualified','offer','won','lost'].map(s=><div key={s} className="rounded-lg border bg-white p-3"><p className="text-xs text-slate-500">{pretty(s)}</p><b className="text-xl">{filtered.filter(r=>r.status===s).length}</b></div>)}</div>}
 {filtered.map(row=><article key={row.id} className="mb-3 overflow-hidden rounded-xl border bg-white"><button className="flex w-full items-center justify-between gap-3 p-4 text-left" onClick={()=>setOpened(opened===row.id?null:row.id)}><div className="min-w-0"><p className="truncate font-semibold">{row.title}</p><p className="mt-1 text-xs text-slate-500">{row.amountMinor?money(row.amountMinor):''} {row.details.step?' · Step '+row.details.step+'/8':''}</p></div><span className={'rounded-full px-3 py-1 text-xs font-medium '+(row.details.titleLocked?'bg-red-100 text-red-800':'bg-emerald-50 text-emerald-800')}>{row.details.titleLocked?'Title locked · '+pretty(row.status):pretty(row.status)}</span><ChevronDown className="h-4 w-4 shrink-0 text-slate-500"/></button>
 {opened===row.id&&<div className="border-t p-4"><dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">{Object.entries(row.details).filter(([k])=>!['controlRevision','receiptRevision','planRevision'].includes(k)).map(([key,v])=><div key={key}><dt className="text-xs font-medium text-slate-500">{meta.fields[module]?.[key]?.label||pretty(key)}</dt><dd className="break-words">{key.endsWith('Minor')&&typeof v==='number'?money(v):render(v)}</dd></div>)}</dl>{row.paidMinor!==undefined&&row.paidMinor>0&&<p className="mt-3 text-sm font-semibold">Confirmed payments: {money(row.paidMinor)}</p>}
 <div className="mt-4 flex flex-wrap gap-2">{p.edit&&editable[module]&&<button className={secondary} onClick={()=>setForm({row})}>Edit</button>}{p.edit&&['admin','sales_head','telesales_supervisor'].includes(meta.role)&&['lead','client','inspection','subscription','opportunity','ticket','maintenance'].includes(module)&&<button className={secondary} onClick={()=>assign(row)}>Assign</button>}{(meta.actions[module]||[]).filter(a=>{const approval=['verify_kyc','confirm','verify','issue','approve','reject'].includes(a[0]);return (approval?p.approve:p.edit)&&(!roleAction[a[0]]||roleAction[a[0]].includes(meta.role));}).map(a=><button key={a[0]} disabled={busy} className={secondary} onClick={()=>act(row,a)}>{a[1]}</button>)}{p.delete&&archiveKinds.includes(module)&&<button className={secondary+' text-red-700'} onClick={()=>act(row,[],true)}>Archive</button>}</div>
 <RecordArtifacts module={module} id={row.id} status={row.status} role={meta.role} caps={meta.fileCapabilities?.[module]||{}}/>
 </div>}</article>)}</>}
 </section></main>
 {passwordForm&&<PasswordPanel onClose={()=>setPasswordForm(false)}/>}
 {form&&<RecordForm meta={meta} module={module} row={form.row} onClose={()=>setForm(null)} onSaved={refresh}/>}
 </div>;
}
