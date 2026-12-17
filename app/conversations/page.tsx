'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import DeskInbox from './desk-inbox';
import {apiFetch} from '@/lib/api';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';
type Thread={id:string;source:'bridge'|'legacy';status:'ai'|'human'|'closed';assignedTo?:string;lastMessage?:string;lastMessageAt?:string;historicalComplete?:boolean;nativeSyncedAt?:string;historyIntegration?:string;edgeEligible?:boolean};
type Message={id:string;sender:'visitor'|'ai'|'agent';text:string;sentAt:string;status:string;hidden?:boolean;actorId?:string;deliveryDiagnostic?:string};
type HistorySource={integration:string;origin:'crm'|'environment';verifiedAt?:string|null};
type Integration={name:string;count:number;channels:string[]};
type Diagnostic={integration:string;status:'ok'|'empty'|'unverified'|'error';stage:string;message:string;conversations?:number;sampleMessageCount?:number;messagesEndpointVerified:boolean;upstreamStatus?:number|null};
type Discovery={integrations:Integration[];conversationCount:number;unknownCount:number;pages:number;nextToken:string|null;error?:string};
type DeskDiscovery={authenticated:boolean;protocol:string;partial:boolean;configuredTool:string|null;tools:{name:string;description:string;candidate:boolean;fields:string[];schemaPreview?:string}[]};
type DeskLinkDiagnostic={conversationId:string;integration:string;updatedAt:string|null;ticketField:'missing'|'empty'|'invalid'|'present';ticketId:string|null};
type DeskLookup={ticketId:string;status:'matched'|'unverified'|'ambiguous';checked:number;readErrors:number;missing:number;listHint:boolean;nextCursor:string|null;nextOffset:number;more:boolean;id?:string;conversationId?:string;message:string};
type Inbox={deskConfigured:boolean;deskReplyMode:'disabled'|'test'|'live';deskHandoffMode?:'disabled'|'test'|'live';deskMemberMapped?:boolean;edgeReplyMode:'disabled'|'test'|'live';historySource:HistorySource;threads:Thread[];bridgeConfigured:boolean;historyConfigured:boolean;canImport:boolean;me:string;oikMode:boolean;provider:"viber"|"chat-api";nativeSync:{enabled:boolean;lastSuccessAt?:string;lastError?:string}};
async function request(path='',body?:object){
 const r=await apiFetch('/backend/v1/oik/chat'+path,{cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
 const d=await r.json();if(!r.ok)throw new Error(d.error||'Request failed');return d;
}
export default function Conversations(){
 const [tab,setTab]=useState<'website'|'desk'>('website');
 return <div className="bg-slate-50 min-h-screen"><nav aria-label="Conversation views" className="mx-auto max-w-7xl flex gap-2 px-4 pt-4 sm:px-8"><Button variant={tab==='website'?'default':'outline'} aria-pressed={tab==='website'} onClick={()=>setTab('website')}>Website Conversations</Button><Button variant={tab==='desk'?'default':'outline'} aria-pressed={tab==='desk'} onClick={()=>setTab('desk')}>Botpress Desk</Button></nav>{tab==='website'?<WebsiteConversations/>:<DeskInbox/>}</div>;
}
function WebsiteConversations(){
 const [inbox,setInbox]=useState<Inbox|null>(null),[selected,setSelected]=useState(''),[detail,setDetail]=useState<Thread|null>(null),[messages,setMessages]=useState<Message[]>([]);
 const [olderThreads,setOlderThreads]=useState<Thread[]>([]);
 const [draft,setDraft]=useState(''),[search,setSearch]=useState(''),[err,setErr]=useState(''),[warning,setWarning]=useState(''),[busy,setBusy]=useState(false),[historyProgress,setHistoryProgress]=useState('');
 const [discovery,setDiscovery]=useState<Discovery|null>(null),[candidate,setCandidate]=useState(''),[diagnostic,setDiagnostic]=useState<Diagnostic|null>(null);
 const [edgeConfirmed,setEdgeConfirmed]=useState(false),[edgeFeedback,setEdgeFeedback]=useState(''),[handoff,setHandoff]=useState<{ticketId:string|null;aiState:string;diagnostic?:DeskLinkDiagnostic}|null>(null);
 const edgeRequest=useRef<{thread:string;text:string;id:string;channel:string}|null>(null);
 const [deskDiscovery,setDeskDiscovery]=useState<DeskDiscovery|null>(null),[deskTicket,setDeskTicket]=useState<string|null>(null),[replyChannel,setReplyChannel]=useState<'edge'|'desk'>('edge');
 const [deskLookupInput,setDeskLookupInput]=useState(''),[deskLookup,setDeskLookup]=useState<DeskLookup|null>(null);
 const [deskState,setDeskState]=useState<{category:string|null;assignmentType:string|null;mine:boolean}|null>(null),[handoffConfirmed,setHandoffConfirmed]=useState(false),[handoffFeedback,setHandoffFeedback]=useState('');
 const handoffRequest=useRef<{thread:string;action:string;id:string}|null>(null);
 const selection=useRef(''),inFlight=useRef(false),listFlight=useRef(false);
 const reload=useCallback(async()=>{if(listFlight.current)return;listFlight.current=true;try{setInbox(await request());}catch(e){setErr((e as Error).message);}finally{listFlight.current=false;}},[]);
 const read=useCallback(async(id:string)=>{if(!id||inFlight.current)return;inFlight.current=true;try{const d=await request('/'+encodeURIComponent(id));if(selection.current===id){setDetail(d.thread);setMessages(old=>{const incoming=d.messages as Message[];const ids=new Set(incoming.map(m=>m.id));return [...old.filter(m=>!ids.has(m.id)&&incoming.length&&new Date(m.sentAt)<new Date(incoming[0].sentAt)),...incoming];});setWarning(d.warning||'');}}catch(e){if(selection.current===id)setErr((e as Error).message);}finally{inFlight.current=false;}},[]);
 useEffect(()=>{void reload();const t=setInterval(()=>{if(document.visibilityState==='visible')void reload();},10000);return()=>clearInterval(t);},[reload]);
 useEffect(()=>{selection.current=selected;setMessages([]);setDetail(null);setDraft('');setEdgeConfirmed(false);setEdgeFeedback('');setHandoff(null);setDeskTicket(null);setDeskState(null);setHandoffConfirmed(false);setHandoffFeedback('');handoffRequest.current=null;setReplyChannel('edge');edgeRequest.current=null;setWarning('');setErr('');void read(selected);const t=setInterval(()=>{if(document.visibilityState==='visible')void read(selected);},3000);return()=>clearInterval(t);},[selected,read]);
 useEffect(()=>{if(!inbox?.canImport||!inbox.nativeSync?.enabled||busy)return;const t=setInterval(()=>{if(document.visibilityState==='visible')void request('/history/sync',{}).then(()=>reload()).catch(()=>{});},60000);return()=>clearInterval(t);},[inbox?.canImport,inbox?.nativeSync?.enabled,busy,reload]);
 useEffect(()=>{
  if(!selected||!detail?.edgeEligible||detail.id!==selected||!inbox?.historyConfigured||detail.assignedTo!==inbox.me||busy)return;
  const thread=selected;
  const t=setInterval(()=>{if(document.visibilityState==='visible')void request('/'+encodeURIComponent(thread)+'/edge-refresh',{}).then(()=>read(thread)).catch(()=>{});},20000);
  return()=>clearInterval(t);
 },[selected,detail?.id,detail?.edgeEligible,detail?.assignedTo,inbox?.historyConfigured,inbox?.me,busy,read]);
 async function act(path:string,body:object){setBusy(true);setErr('');try{await request('/'+encodeURIComponent(selected)+path,body);await read(selected);await reload();return true;}catch(e){setErr((e as Error).message);return false;}finally{setBusy(false);}}
 async function syncHistory(){setBusy(true);setErr('');try{const integration=inbox?.historySource?.integration;if(!integration)throw new Error('No active history source');let cursor:string|null=null,count=0;const seen=new Set<string>();do{const d=await request('/history/import',{cursor,integration});for(const id of d.ids as string[]){let next:string|null=null;let restart=true;const messageCursors=new Set<string>();do{const result=await request('/'+encodeURIComponent(id)+'/history',{restart});restart=false;next=result.nextToken;if(next){if(messageCursors.has(next))throw new Error('Botpress repeated a message page cursor');messageCursors.add(next);}}while(next);count++;setHistoryProgress(count+' historical conversations imported');}cursor=d.nextToken;if(cursor){if(seen.has(cursor))throw new Error('Botpress repeated a conversation page cursor');seen.add(cursor);}}while(cursor);setHistoryProgress(count+' conversations imported or refreshed from '+integration);await reload();}catch(e){setErr((e as Error).message);}finally{setBusy(false);}}
 async function importMessages(){setBusy(true);setErr('');try{let next:string|null=null;let restart=true;do{const d=await request('/'+encodeURIComponent(selected)+'/history',{restart});restart=false;next=d.nextToken;}while(next);await read(selected);await reload();}catch(e){setErr((e as Error).message);}finally{setBusy(false);}}
 async function scan(continuing=false){
  setBusy(true);setErr('');setDiagnostic(null);
  let state:Discovery=continuing&&discovery?{...discovery,error:undefined}:{integrations:[],conversationCount:0,unknownCount:0,pages:0,nextToken:null};
  if(!continuing)setCandidate('');
  const seen=new Set<string>();if(state.nextToken)seen.add(state.nextToken);
  setDiscovery(state);
  try{
   // One upstream page per CRM request, at most ten pages per click; no writes.
   for(let page=0;page<10;page++){
    const d=await request('/history/discover',{cursor:state.nextToken});
    if(d.status==='error')throw new Error((d.upstreamStatus?'HTTP '+d.upstreamStatus+' · ':'')+d.message);
    const map=new Map<string,Integration>(state.integrations.map(i=>[i.name,i]));
    for(const i of d.integrations as Integration[]){
      const prior=map.get(i.name);map.set(i.name,{name:i.name,count:(prior?.count||0)+i.count,channels:Array.from(new Set([...(prior?.channels||[]),...i.channels])).sort()});
    }
    state={integrations:Array.from(map.values()).sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name)),conversationCount:state.conversationCount+d.conversationCount,unknownCount:state.unknownCount+d.unknownCount,pages:state.pages+1,nextToken:d.nextToken};
    setDiscovery(state);
    if(!state.nextToken)break;
    if(seen.has(state.nextToken))throw new Error('Botpress repeated a discovery cursor. Restart discovery to try again.');
    seen.add(state.nextToken);
   }
  }catch(e){setDiscovery({...state,error:(e as Error).message});}finally{setBusy(false);}
 }
 async function probe(integration?:string){
  setBusy(true);setErr('');setDiagnostic(null);
  try{setDiagnostic(await request('/history/probe',integration?{integration}:{}));}
  catch(e){setErr((e as Error).message);}finally{setBusy(false);}
 }
 async function saveSource(){
  if(!candidate)return;
  setBusy(true);setErr('');
  try{
    const result=await request('/history/source',{integration:candidate});
    setDiagnostic(result.diagnostic);
    if(result.saved){setInbox(old=>old?{...old,historySource:result.source}:old);setHistoryProgress('Saved '+candidate+' as the source for manual and background synchronization.');await reload();}
  }catch(e){setErr((e as Error).message);}finally{setBusy(false);}
 }
 async function sendNative(){
  const thread=selected,text=draft.trim();
  if(!thread||!text||!edgeConfirmed)return;
  setBusy(true);setErr('');setEdgeFeedback('');
  const prior=edgeRequest.current;
  const channel=useDeskChannel?'desk':'edge';
  const id=prior?.thread===thread&&prior.text===text&&prior.channel===channel?prior.id:crypto.randomUUID();
  edgeRequest.current={thread,text,id,channel};
  try{
    const result=await request('/'+encodeURIComponent(thread)+(channel==='desk'?'/desk-reply':'/edge-reply'),{id,text,confirmed:edgeConfirmed});
    if(selection.current===thread){
      setEdgeFeedback(result.message+' ('+result.status+')');
      // Accepted, rejected and uncertain outcomes are terminal for this request ID.
      // Do not retry automatically; retain an unchanged ID if the HTTP response is lost.
      setDraft('');setEdgeConfirmed(false);
      await read(thread);await reload();
    }
  }catch(e){if(selection.current===thread)setErr((e as Error).message+' — check the transcript before retrying.');}
  finally{setBusy(false);}
 }
 async function discoverDesk(){
  setBusy(true);setErr('');setDeskDiscovery(null);
  try{setDeskDiscovery(await request('/desk/discover',{}));}
  catch(e){setErr((e as Error).message);}finally{setBusy(false);}
 }
 async function findDeskConversation(continuing=false){
  const raw=deskLookupInput.trim();
  let id=raw;
  if(raw.startsWith('https://')){
   try{const url=new URL(raw);if(url.hostname!=='desk.botpress.cloud')throw Error('Wrong Desk host');id=url.pathname.split('/').find(part=>/^tkt_[A-Za-z0-9_-]{1,100}$/.test(part))||'';}catch{id='';}
  }
  if(!/^tkt_[A-Za-z0-9_-]{1,100}$/.test(id)){setErr('Enter the exact Desk ticket ID (tkt_...) or the Desk ticket link.');return;}
  setBusy(true);setErr('');
  const previous=continuing&&deskLookup?.ticketId===id?deskLookup:null;
  if(!previous)setDeskLookup(null);
  try{
   const result:DeskLookup=await request('/desk/find-conversation',{ticketId:id,cursor:previous?.nextCursor||null,offset:previous?.nextOffset||0});
   setDeskLookup(result);
   if(result.status==='matched'&&result.id){setSelected(result.id);await reload();}
  }catch(e){setErr((e as Error).message);}finally{setBusy(false);}
 }
 async function verifyDeskTicket(){
  const thread=selected;setBusy(true);setErr('');setDeskTicket(null);setDeskState(null);
  try{const d=await request('/'+encodeURIComponent(thread)+'/desk-ticket');if(selection.current===thread){setDeskTicket(d.ticketId);setDeskState(d);}}
  catch(e){if(selection.current===thread){setErr((e as Error).message);try{const d=await request('/'+encodeURIComponent(thread)+'/edge-handoff');if(selection.current===thread)setHandoff(d);}catch{/* original verification error remains visible */}}}finally{setBusy(false);}
 }
 async function performHandoff(action:'assign'|'close'){
  const thread=selected;if(!deskTicket||!handoffConfirmed||!thread)return;
  setBusy(true);setErr('');setHandoffFeedback('');setHandoffConfirmed(false);
  const prior=handoffRequest.current;
  const id=prior?.thread===thread&&prior.action===action?prior.id:crypto.randomUUID();
  handoffRequest.current={thread,action,id};
  try{const result=await request('/'+encodeURIComponent(thread)+'/desk-handoff',{id,action,confirmed:true});
   if(selection.current===thread){setHandoffFeedback(result.message+' ('+result.status+')');setDeskTicket(null);setDeskState(null);if(result.status==='verified')handoffRequest.current=null;if(action==='assign'&&result.status==='verified')setReplyChannel('desk');await read(thread);await reload();}
  }catch(e){if(selection.current===thread){setErr((e as Error).message+' — verify the ticket in Desk before another action.');setDeskTicket(null);setDeskState(null);}}
  finally{setBusy(false);}
 }
 async function checkUncertain(messageId:string){
  const thread=selected;setBusy(true);setErr('');setEdgeFeedback('');
  try{const d=await request('/'+encodeURIComponent(thread)+'/edge-check/'+encodeURIComponent(messageId));if(selection.current===thread)setEdgeFeedback(d.message);}
  catch(e){setErr((e as Error).message);}finally{setBusy(false);}
 }
 async function checkHandoff(){
  const thread=selected;setBusy(true);setErr('');setHandoff(null);
  try{const d=await request('/'+encodeURIComponent(thread)+'/edge-handoff');if(selection.current===thread)setHandoff(d);}
  catch(e){setErr((e as Error).message);}finally{setBusy(false);}
 }
 const allThreads=[...(inbox?.threads||[]),...olderThreads.filter(t=>!inbox?.threads.some(v=>v.id===t.id))];
 const threads=allThreads.filter(t=>[t.id,t.lastMessage,t.status,t.source,t.historyIntegration].join(' ').toLowerCase().includes(search.toLowerCase()))||[];
 const edgeMode=inbox?.edgeReplyMode||'disabled';
 const canUseEdge=Boolean(detail?.edgeEligible)&&edgeMode!=='disabled'&&(edgeMode==='live'||Boolean(inbox?.canImport));
 const deskMode=inbox?.deskReplyMode||'disabled';
 const canUseDesk=Boolean(detail?.edgeEligible)&&deskMode!=='disabled'&&(deskMode==='live'||Boolean(inbox?.canImport));
 const deskHandoffMode=inbox?.deskHandoffMode||'disabled';
 const canManageDesk=Boolean(detail?.edgeEligible&&inbox?.deskMemberMapped)&&deskHandoffMode!=='disabled'&&(deskHandoffMode==='live'||Boolean(inbox?.canImport));
 const useDeskChannel=canUseDesk&&(replyChannel==='desk'||!canUseEdge);
 const canSendEdge=(useDeskChannel?canUseDesk&&Boolean(deskTicket):canUseEdge)&&detail?.assignedTo===inbox?.me;
 const activeReplyMode=useDeskChannel?deskMode:edgeMode;
 const canReply=Boolean(inbox?.bridgeConfigured)&&detail?.source==='bridge'&&detail.status==='human'&&detail.assignedTo===inbox?.me;
 return <main className="mx-auto min-h-screen max-w-7xl bg-slate-50 p-4 sm:p-8">
 <header className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><Link href={inbox?.oikMode?'/oik':'/'} className="text-sm text-slate-600 underline">Back to CRM</Link><h1 className="mt-2 text-2xl font-semibold">Conversations</h1><p className="text-sm text-slate-600">Botpress conversation inbox</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={()=>{void reload();void read(selected);}}>Refresh</Button>{inbox?.canImport&&inbox.historyConfigured&&<Button variant="outline" disabled={busy} onClick={()=>probe()}>Test Runtime API</Button>}{inbox?.canImport&&inbox.historyConfigured&&<Button disabled={busy} onClick={syncHistory}>Sync from Botpress</Button>}</div></header>
 {inbox?.provider==='viber'&&<div className="mb-3 rounded-lg border border-slate-200 bg-white p-3 text-sm"><p>Native Viber mode preserves the existing chatbot. Native transcripts are synchronized from Botpress. Manage handoff with verified Desk controls when configured, or in <a className="underline" href="https://desk.botpress.cloud/" target="_blank" rel="noreferrer">Botpress Desk</a>.</p><p className="mt-1 text-slate-600">{inbox.historyConfigured?'Runtime API configured; test access with a known conversation.':'Set BOTPRESS_BOT_ID and BOTPRESS_API_TOKEN to test Runtime API access.'} {inbox.nativeSync?.enabled?'Daily sync and incremental sync while an administrator has this inbox open.':'Daily background sync disabled.'} {inbox.nativeSync?.lastSuccessAt&&'Last successful batch: '+new Date(inbox.nativeSync?.lastSuccessAt).toLocaleString()}{inbox.nativeSync?.lastError&&' · Sync error: '+inbox.nativeSync?.lastError}</p></div>}
 {inbox?.provider==='chat-api'&&!inbox.bridgeConfigured&&<p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">Live bridge not configured. See deployment instructions for the required Botpress and property settings.</p>}
 {inbox?.canImport&&inbox.historyConfigured&&<section className="mb-4 rounded-xl border bg-white p-4" aria-label="Botpress Runtime diagnostics">
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div><h2 className="font-semibold">Runtime API diagnostics</h2><p className="mt-1 text-sm text-slate-600">Active sync source: <strong>{inbox.historySource?.integration||'Unknown'}</strong> ({inbox.historySource?.origin==='crm'?'CRM selection':'environment default'}). Discovery reads integration names and counts only; it does not import transcripts.</p></div>
   <Button variant="outline" disabled={busy} onClick={()=>scan()}>Discover Botpress Integrations</Button>
  </div>
  {discovery&&<div className="mt-4 space-y-3">
    <p role="status" className="text-sm">{discovery.conversationCount} conversation records scanned across {discovery.pages} page(s). {discovery.nextToken?'Partial scan; more pages available.':'No further pages returned.'} {discovery.unknownCount>0&&discovery.unknownCount+' records have no usable integration name.'}</p>
    {discovery.error&&<p role="alert" className="rounded bg-red-50 p-2 text-sm text-red-800">{discovery.error}</p>}
    {!discovery.error&&!discovery.nextToken&&discovery.pages>0&&!discovery.conversationCount&&<p className="rounded bg-amber-50 p-3 text-sm text-amber-900">No conversations were returned even without an integration filter. Send a fresh message through the published Viber widget, confirm the bot ID, and retry. If still empty, ask Botpress support whether this Viber bot exposes Runtime API conversations. Viber access is not verified.</p>}
    {discovery.integrations.length>0&&<>
      <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b text-slate-600"><th className="py-2 pr-4">Integration</th><th className="py-2 pr-4">Channels observed</th><th className="py-2">Records scanned</th></tr></thead><tbody>{discovery.integrations.map(i=><tr key={i.name} className="border-b"><td className="py-2 pr-4 font-medium">{i.name}{i.name===inbox.historySource?.integration?' (active)':''}</td><td className="py-2 pr-4">{i.channels.join(', ')||'Not returned'}</td><td className="py-2 tabular-nums">{i.count}</td></tr>)}</tbody></table></div>
      <div className="flex flex-wrap items-end gap-2"><label className="flex flex-col gap-1 text-sm font-medium">Choose integration<select className="rounded-md border bg-white px-3 py-2 font-normal" value={candidate} disabled={busy} onChange={e=>{setCandidate(e.target.value);setDiagnostic(null);}}><option value="">Select an integration</option>{discovery.integrations.map(i=><option key={i.name} value={i.name}>{i.name}</option>)}</select></label><Button variant="outline" disabled={busy||!candidate} onClick={()=>probe(candidate)}>Test selected source</Button><Button disabled={busy||!candidate||diagnostic?.integration!==candidate||!diagnostic?.messagesEndpointVerified} onClick={saveSource}>Use for synchronization</Button></div>
      <p className="text-xs text-slate-600">Selecting a source changes manual and enabled background sync for this bot, across all its observed channels in that integration. Existing imports are retained. A successful API test does not prove that a source belongs to Viber.</p>
    </>}
    {!discovery.error&&!discovery.nextToken&&discovery.conversationCount>0&&!discovery.integrations.length&&<p className="rounded bg-amber-50 p-3 text-sm text-amber-900">The API returned conversations but no usable integration names. A safe source cannot be selected automatically. Ask Botpress support to confirm the integration name and Runtime compatibility.</p>}
    {discovery.nextToken&&!discovery.error&&<Button variant="outline" disabled={busy} onClick={()=>scan(true)}>Scan more pages</Button>}
  </div>}
  {diagnostic&&<div role="status" className={'mt-3 rounded-lg border p-3 text-sm '+(diagnostic.status==='ok'?'bg-emerald-50':'bg-amber-50')}><p className="font-medium">{diagnostic.integration} · {diagnostic.status==='ok'?'Runtime access verified':diagnostic.status==='error'?'API request failed':diagnostic.status==='empty'?'No matching conversations':'Access not verified'} {diagnostic.upstreamStatus?'(HTTP '+diagnostic.upstreamStatus+')':''}</p><p className="mt-1">{diagnostic.message}</p>{diagnostic.conversations!==undefined&&<p className="mt-1">Conversation records on first page: {diagnostic.conversations}. {diagnostic.sampleMessageCount!==undefined?'Messages on sample first page: '+diagnostic.sampleMessageCount+'.':''}</p>}</div>}
 </section>}
 {inbox?.provider==='viber'&&inbox.canImport&&<section className="mb-3 rounded-xl border bg-white p-4 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Botpress Desk connector</h2><p className="text-slate-600">{inbox.deskConfigured?'Desk credentials configured. Discover the tools your workspace actually advertises.':'Set BOTPRESS_DESK_ID and a server-side personal access token to connect.'} Reply mode: {deskMode}. Handoff mode: {deskHandoffMode}.</p></div><Button variant="outline" disabled={busy||!inbox.deskConfigured} onClick={discoverDesk}>Discover Desk tools</Button></div>{deskDiscovery&&<div className="mt-3 space-y-2"><p>Authentication verified · MCP {deskDiscovery.protocol} · {deskDiscovery.tools.length} tools observed{deskDiscovery.partial?' (partial scan)':''}.</p><p>Configured tool: {deskDiscovery.configuredTool||'None'}</p><p>CRM user ID: <code>{inbox.me}</code> · Desk member mapping: {inbox.deskMemberMapped?'configured':'missing'}</p><div className="max-h-60 overflow-auto"><table className="w-full text-left"><thead><tr className="border-b"><th className="p-2">Tool</th><th className="p-2">Description and fields</th><th className="p-2">Reply schema</th></tr></thead><tbody>{deskDiscovery.tools.map((t,i)=><tr key={t.name+':'+i} className="border-b"><td className="p-2 font-medium">{t.name}</td><td className="p-2">{t.description}<p className="text-xs text-slate-500">{t.fields.join(', ')}</p>{t.schemaPreview&&<details className="mt-1"><summary className="cursor-pointer text-blue-700">View advertised schema</summary><pre className="mt-1 max-w-lg whitespace-pre-wrap break-all rounded bg-slate-50 p-2 text-xs">{t.schemaPreview}</pre></details>}</td><td className="p-2">{t.candidate?'Compatible candidate':'Not enabled'}</td></tr>)}</tbody></table></div><p className="text-slate-600">{deskDiscovery.tools.some(t=>t.candidate)?'Review the provider description. Set BOTPRESS_DESK_REPLY_TOOL to the exact customer-facing reply tool name and BOTPRESS_DESK_REPLY_MODE=test, then redeploy.':'No advertised tool passed the CRM customer-reply schema check. Review the schema for ticketActivities_send if present. Desk sends remain disabled; use the Desk inbox.'}</p></div>}</section>}
 {inbox?.provider==='viber'&&inbox.canImport&&inbox.deskConfigured&&inbox.historyConfigured&&<section className="mb-3 rounded-xl border bg-white p-4 text-sm space-y-3">
  <h2 className="font-semibold">Find conversation by Desk ticket ID</h2>
  <p className="text-slate-600">If a visitor's handoff already appears in Desk, copy its exact ticket ID or open-ticket link. Search recent conversations for the provider-confirmed link; names, transcript text and timing are not used to guess matches.</p>
  <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void findDeskConversation();}}><label className="flex-1 min-w-[180px]">Desk ticket ID or URL<input className="mt-1 w-full rounded border px-3 py-2" value={deskLookupInput} onChange={e=>{setDeskLookupInput(e.target.value);setDeskLookup(null);}} placeholder="tkt_…" required/></label><Button type="submit" disabled={busy||!deskLookupInput.trim()}>Find conversation</Button></form>
  {deskLookup&&<div role="status" className="rounded border bg-slate-50 p-3 space-y-2"><p>{deskLookup.message}</p><p className="text-xs text-slate-600">Desk ticket: {deskLookup.ticketId} · Runtime reads in this batch: {deskLookup.checked} · Missing/invalid ticket field: {deskLookup.missing} · Read errors: {deskLookup.readErrors}</p>{deskLookup.conversationId&&<p className="break-all text-xs">Runtime conversation: {deskLookup.conversationId}</p>}{deskLookup.status==='matched'&&<p className="text-xs text-slate-600">The matched transcript is selected. Refresh recent messages, then click Verify Desk ticket before replying.</p>}{deskLookup.status==='unverified'&&deskLookup.more&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void findDeskConversation(true)}>Continue search</Button>}{deskLookup.status!=='matched'&&!deskLookup.more&&<p className="text-xs text-amber-800">The checked Runtime responses did not establish a link. Keep Desk replies disabled for unverified conversations and reply directly in Desk while investigating.</p>}</div>}
 </section>}
 {inbox?.provider==='viber'&&edgeMode!=='disabled'&&<p className="mb-3 rounded border border-amber-200 bg-amber-50 p-3 text-sm">Native edge replies: {edgeMode==='test'?'administrator test mode — send only to your own test visitor session':'enabled for staff'}. Botpress API acceptance is not proof of visitor delivery. CRM ownership does not suspend AI; use Desk for actual handoff.</p>}
 {historyProgress&&<p className="mb-3 text-sm text-slate-600">{historyProgress}</p>}{err&&<p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{err}</p>}
 <div className="grid min-h-[70vh] gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
 <aside className="rounded-xl border bg-white p-3"><input aria-label="Search conversations" placeholder="Search conversations" className="mb-3 w-full rounded-lg border px-3 py-2 text-sm" value={search} onChange={e=>setSearch(e.target.value)}/><div className="max-h-[65vh] space-y-1 overflow-auto">{threads.map(t=><button key={t.id} type="button" onClick={()=>setSelected(t.id)} className={'w-full rounded-lg p-3 text-left text-sm '+(selected===t.id?'bg-emerald-100':'hover:bg-slate-100')}><div className="flex justify-between gap-2 font-medium"><span>{t.source==='legacy'?'Botpress transcript':'Website visitor'} · {t.id.slice(-6)}</span><span className="text-xs uppercase">{t.source==='legacy'?(t.assignedTo?'assigned':'transcript'):t.status}</span></div><p className="mt-1 truncate text-slate-600">{t.lastMessage||'No messages imported'}</p><p className="mt-1 text-xs text-slate-500">{t.lastMessageAt&&new Date(t.lastMessageAt).toLocaleString()}</p></button>)}{allThreads.length>=100&&<button className="w-full py-2 text-sm text-emerald-800 underline" onClick={async()=>{try{const d=await request('?before='+encodeURIComponent(allThreads[allThreads.length-1].lastMessageAt||''));setOlderThreads(old=>[...old,...d.threads.filter((t:Thread)=>!allThreads.some(v=>v.id===t.id))]);}catch(e){setErr((e as Error).message);}}}>Load earlier chats</button>}{!threads.length&&<p className="p-3 text-sm text-slate-500">{inbox?'No conversations yet':'Loading conversations…'}</p>}</div></aside>
 <section className="flex min-h-[70vh] min-w-0 flex-col rounded-xl border bg-white">
 {!detail?<p className="m-auto p-6 text-slate-500">Select a conversation to view messages.</p>:<>
 <div className="flex flex-wrap items-center justify-between gap-2 border-b p-4"><div><h2 className="font-semibold">{detail.source==='legacy'?'Botpress transcript':'Website visitor'} · {detail.id.slice(-6)}</h2><p className="text-xs text-slate-500">{detail.source==='legacy'?'Native transcript':detail.status==='human'?'Human support':detail.status==='ai'?'AI assistant':'Closed'}{detail.historyIntegration?' · '+detail.historyIntegration:''}{detail.assignedTo&&detail.assignedTo!==inbox?.me?' · Assigned to another agent':''}</p></div><div className="flex flex-wrap gap-2">{detail.source==='legacy'?inbox?.canImport&&<Button disabled={busy} onClick={importMessages}>{detail.historicalComplete?'Refresh transcript':'Import complete transcript'}</Button>:inbox?.bridgeConfigured&&<><Button size="sm" disabled={busy||canReply} onClick={()=>act('/status',{status:'human'})}>Take over</Button><Button size="sm" variant="outline" disabled={busy||detail.status==='ai'} onClick={()=>act('/status',{status:'ai'})}>Resume AI</Button><Button size="sm" variant="outline" disabled={busy||detail.status==='closed'} onClick={()=>act('/status',{status:'closed'})}>Resolve</Button></>}</div></div>
 {detail.edgeEligible&&<div className="space-y-2 border-b p-4 text-sm">
  <p className="text-slate-600">Edge transcript · AI status not verified. CRM ownership is local only.</p>
  <div className="flex flex-wrap gap-2">
   {(canUseEdge||canUseDesk||canManageDesk)&&(!detail.assignedTo?<Button size="sm" disabled={busy} onClick={()=>act('/edge-claim',{release:false})}>Claim in CRM</Button>:(detail.assignedTo===inbox?.me||inbox?.canImport)&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>act('/edge-claim',{release:true})}>Release CRM claim</Button>)}
   <Button size="sm" variant="outline" disabled={busy||!inbox?.historyConfigured} onClick={()=>act('/edge-refresh',{})}>Refresh recent messages</Button>
   <Button size="sm" variant="outline" disabled={busy} onClick={checkHandoff}>Check Desk handoff</Button>
   {inbox?.deskConfigured&&<Button size="sm" variant="outline" disabled={busy} onClick={verifyDeskTicket}>Verify Desk ticket</Button>}
   <a href="https://desk.botpress.cloud/" target="_blank" rel="noreferrer" className="self-center text-emerald-800 underline">Open Botpress Desk</a>
  </div>
  {deskTicket&&<p role="status">Desk ticket verified: {deskTicket}. Category: {deskState?.category||'unknown'} · Assignment: {deskState?.mine?'your mapped Desk member':deskState?.assignmentType||'unknown'}.</p>}
  {canManageDesk&&<div className="rounded border bg-slate-50 p-3 space-y-2"><h3 className="font-medium">Desk human takeover / return to AI</h3><p className="text-xs text-slate-600">{deskHandoffMode==='test'?'Test only on your own visitor session. ':''}Claim in CRM and verify the ticket first. Closing a human-handled frontline ticket is the documented return-to-AI action; verify a new visitor message receives an AI reply.</p><label className="flex items-center gap-2"><input type="checkbox" checked={handoffConfirmed} onChange={e=>setHandoffConfirmed(e.target.checked)} disabled={busy||!deskTicket||detail.assignedTo!==inbox?.me}/> I confirm this ticket and the intended handoff action.</label><div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy||!deskTicket||!handoffConfirmed||detail.assignedTo!==inbox?.me||Boolean(deskState?.mine)||deskState?.category==='closed'} onClick={()=>performHandoff('assign')}>Assign to my Desk member</Button><Button size="sm" variant="outline" disabled={busy||!deskTicket||!handoffConfirmed||detail.assignedTo!==inbox?.me||!deskState?.mine||deskState?.category==='closed'} onClick={()=>performHandoff('close')}>Close ticket / return to AI</Button></div>{handoffFeedback&&<p role="status">{handoffFeedback}</p>}</div>}
  {handoff&&<p role="status">{handoff.ticketId?'Botpress returned Desk ticket '+handoff.ticketId+'. Locate it in Desk to manage human/AI assignment.':'No Desk ticket ID exposed for this conversation. If a ticket exists, use Find conversation by Desk ticket ID.'} AI status is unknown.</p>}{handoff?.diagnostic&&<div className="rounded border bg-slate-50 p-2 text-xs break-all"><p>Runtime conversation ID: <code>{handoff.diagnostic.conversationId}</code></p><p>Runtime ticketId field: {handoff.diagnostic.ticketField}{handoff.diagnostic.updatedAt?' · Updated '+new Date(handoff.diagnostic.updatedAt).toLocaleString():''}</p></div>}
 </div>}
 {edgeFeedback&&<p role="status" className="border-b bg-amber-50 p-3 text-sm">{edgeFeedback}</p>}
 {warning&&<p className="p-3 text-xs text-amber-700">{warning}</p>}
 <div className="flex max-h-[57vh] flex-1 flex-col gap-3 overflow-auto p-4">{messages.length>=100&&<button className="text-sm text-emerald-800 underline" onClick={async()=>{try{const d=await request('/'+encodeURIComponent(selected)+'?before='+encodeURIComponent(messages[0].sentAt));setMessages(old=>[...d.messages,...old]);}catch(e){setErr((e as Error).message);}}}>Load older messages</button>}{messages.map(m=><div key={m.id} className={'max-w-[85%] rounded-lg p-3 text-sm '+(m.sender==='visitor'?'self-start bg-slate-100':m.sender==='agent'?'self-end bg-emerald-100':'self-end bg-sky-100')}><div className="mb-1 text-xs text-slate-600">{m.sender==='visitor'?'Visitor':m.sender==='ai'?'Botpress outgoing':'CRM agent'} · {new Date(m.sentAt).toLocaleString()} {m.hidden?'· Not shown during handoff':''} {m.status==='unknown'?'· Delivery uncertain':m.status==='accepted'?'· Botpress accepted (delivery not verified)':m.status==='rejected'?'· Rejected by Botpress':m.status==='pending'?'· Pending / outcome not yet known':''}</div><p className="whitespace-pre-wrap break-words">{m.text}</p>{m.deliveryDiagnostic&&<p className="mt-1 text-xs text-amber-800">{m.deliveryDiagnostic}</p>}{detail.edgeEligible&&m.sender==='agent'&&['unknown','pending'].includes(m.status)&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>checkUncertain(m.id)}>Check reply outcome</Button>}</div>)}{!messages.length&&<p className="text-sm text-slate-500">No messages to display.</p>}</div>
 {detail.edgeEligible&&(canUseEdge||canUseDesk)?<form className="space-y-2 border-t p-4" onSubmit={async e=>{e.preventDefault();await sendNative();}}>
 {canUseEdge&&canUseDesk&&<label className="flex flex-col gap-1 text-sm">Reply channel<select className="rounded border p-2" value={replyChannel} disabled={busy} onChange={e=>{setReplyChannel(e.target.value==='desk'?'desk':'edge');setEdgeConfirmed(false);}}><option value="edge">Runtime Edge</option><option value="desk">Botpress Desk</option></select></label>}
 {useDeskChannel&&!deskTicket&&<p className="text-sm text-amber-800">Verify the escalated Desk ticket before sending.</p>}
 <Textarea aria-label="Native edge reply" rows={3} maxLength={4000} disabled={!canSendEdge||busy} placeholder={canSendEdge?'Write an outbound message…':'Claim in CRM before sending'} value={draft} onChange={e=>{setDraft(e.target.value);setEdgeConfirmed(false);}}/>
 <label className="flex items-start gap-2 text-xs text-slate-600"><input type="checkbox" checked={edgeConfirmed} disabled={!canSendEdge||busy} onChange={e=>setEdgeConfirmed(e.target.checked)}/>{activeReplyMode==='test'?'I own this test visitor session and understand AI may still respond.':'I confirm the intended conversation and understand AI may still respond.'}</label>
 <Button type="submit" disabled={!canSendEdge||busy||!draft.trim()||!edgeConfirmed}>{activeReplyMode==='test'?'Send test reply':useDeskChannel?'Send via Desk':'Send via Botpress'}</Button>
 
 </form>:<form className="space-y-2 border-t p-4" onSubmit={async e=>{e.preventDefault();if(draft.trim()&&await act('/reply',{text:draft,id:crypto.randomUUID()}))setDraft('');}}><Textarea aria-label="Reply" rows={3} maxLength={4000} disabled={!canReply||busy} placeholder={detail.source==='legacy'?'Reply in Botpress Desk after escalation':canReply?'Write a reply…':'Take over a supported live conversation to reply'} value={draft} onChange={e=>setDraft(e.target.value)}/><Button type="submit" disabled={!canReply||busy||!draft.trim()}>Send reply</Button></form>}
 </>}
 </section></div></main>;
}
