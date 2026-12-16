'use client';
import {useEffect,useState} from 'react';
import {apiFetch} from '@/lib/api';

export type FileCapabilities=Record<string,{read:boolean;write:boolean}>;
type FileRow={id:string;name:string;category:string;size:number;sha256:string;createdAt:string};
type Signature={id:string;kind:string;status:string;fileId:string;fileSha256:string;renewalEnd?:string;expiresAt:string;clientSignature?:{name:string;signedAt:string};companySignature?:{name:string;signedAt:string}};
const root='/backend/v1/oik';
const btn='rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50';
const input='rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const pretty=(s:string)=>s.replace(/_/g,' ');
async function call(path:string,method='GET',body?:unknown){
 const res=await apiFetch(root+path,{method,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const data=await res.json().catch(()=>({}));if(!res.ok)throw Error(data.error||'Request failed');return data;
}
function encode(file:File):Promise<string>{return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('Could not read file'));r.readAsDataURL(file);});}
export function RecordArtifacts({module,id,status,role,caps}:{module:string;id:string;status:string;role:string;caps:FileCapabilities}){
 const path='/records/'+module+'/'+id;
 const [files,setFiles]=useState<FileRow[]>([]),[sigs,setSigs]=useState<Signature[]>([]);
 const categories=Object.keys(caps).filter(k=>caps[k].write);
 const [category,setCategory]=useState(categories[0]||''),[file,setFile]=useState<File|null>(null),[fileId,setFileId]=useState(''),[kind,setKind]=useState(module==='tenancy'?'tenancy_agreement':'subscription_form'),[renewal,setRenewal]=useState('');
 const [sign,setSign]=useState<Signature|null>(null),[name,setName]=useState(''),[password,setPassword]=useState(''),[otp,setOtp]=useState(''),[consent,setConsent]=useState(false);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const signatureEnabled=['subscription','tenancy'].includes(module)&&['buyer','legal','admin'].includes(role);
 const printable=(module==='purchase_receipt'&&status==='confirmed')||(module==='allocation'&&status==='issued');
 const fileEnabled=Object.keys(caps).length>0;
 async function refresh(){if(fileEnabled)setFiles((await call(path+'/files')).files);if(signatureEnabled)setSigs((await call(path+'/signatures')).signatures);}
 useEffect(()=>{refresh().catch(e=>setError(e.message));},[path]); // a record change remounts this panel
 async function run(fn:()=>Promise<void>,success:string){setBusy(true);setError('');setMessage('');try{await fn();await refresh();setMessage(success);}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function upload(e:React.FormEvent){e.preventDefault();if(!file||!category)return;if(file.size>2500000){setError('Files must be no larger than 2.5 MB');return;}await run(async()=>{await call(path+'/files','POST',{category,name:file.name,base64:await encode(file)});setFile(null);},'File saved securely.');}
 async function request(e:React.FormEvent){e.preventDefault();await run(async()=>{await call(path+'/signatures','POST',{fileId,kind,...(renewal?{renewalEnd:renewal}:{})});setFileId('');},'Signature requested.');}
 function clearSign(){setSign(null);setName('');setPassword('');setOtp('');setConsent(false);}
 async function submit(e:React.FormEvent){e.preventDefault();if(!sign)return;await run(async()=>{try{await call(path+'/signatures/'+sign.id+'/sign','POST',{name,password,otp,consent,documentHash:sign.fileSha256});clearSign();}finally{setPassword('');setOtp('');}},'Electronic signature recorded.');}
 if(!fileEnabled&&!signatureEnabled&&!printable)return null;
 return <section className="mt-5 space-y-5 border-t pt-4 text-sm">
  {!!error&&<p role="alert" className="text-red-700">{error}</p>}{!!message&&<p role="status" className="text-emerald-800">{message}</p>}
  {printable&&<a className={btn+' inline-block'} href={root+path+'/pdf'}>Download {module==='purchase_receipt'?'receipt':'allocation letter'} PDF</a>}
  {fileEnabled&&<div><h3 className="mb-2 font-semibold">Secure documents</h3>
   {files.length===0&&<p className="text-slate-500">No accessible attachments.</p>}
   {files.map(f=><div key={f.id} className="flex flex-wrap items-center gap-2 border-b py-2"><span className="min-w-0 flex-1 break-all"><b>{f.name}</b><br/><span className="text-xs text-slate-500">{pretty(f.category)} · {Math.ceil(f.size/1024)} KB · File ID: {f.id}</span></span><a href={root+path+'/files/'+f.id+'/download'} className={btn}>Download</a><button className={btn} onClick={()=>navigator.clipboard.writeText(f.id).then(()=>setMessage('File ID copied.')).catch(()=>setError('Copy the displayed file ID manually.'))}>Copy ID</button></div>)}
   {categories.length>0&&!(module==='title_document'&&status!=='pending')&&!(module==='client_document'&&status!=='draft')&&<form onSubmit={upload} className="mt-3 flex flex-wrap items-center gap-2"><label className="sr-only" htmlFor={'category-'+id}>Document type</label><select id={'category-'+id} className={input} value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(c=><option key={c} value={c}>{pretty(c)}</option>)}</select><input aria-label="Select file" required type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e=>setFile(e.target.files?.[0]||null)}/><button className={btn} disabled={busy||!file}>Upload</button><p className="w-full text-xs text-slate-500">PDF, PNG or JPEG · 2.5 MB maximum · encrypted and private</p></form>}
  </div>}
  {signatureEnabled&&<div><h3 className="mb-2 font-semibold">Electronic agreements</h3>
   {sigs.length===0&&<p className="text-slate-500">No electronic signing requests.</p>}
   {sigs.map(s=><div key={s.id} className="mb-2 rounded-lg border bg-slate-50 p-3"><div className="flex flex-wrap justify-between gap-2"><b className="capitalize">{pretty(s.kind)}</b><span className="capitalize">{pretty(s.status)}</span></div>{s.renewalEnd&&<p>Renewal end: {s.renewalEnd.slice(0,10)}</p>}<p className="break-all text-xs text-slate-600">PDF SHA-256: {s.fileSha256}</p>{[s.clientSignature,s.companySignature].filter(Boolean).map((v,i)=><p key={i} className="text-xs">Signed: {v!.name} · {new Date(v!.signedAt).toLocaleString()}</p>)}<div className="mt-2 flex flex-wrap gap-2">{s.status!=='cancelled'&&<a className={btn} href={root+path+'/signatures/'+s.id+'/document'}>Review original PDF</a>}{s.status==='completed'&&<a className={btn} href={root+path+'/signatures/'+s.id+'/certificate'}>Signing certificate</a>}{((role==='buyer'&&s.status==='awaiting_client')||(role==='legal'&&s.status==='awaiting_company'))&&<button className={btn} onClick={()=>{clearSign();setSign(s);}}>Sign agreement</button>}{role==='legal'&&['awaiting_client','awaiting_company'].includes(s.status)&&<button className={btn} disabled={busy} onClick={()=>{if(window.confirm('Cancel this signing request?'))void run(async()=>{await call(path+'/signatures/'+s.id+'/cancel','POST');},'Request cancelled.');}}>Cancel request</button>}</div></div>)}
   {role==='legal'&&<form onSubmit={request} className="mt-3 flex flex-wrap gap-2"><select aria-label="Agreement type" className={input} value={kind} onChange={e=>setKind(e.target.value)}>{(module==='tenancy'?['tenancy_agreement']:['subscription_form','purchase_contract']).map(k=><option key={k} value={k}>{pretty(k)}</option>)}</select><select aria-label="Agreement PDF" required className={input} value={fileId} onChange={e=>setFileId(e.target.value)}><option value="">Select uploaded agreement PDF</option>{files.filter(f=>f.category==='agreement').map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select>{module==='tenancy'&&['active','renewal_due','arrears'].includes(status)&&<label>Renewal end <input required type="date" className={input} value={renewal} onChange={e=>setRenewal(e.target.value)}/></label>}<button className={btn} disabled={busy||!fileId}>Request signatures</button></form>}
   {sign&&<form onSubmit={submit} className="mt-3 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4"><b>Confirm electronic signature</b><p>Download and review the exact PDF before recording your signature. Use a fresh authenticator code, different from the one used to sign in.</p><a className="underline" href={root+path+'/signatures/'+sign.id+'/document'}>Review agreement PDF</a><div className="grid gap-2 sm:grid-cols-3"><input className={input} aria-label="Registered full name" placeholder="Registered full name" required value={name} onChange={e=>setName(e.target.value)}/><input className={input} aria-label="Password" type="password" placeholder="Password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/><input className={input} aria-label="Fresh authenticator code" placeholder="6-digit authenticator code" inputMode="numeric" pattern="[0-9]{6}" required value={otp} onChange={e=>setOtp(e.target.value)}/></div><label className="flex items-start gap-2"><input type="checkbox" required checked={consent} onChange={e=>setConsent(e.target.checked)}/> I have reviewed this document and intend to sign it electronically.</label><div className="flex gap-2"><button className={btn} disabled={busy||!consent}>Confirm signature</button><button type="button" className={btn} onClick={clearSign}>Cancel</button></div></form>}
  </div>}
 </section>;
}
export function MailQueuePanel(){
 const [data,setData]=useState<{configured:boolean;jobs:any[]}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function refresh(){setError('');try{setData(await call('/mail'));}catch(e){setError((e as Error).message);}}
 useEffect(()=>{void refresh();},[]);
 async function retry(id:string){setBusy(true);try{await call('/mail/'+id+'/retry','POST');await refresh();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <section className="mt-5 rounded-xl border bg-white p-4"><div className="flex items-center justify-between"><h2 className="font-semibold">Email delivery queue</h2><button className={btn} onClick={refresh}>Refresh</button></div>{error&&<p role="alert" className="text-red-700">{error}</p>}{data&&<><p className="my-2 text-sm text-slate-600">{data.configured?'SMTP configuration present; delivery is processed by the scheduled worker.':'SMTP not enabled/configured. Notifications remain queued.'}</p><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Type','Record','Status','Attempts','Last error',''].map((h,i)=><th key={i} className="p-2">{h}</th>)}</tr></thead><tbody>{data.jobs.map(j=><tr className="border-t" key={j._id}><td className="p-2">{pretty(j.kind)}</td><td className="p-2">{pretty(j.module)} · {j.recordId}</td><td className="p-2">{j.status}</td><td className="p-2">{j.attempts}</td><td className="p-2">{j.lastError||'—'}</td><td className="p-2">{['failed','skipped'].includes(j.status)&&<button className={btn} disabled={busy} onClick={()=>retry(j._id)}>Retry</button>}</td></tr>)}</tbody></table>{!data.jobs.length&&<p className="text-sm text-slate-500">No queued emails.</p>}</div></>}</section>;
}
