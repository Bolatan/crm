'use client';
import {useCallback,useEffect,useState} from 'react';
import {apiFetch} from '@/lib/api';
import {Mail} from 'lucide-react';

const base='/backend/v1/oik';
const secondary='rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const input='w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';
const formatDate=(value:string,dateOnly=false)=>new Date(value).toLocaleString('en-NG',{timeZone:'Africa/Lagos',dateStyle:'medium',...(dateOnly?{}:{timeStyle:'short' as const})})+(dateOnly?' (end of day, WAT)':' WAT');
type Counts={overdue:number;today:number;upcoming:number;completed:number;rescheduled:number;cancelled:number;lateCompleted:number;totalLateMinutes:number};
type Item={key:string;leadId:string;leadName:string;staffName:string;action:string;dueAt:string;dateOnly:boolean;state:'overdue'|'today'|'upcoming'};
type Snapshot={asOf:string;totals:Counts;staff:(Counts&{id:string;name:string})[];items:Item[];truncated:boolean;historyDays:number};
type History={id:string;action:string;dueAt:string;dateOnly:boolean;outcome:string;note:string;authorName:string;createdAt:string;overdueMinutes:number;rescheduledTo?:string};
async function request(path:string,body?:unknown,passive=false){
 const res=passive?await fetch(base+path,{credentials:'same-origin',cache:'no-store'}):await apiFetch(base+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw Error(data.error||'Unable to load follow-ups');
 return data;
}
// Keep this action in the Dashboard/Reports header, independent of loading the
// table or charts. The server still checks the manager's live scope and SMTP.
export function FollowupReportEmailAction(){
 const [emailSending,setEmailSending]=useState(false),[emailStatus,setEmailStatus]=useState(''),[emailError,setEmailError]=useState('');
 async function sendEmail(){if(emailSending)return;setEmailSending(true);setEmailStatus('');setEmailError('');
  try{const result=await request('/lead-followup-management/email',{});if(!result.accepted)throw Error('SMTP acceptance not confirmed');setEmailStatus('Report accepted by SMTP for '+result.recipient+'. Check your inbox and spam folder.');}
  catch(e){setEmailError((e as Error).message);}finally{setEmailSending(false);}
 }
 return <div className="flex w-full max-w-md flex-col items-start gap-2 sm:w-auto sm:items-end">
  <button type="button" className="inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-900 disabled:opacity-50" disabled={emailSending} aria-busy={emailSending} onClick={()=>void sendEmail()}><Mail className="h-4 w-4 shrink-0" aria-hidden="true"/>{emailSending?'Sending follow-up report…':'Send follow-up report to my email'}</button>
  {emailStatus&&<p role="status" className="rounded-md bg-emerald-50 p-2 text-sm text-emerald-900">{emailStatus}</p>}
  {emailError&&<p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-700">{emailError}</p>}
 </div>;
}
export default function FollowupManagement({canExport,onOpenLead}:{canExport:boolean;onOpenLead:(id:string)=>void}){
 const [data,setData]=useState<Snapshot|null>(null),[error,setError]=useState(''),[filter,setFilter]=useState('all'),[staff,setStaff]=useState(''),[page,setPage]=useState(0);
 const [loading,setLoading]=useState(true);
 useEffect(()=>{let active=true,inFlight=false;
  async function refresh(){if(!active||inFlight||document.visibilityState!=='visible')return;inFlight=true;
   try{const next=await request('/lead-followup-management',undefined,true);if(active){setData(next);setError('');}}
   catch(e){if(active){setError((e as Error).message);setData(null);}}
   finally{inFlight=false;if(active)setLoading(false);}
  }
  void refresh();const timer=window.setInterval(refresh,60000);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
  return()=>{active=false;window.clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
 },[]);
 const rows=(data?.items||[]).filter(r=>(filter==='all'||r.state===filter)&&(!staff||r.staffName.toLowerCase().includes(staff.toLowerCase())));
 const pages=Math.max(1,Math.ceil(rows.length/15)),currentPage=Math.min(page,pages-1);
 const c=data?.totals,rate=c&&c.completed+c.cancelled+c.rescheduled?Math.round(100*c.completed/(c.completed+c.cancelled+c.rescheduled)):null;
 return <section className="mb-5 space-y-4 rounded-xl border bg-white p-4" aria-label="Lead follow-up oversight">
  <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold text-lg">Lead follow-up oversight</h2><p className="text-xs text-slate-600">Current assignments · Recorded outcomes over the last 30 days</p></div><div className="flex flex-wrap gap-2">{canExport&&<><a className={secondary} href={base+'/lead-followup-management/export?format=csv'}>CSV</a><a className={secondary} href={base+'/lead-followup-management/export?format=xlsx'}>Excel</a></>}</div></div>
  {loading&&<p className="text-sm text-slate-500">Loading follow-ups…</p>}{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  {data&&c&&<>{data.truncated&&<p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900">Showing up to 2,000 schedules and 2,000 recorded outcomes in your scope. Counts may be incomplete.</p>}
  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">{[['Outstanding',c.overdue+c.today+c.upcoming],['Overdue',c.overdue],['Due today',c.today],['Completed (30d)',c.completed],['Completion % (30d)',rate===null?'—':rate+'%'],['Average late completion',c.lateCompleted?Math.round(c.totalLateMinutes/c.lateCompleted)+' min':'—']].map(([label,value])=><div key={label} className={'rounded-lg border p-3 '+(label==='Overdue'?'bg-red-50 text-red-800':'bg-slate-50')}><p className="text-xs font-medium">{label}</p><p className="mt-1 text-lg font-semibold tabular-nums">{value}</p></div>)}</div>
  <p className="text-xs text-slate-600">Completion rate is completed ÷ recorded outcomes (including cancellations and reschedules). No historical completion data is inferred.</p>
  <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-xs text-slate-600">{['Assigned staff','Overdue','Due today','Future','Completed','Rescheduled','Cancelled'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{data.staff.map(s=><tr key={s.id} className="border-b"><td className="p-2 font-medium">{s.name}</td><td className="p-2 font-semibold text-red-700">{s.overdue}</td><td className="p-2">{s.today}</td><td className="p-2">{s.upcoming}</td><td className="p-2">{s.completed}</td><td className="p-2">{s.rescheduled}</td><td className="p-2">{s.cancelled}</td></tr>)}</tbody></table></div>
  <div className="flex flex-wrap gap-2"><select aria-label="Follow-up status" className={input+' sm:w-auto'} value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}><option value="overdue">Overdue</option><option value="today">Due today</option><option value="upcoming">Future</option><option value="all">All outstanding</option></select><input aria-label="Filter assigned staff" className={input+' sm:w-auto'} value={staff} onChange={e=>{setStaff(e.target.value);setPage(0);}} placeholder="Filter by staff"/></div>
  <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-xs text-slate-600">{['Lead','Assigned staff','Next action','Scheduled follow-up date (WAT)','Status'].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{rows.slice(currentPage*15,(currentPage+1)*15).map(r=><tr key={r.key} className="border-b align-top"><td className="p-2"><button className="text-left font-medium text-emerald-800 underline" onClick={()=>onOpenLead(r.leadId)}>{r.leadName}</button></td><td className="p-2">{r.staffName}</td><td className="p-2 max-w-xs whitespace-pre-wrap break-words">{r.action}</td><td className="p-2 whitespace-nowrap">{formatDate(r.dueAt,r.dateOnly)}</td><td className={'p-2 '+(r.state==='overdue'?'font-medium text-red-700':'')}>{r.state==='today'?'Due today':r.state==='overdue'?Math.max(0,Math.floor((+new Date(data.asOf)-+new Date(r.dueAt))/60000))+' min overdue':'Future'}</td></tr>)}</tbody></table></div>
  {!rows.length&&<p className="text-sm text-slate-500">No matching outstanding follow-ups.</p>}{pages>1&&<div className="flex items-center justify-between gap-2"><button className={secondary} disabled={!currentPage} onClick={()=>setPage(currentPage-1)}>Previous</button><p className="text-xs">{currentPage+1} of {pages}</p><button className={secondary} disabled={currentPage+1>=pages} onClick={()=>setPage(currentPage+1)}>Next</button></div>}
  <p className="text-xs text-slate-500">Last updated {formatDate(data.asOf)} · Refreshes when this page is visible and the session remains valid.</p></>}
 </section>;
}
export function FollowupHistory({id,followupKey,canEdit,onSaved,onReschedule}:{id:string;followupKey?:string;canEdit:boolean;onSaved:()=>void;onReschedule:()=>void}){
 const [history,setHistory]=useState<History[]>([]),[cursor,setCursor]=useState<string|null>(null),[note,setNote]=useState(''),[outcome,setOutcome]=useState('completed'),[saving,setSaving]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const path='/records/lead/'+id;
 const load=useCallback(async(before?:string)=>{setLoading(true);setError('');try{const data=await request(path+'/followup-history'+(before?'?before='+encodeURIComponent(before):''));setHistory(old=>before?[...old,...data.history]:data.history);setCursor(data.nextCursor);}catch(e){setError((e as Error).message);}finally{setLoading(false);}},[path]);
 useEffect(()=>{void load();},[load,followupKey]);
 async function save(e:React.FormEvent){e.preventDefault();if(!followupKey||!note.trim()||saving)return;setSaving(true);setError('');try{await request(path+'/followup-outcome',{key:followupKey,outcome,note});setNote('');onSaved();await load();}catch(e){setError((e as Error).message);}finally{setSaving(false);}}
 return <section className="mt-5 space-y-3 rounded-xl border bg-slate-50 p-4"><h3 className="font-semibold">Follow-up history</h3>
 {canEdit&&followupKey&&<form className="space-y-2" onSubmit={save}><label className="block text-sm">Outcome<select className={input} value={outcome} onChange={e=>setOutcome(e.target.value)}><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></label><label className="block text-sm">Outcome / reason<textarea className={input} required maxLength={4000} rows={3} value={note} onChange={e=>setNote(e.target.value)}/></label><div className="flex flex-wrap gap-2"><button disabled={saving||!note.trim()} className="rounded-lg bg-emerald-800 px-3 py-2 text-sm text-white disabled:opacity-50">{saving?'Saving…':'Record outcome'}</button><button type="button" className={secondary} onClick={onReschedule}>Reschedule / edit next action</button></div></form>}
 {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
 {loading&&!history.length?<p className="text-sm text-slate-500">Loading history…</p>:!history.length&&!error?<p className="text-sm text-slate-500">No follow-up outcomes recorded yet.</p>:null}
 {history.map(h=><article className="rounded-lg border bg-white p-3 text-sm" key={h.id}><div className="flex flex-wrap justify-between"><b className="capitalize">{h.outcome}</b><span className="text-xs text-slate-500">{formatDate(h.createdAt)}</span></div><p className="mt-1 break-words">{h.action} · {formatDate(h.dueAt,h.dateOnly)}</p><p className="text-xs text-slate-600">{h.authorName||'Staff member'}{h.overdueMinutes>0?' · '+h.overdueMinutes+' min overdue':''}</p>{h.rescheduledTo&&<p className="text-xs">New deadline: {formatDate(h.rescheduledTo)}</p>}<p className="mt-1 whitespace-pre-wrap break-words">{h.note}</p></article>)}
 {cursor&&<button className={secondary} disabled={loading} onClick={()=>void load(cursor)}>Load older outcomes</button>}
 </section>;
}
