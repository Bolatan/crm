'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {apiFetch} from '@/lib/api';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';

type Ticket={id:string;title:string|null;category:string|null;assignmentType:string|null;updatedAt:string|null;createdAt:string|null};
type Activity={id:string;type:string;body:string|null;authorType:string|null;createdAt:string|null};
type Page<T>={items:T[];nextCursor:string|null;partial:boolean};
type Detail={ticketId:string;category:string|null;assignmentType:string|null;mine:boolean;ambiguousAssignment:boolean;memberMapped:boolean;replyMode:'disabled'|'test'|'live';handoffMode:'disabled'|'test'|'live'};
type Action='reply'|'assign'|'close';
type Operation={status:string;message:string;duplicate?:boolean};
async function request<T>(path:string,body?:object):Promise<T>{
 const r=await apiFetch('/backend/v1/oik/chat/desk/inbox'+path,{cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 const d=await r.json();if(!r.ok)throw new Error(d.error||'Desk request failed');return d as T;
}
const path=(id:string)=>'/'+encodeURIComponent(id);
const query=(cursor?:string|null)=>cursor?'?cursor='+encodeURIComponent(cursor):'';
const stamp=(value:string|null)=>value?new Date(value).toLocaleString():'';
function merge<T extends {id:string}>(old:T[],fresh:T[]){return Array.from(new Map([...old,...fresh].map(item=>[item.id,item])).values());}
export default function DeskInbox(){
 const [tickets,setTickets]=useState<Ticket[]>([]),[listCursor,setListCursor]=useState<string|null>(null),[listPartial,setListPartial]=useState(false),[listError,setListError]=useState(''),[listBusy,setListBusy]=useState(false),[lastRefresh,setLastRefresh]=useState('');
 const [selected,setSelected]=useState(''),[input,setInput]=useState(''),[detail,setDetail]=useState<Detail|null>(null),[activities,setActivities]=useState<Activity[]>([]),[activityCursor,setActivityCursor]=useState<string|null>(null),[activityPartial,setActivityPartial]=useState(false),[activityError,setActivityError]=useState(''),[detailError,setDetailError]=useState('');
 const [draft,setDraft]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[feedback,setFeedback]=useState(''),[operationError,setOperationError]=useState(''),[reviewRequired,setReviewRequired]=useState(false);
 const [detailBusy,setDetailBusy]=useState(false);
 const selection=useRef(''),listFlight=useRef(false),detailFlight=useRef(false),operationFlight=useRef(false);
 const requestRef=useRef<{ticket:string;action:Action;text:string;id:string}|null>(null);
 const refreshList=useCallback(async(cursor?:string|null)=>{
  if(listFlight.current)return;listFlight.current=true;setListBusy(true);setListError('');
  try{const d=await request<Page<Ticket>>(query(cursor));setTickets(old=>merge(cursor?old:[],d.items));setListCursor(d.nextCursor);setListPartial(d.partial);setLastRefresh(new Date().toLocaleTimeString());}
  catch(e){setListError((e as Error).message);}finally{listFlight.current=false;setListBusy(false);}
 },[]);
 const refreshTicket=useCallback(async(id:string,cursor?:string|null)=>{
  if(!id||detailFlight.current)return;detailFlight.current=true;setDetailBusy(true);
  if(!cursor){setDetailError('');setDetail(null);}
  setActivityError('');
  try{
   if(!cursor){const state=await request<Detail>(path(id));if(selection.current!==id)return;setDetail(state);}
   try{const d=await request<Page<Activity>>(path(id)+'/activities'+query(cursor));if(selection.current===id){setActivities(old=>merge(cursor?old:[],d.items).sort((a,b)=>(a.createdAt||'').localeCompare(b.createdAt||'')));setActivityCursor(d.nextCursor);setActivityPartial(d.partial);}}
   catch(e){if(selection.current===id)setActivityError((e as Error).message);}
  }catch(e){if(selection.current===id)setDetailError((e as Error).message);}
  finally{detailFlight.current=false;setDetailBusy(false);}
 },[]);
 useEffect(()=>{void refreshList();const t=setInterval(()=>{if(document.visibilityState==='visible'&&!operationFlight.current)void refreshList();},45000);return()=>clearInterval(t);},[refreshList]);
 useEffect(()=>{selection.current=selected;setDetail(null);setActivities([]);setActivityCursor(null);setActivityPartial(false);setDetailError('');setActivityError('');setDraft('');setConfirmed(false);setFeedback('');setOperationError('');setReviewRequired(false);requestRef.current=null;
  if(selected)void refreshTicket(selected);
  const t=setInterval(()=>{if(document.visibilityState==='visible'&&!operationFlight.current)void refreshTicket(selected);},45000);return()=>clearInterval(t);
 },[selected,refreshTicket]);
 function select(id:string){if(busy||detailBusy)return;setSelected(id);}
 function openTicket(){let id=input.trim();if(id.startsWith('https://')){try{const u=new URL(id);id=u.hostname==='desk.botpress.cloud'?(u.pathname.split('/').find(p=>/^tkt_[A-Za-z0-9_-]{1,100}$/.test(p))||''):'';}catch{id='';}}
  if(!/^tkt_[A-Za-z0-9_-]{1,100}$/.test(id)){setListError('Enter the exact Desk ticket ID or Desk ticket URL');return;}
  if(selected===id)void refreshTicket(id);else select(id);
 }
 async function act(action:Action){
  if(!detail||!confirmed||busy||operationFlight.current||reviewRequired)return;
  const ticket=detail.ticketId,text=action==='reply'?draft.trim():'';
  if(action==='reply'&&!text)return;
  const old=requestRef.current,id=old?.ticket===ticket&&old.action===action&&old.text===text?old.id:crypto.randomUUID();
  requestRef.current={ticket,action,text,id};operationFlight.current=true;setBusy(true);setConfirmed(false);setFeedback('');setOperationError('');
  try{
   const result=await request<Operation>(path(ticket)+'/operation',{id,action,text,confirmed:true});
   if(selection.current===ticket){setFeedback(result.message+' ('+result.status+')');if(result.status==='accepted'&&action==='reply')setDraft('');if(result.status!=='verified')setReviewRequired(true);if(result.status==='verified'||result.status==='accepted')requestRef.current=null;void refreshTicket(ticket);}
  }catch(e){if(selection.current===ticket){setOperationError((e as Error).message+' — check the ticket in Desk before retrying.');setReviewRequired(true);}}
  finally{operationFlight.current=false;setBusy(false);}
 }
 const canReply=Boolean(detail?.mine&&detail.category&&detail.category!=='closed'&&!detail.ambiguousAssignment&&detail.replyMode!=='disabled');
 const canAssign=Boolean(detail?.memberMapped&&!detail.ambiguousAssignment&&!detail.mine&&detail.category!=='closed'&&detail.assignmentType!=='admin'&&(detail.assignmentType==='bot'||detail.category==='triage'||detail.category==='automated')&&detail.handoffMode!=='disabled');
 const canClose=Boolean(detail?.mine&&detail.category&&detail.category!=='closed'&&detail.handoffMode!=='disabled');
 return <main className="mx-auto max-w-7xl p-4 sm:p-8">
  <header className="mb-4 flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-semibold">Botpress Desk inbox</h1><p className="text-sm text-slate-600">Live Desk tickets, independent of website Runtime transcripts.</p></div><a href="https://desk.botpress.cloud/" target="_blank" rel="noreferrer" className="text-sm text-blue-700 underline">Open Botpress Desk</a></header>
  <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
   <aside className="rounded-xl border bg-white p-4 space-y-3"><div className="flex items-center justify-between"><h2 className="font-semibold">Tickets</h2><Button size="sm" variant="outline" disabled={listBusy} onClick={()=>void refreshList()}>Refresh</Button></div>
    <form className="space-y-2" onSubmit={e=>{e.preventDefault();openTicket();}}><label className="block text-sm" htmlFor="desk-ticket-input">Ticket ID or Desk link</label><input id="desk-ticket-input" value={input} onChange={e=>setInput(e.target.value)} placeholder="tkt_…" className="w-full rounded border px-3 py-2 text-sm"/><Button type="submit" disabled={!input.trim()||busy||detailBusy}>Open ticket</Button></form>
    {listError&&<p role="alert" className="text-sm text-amber-800">{listError}. You can still open an exact ticket ID.</p>}
    {lastRefresh&&<p className="text-xs text-slate-500">Refreshed {lastRefresh} · updates every 45 seconds while visible</p>}
    {!listBusy&&!listError&&!tickets.length&&<p className="text-sm text-slate-500">No tickets returned.</p>}
    <div className="space-y-2 max-h-[60vh] overflow-auto">{tickets.map(ticket=><button key={ticket.id} type="button" disabled={busy||detailBusy} onClick={()=>select(ticket.id)} className={'block w-full rounded border p-3 text-left text-sm '+(selected===ticket.id?'border-emerald-500 bg-emerald-50':'hover:bg-slate-50')}><p className="font-medium break-words">{ticket.title||ticket.id}</p><p className="text-xs text-slate-500">{ticket.category||'Status unknown'} · {ticket.assignmentType||'Assignment unknown'}</p><p className="text-xs text-slate-500">{stamp(ticket.updatedAt)}</p></button>)}</div>
    {listCursor&&<Button variant="outline" size="sm" disabled={listBusy} onClick={()=>void refreshList(listCursor)}>Load more tickets</Button>}
    {listPartial&&<p className="text-xs text-amber-800">Desk returned more records without a supported continuation. Use Desk for the remaining tickets.</p>}
   </aside>
   <section className="rounded-xl border bg-white p-4 space-y-4">
    {!selected?<p className="text-slate-500">Select a ticket or enter its exact ID.</p>:<>
     <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold break-all">{selected}</h2><Button variant="outline" size="sm" disabled={detailBusy||busy} onClick={()=>void refreshTicket(selected)}>Refresh ticket</Button></div>
     {detailError&&<p role="alert" className="text-sm text-red-700">{detailError}</p>}
     {detailBusy&&!detail&&<p className="text-sm text-slate-500">Verifying ticket…</p>}
     {detail&&<div className="rounded border bg-slate-50 p-3 text-sm space-y-1"><p>Status: <b>{detail.category||'Unknown'}</b> · Assignment: <b>{detail.mine?'You':detail.assignmentType||'Unknown'}</b></p><p>Reply mode: {detail.replyMode} · Handoff mode: {detail.handoffMode}</p>{!detail.memberMapped&&<p className="text-amber-800">Your CRM user is not mapped to a Desk member. Configure the existing agent mapping before replying or taking over.</p>}</div>}
     <h3 className="font-semibold">Ticket activity</h3>
     {activityError&&<p role="alert" className="text-sm text-amber-800">{activityError}. Review the full activity in Desk before replying.</p>}
     {activityPartial&&<p className="text-xs text-amber-800">Activity pagination is not supported by the advertised tool. Review the complete transcript in Desk.</p>}
     <div className="space-y-2 max-h-[50vh] overflow-auto">{activities.map(a=><article key={a.id} className="rounded border p-3 text-sm"><p className="mb-1 text-xs text-slate-500">{a.type}{a.authorType?' · '+a.authorType:''} · {stamp(a.createdAt)}</p><p className="whitespace-pre-wrap break-words">{a.body||'Non-text activity — view in Desk'}</p></article>)}{!activities.length&&!activityError&&!detailBusy&&<p className="text-sm text-slate-500">No activities returned.</p>}</div>
     {activityCursor&&<Button size="sm" variant="outline" disabled={detailBusy||busy} onClick={()=>void refreshTicket(selected,activityCursor)}>Load more activity</Button>}
     {feedback&&<p role="status" className="rounded bg-slate-100 p-3 text-sm">{feedback}</p>}{operationError&&<p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-800">{operationError}</p>}
     {reviewRequired&&<div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-3 text-sm"><p>Inspect the ticket and visitor widget. Do not resend a message that may already have arrived.</p><Button variant="outline" size="sm" onClick={()=>{setReviewRequired(false);void refreshTicket(selected);}}>I checked Desk</Button></div>}
     {detail&&<div className="border-t pt-4 space-y-3"><label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy||reviewRequired}/>I verified this is the intended Desk ticket and understand that API acceptance is not proof of visitor delivery.</label>
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!confirmed||!canAssign||busy||detailBusy||reviewRequired} onClick={()=>void act('assign')}>Assign to me</Button><Button variant="outline" disabled={!confirmed||!canClose||busy||detailBusy||reviewRequired} onClick={()=>void act('close')}>Close ticket</Button></div>
      <p className="text-xs text-slate-500">Closing is not proof that AI resumed. Test a fresh visitor message. Use Desk if a tool is unavailable.</p>
      <Textarea aria-label="Customer reply" placeholder="Write a customer reply…" value={draft} onChange={e=>setDraft(e.target.value)} maxLength={4000} disabled={!canReply||busy||reviewRequired}/>
      <Button disabled={!confirmed||!canReply||!draft.trim()||busy||detailBusy||reviewRequired} onClick={()=>void act('reply')}>Send Desk reply</Button>
      {!canReply&&<p className="text-xs text-slate-500">Replies require a mapped human member, verified assignment and enabled reply mode.</p>}</div>}
    </>}
   </section>
  </div>
 </main>;
}
