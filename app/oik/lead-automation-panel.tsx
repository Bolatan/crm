'use client';
import {useEffect,useState} from 'react';
import {apiFetch} from '@/lib/api';
type Staff={id:string;name:string;role:string;team:string};
type Settings={autoAssign:boolean;followups:boolean;staffIds:string[]};
const base='/backend/v1/oik/lead-automation';
async function call(method='GET',data?:Settings,path=''){
 const res=await apiFetch(base+path,{method,headers:{'Content-Type':'application/json'},...(data?{body:JSON.stringify(data)}:{})});
 const r=await res.json().catch(()=>({}));if(!res.ok)throw Error(r.error||'Unable to load automation settings');return r;
}
export default function LeadAutomationPanel({roles}:{roles:Record<string,string>}){
 const [settings,setSettings]=useState<Settings|null>(null),[users,setUsers]=useState<Staff[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>{call().then(d=>{setSettings(d.config);setUsers(d.staff);}).catch(e=>setError(e.message));},[]);
 async function save(e:React.FormEvent){e.preventDefault();if(!settings)return;setBusy(true);setError('');setNotice('');try{await call('PUT',settings);setNotice('Lead automation settings saved.');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 return <section className="space-y-3 rounded-xl border bg-white p-4"><h2 className="font-semibold">Lead automation</h2><p className="text-sm text-slate-600">Configure round-robin assignment and internal reminders. Automated actions never infer consent or send promotional email.</p>
 {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}{notice&&<p role="status" className="text-sm text-emerald-900">{notice}</p>}
 {!settings?<p className="text-sm">Loading settings…</p>:<form onSubmit={save} className="space-y-4">
 <label className="flex gap-2 items-start text-sm font-medium"><input type="checkbox" checked={settings.autoAssign} onChange={e=>setSettings(s=>s&&({...s,autoAssign:e.target.checked}))}/> Automatically assign unassigned incoming enquiries (website and connected social forms) to the selected sales staff</label>
 <fieldset className="rounded-lg border p-3"><legend className="px-1 text-sm font-medium">Round-robin assignment pool</legend>{!users.length&&<p className="text-sm text-slate-500">No active eligible sales staff.</p>}{users.map(u=><label key={u.id} className="flex items-center gap-2 py-1 text-sm"><input type="checkbox" checked={settings.staffIds.includes(u.id)} onChange={e=>setSettings(s=>s&&({...s,staffIds:e.target.checked?[...s.staffIds,u.id]:s.staffIds.filter(id=>id!==u.id)}))}/>{u.name} — {roles[u.role]||u.role}{u.team?' · '+u.team:''}</label>)}{settings.staffIds.filter(id=>!users.some(u=>u.id===id)).map(id=><label key={id} className="flex gap-2 text-sm text-amber-800"><input type="checkbox" checked onChange={()=>setSettings(s=>s&&({...s,staffIds:s.staffIds.filter(x=>x!==id)}))}/>Unavailable staff member (uncheck to remove)</label>)}</fieldset>
 <label className="flex items-start gap-2 text-sm font-medium"><input type="checkbox" checked={settings.followups} onChange={e=>setSettings(s=>s&&({...s,followups:e.target.checked}))}/> Automatically notify the assigned sales executive before a scheduled next action (dashboard and staff email; daily lookahead up to 25 hours, with an immediate check when a near-term follow-up is saved)</label>
 <p className="text-xs text-slate-600">The scheduled lead automation job processes due actions. Assignment does not send a marketing message to a lead. Configure a frequent external scheduler for timely processing.</p>
 <button className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-50" disabled={busy||settings.autoAssign&&!settings.staffIds.length}>Save automation settings</button><button type="button" disabled={busy} className="ml-2 rounded-lg border px-3 py-2 text-sm" onClick={async()=>{if(!window.confirm('Run the saved automation rules now?'))return;setBusy(true);setError('');setNotice('');try{const r=await call('POST',undefined,'/run');setNotice('Assigned '+r.assigned+' leads; queued '+r.followups+' follow-up reminders.');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}}>Run saved rules now</button></form>}
 </section>;
}
