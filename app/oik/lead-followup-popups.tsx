'use client';

import {useEffect,useRef,useState} from 'react';
import {BellRing,X} from 'lucide-react';
import {followupRefreshDelay} from '@/lib/oik-visible-refresh.mjs';

type Alert={key:string;leadId:string;leadName:string;action:string;dueAt:string;minutesUntil:number;management?:boolean;staffName?:string;dateOnly?:boolean};
const STORAGE_KEY='oik-followup-popup-dismissed-v1';
const readDismissals=():string[]=>{
 try{const list:unknown=JSON.parse(localStorage.getItem(STORAGE_KEY)||'[]');return Array.isArray(list)?list.filter((entry):entry is string=>typeof entry==='string'&&/^[a-f0-9]{64}$/.test(entry)).slice(-200):[];}catch{return [];}
};

export default function LeadFollowupPopups({onOpenLeads}:{onOpenLeads:(id:string)=>void}){
 const [alerts,setAlerts]=useState<Alert[]>([]);
 const [dismissed,setDismissed]=useState<string[]>([]);
 const dismissalRef=useRef<string[]>([]);
 useEffect(()=>{
  let stopped=false,inFlight=false,controller:AbortController|null=null,timer:number|undefined,delay=120000;
  const active=()=>document.visibilityState==='visible'&&document.hasFocus();
  const clear=()=>{if(timer!==undefined){window.clearTimeout(timer);timer=undefined;}};
  const arm=()=>{clear();if(!stopped&&active())timer=window.setTimeout(()=>void poll(),delay);};
  const syncDismissals=()=>{const saved=readDismissals();dismissalRef.current=Array.from(new Set([...dismissalRef.current,...saved])).slice(-200);setDismissed(dismissalRef.current);};
  syncDismissals();
  const poll=async()=>{
   clear();if(stopped||inFlight||!active())return;
   inFlight=true;controller=new AbortController();
   try{
    // A passive read: never renew the user's security session or trigger email delivery.
    const res=await fetch('/backend/v1/oik/lead-followup-alerts',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
    if(res.status===401||res.status===403){stopped=true;setAlerts([]);return;}
    if(!res.ok)throw Error('Unable to check follow-up reminders');
    const data=await res.json();if(!stopped){const next=Array.isArray(data.alerts)?data.alerts:[];setAlerts(next);delay=followupRefreshDelay(next);}
   }catch{delay=120000;}
   finally{inFlight=false;controller=null;arm();}
  };
  void poll();
  const onFocus=()=>{if(active())void poll();else clear();};
  const onStorage=(event:StorageEvent)=>{if(event.key===STORAGE_KEY)syncDismissals();};
  window.addEventListener('focus',onFocus);window.addEventListener('blur',onFocus);document.addEventListener('visibilitychange',onFocus);window.addEventListener('storage',onStorage);
  return()=>{stopped=true;controller?.abort();clear();window.removeEventListener('focus',onFocus);window.removeEventListener('blur',onFocus);document.removeEventListener('visibilitychange',onFocus);window.removeEventListener('storage',onStorage);};
 },[]);
 function dismiss(key:string){
  const next=Array.from(new Set([...dismissalRef.current,...readDismissals(),key])).slice(-200);
  dismissalRef.current=next;setDismissed(next);
  try{localStorage.setItem(STORAGE_KEY,JSON.stringify(next));}catch{/* Still dismiss within this tab if storage is unavailable. */}
 }
 const visible=alerts.filter(alert=>!dismissed.includes(alert.key)).slice(0,5);
 if(!visible.length)return null;
 return <aside aria-label="Lead follow-up reminders" className="fixed bottom-4 right-4 z-[70] max-h-[70vh] w-[calc(100%-2rem)] max-w-sm space-y-2 overflow-y-auto">
  {visible.map(alert=><article key={alert.key} className="rounded-xl border border-amber-300 bg-white p-4 text-slate-900 shadow-xl">
   <div className="flex items-start gap-3">
    <div className="rounded-full bg-amber-100 p-2 text-amber-800"><BellRing className="h-5 w-5" aria-hidden="true"/></div>
    <div className="min-w-0 flex-1" role="status" aria-live="polite">
     <h2 className="font-semibold">{alert.management?'Missed team follow-up':alert.minutesUntil>0?'Upcoming lead follow-up':alert.minutesUntil===0?'Lead follow-up due now':'Lead follow-up overdue'}</h2>
     <p className="mt-1 break-words text-sm font-medium">{alert.leadName}</p>
     {alert.staffName&&<p className="mt-1 break-words text-xs font-medium">Assigned to: {alert.staffName}</p>}
     <p className="mt-1 break-words text-sm">{alert.action}</p>
     <p className="mt-2 text-xs text-slate-600">{new Date(alert.dueAt).toLocaleString('en-NG',{timeZone:'Africa/Lagos',dateStyle:'medium',...(alert.dateOnly?{}:{timeStyle:'short' as const})})} {alert.dateOnly?'(end of day, WAT)':'WAT'}</p>
     <p className="mt-1 text-xs font-semibold text-amber-800">{alert.minutesUntil>0?'Due in '+alert.minutesUntil+' minute'+(alert.minutesUntil===1?'':'s'):alert.minutesUntil===0?'Due now':Math.abs(alert.minutesUntil)+' minute'+(alert.minutesUntil===-1?'':'s')+' overdue'}</p>
    </div>
    <button type="button" onClick={()=>dismiss(alert.key)} aria-label="Dismiss follow-up reminder" className="rounded-md p-1 text-slate-500 hover:bg-slate-100 focus-visible:ring-2 focus-visible:ring-emerald-600"><X className="h-5 w-5" aria-hidden="true"/></button>
   </div>
   <button type="button" onClick={()=>{dismiss(alert.key);onOpenLeads(alert.leadId);}} className="mt-3 w-full rounded-lg bg-emerald-800 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-900 focus-visible:ring-2 focus-visible:ring-emerald-600">Open lead</button>
  </article>)}
 </aside>;
}
