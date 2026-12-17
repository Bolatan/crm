import { DomainError } from './domainError.js';

const BASE='https://api.desk.botpress.cloud';
const MCP=BASE+'/mcp';
const PROTOCOLS=['2025-11-25','2025-06-18','2025-03-26'];
const LIMIT=512*1024;
const fail=(message,status=502)=>{throw new DomainError(status,message);};
export const validDeskId=id=>typeof id==='string'&&/^dk_[A-Za-z0-9_-]{1,100}$/.test(id);
export const validTicketId=id=>typeof id==='string'&&/^tkt_[A-Za-z0-9_-]{1,100}$/.test(id);
const validToolName=name=>typeof name==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(name);
export function deskConfigured(env=process.env){
  return validDeskId(env.BOTPRESS_DESK_ID)&&Boolean(env.BOTPRESS_DESK_API_TOKEN||env.BOTPRESS_API_TOKEN);
}
export function deskReplyMode(env=process.env){
  return deskConfigured(env)&&validToolName(env.BOTPRESS_DESK_REPLY_TOOL)&&['test','live'].includes(env.BOTPRESS_DESK_REPLY_MODE)?env.BOTPRESS_DESK_REPLY_MODE:'disabled';
}
function deskHeaders(env){
  if(!deskConfigured(env))fail('Set BOTPRESS_DESK_ID and a server-side Desk personal access token',503);
  return {'x-botpress-token':env.BOTPRESS_DESK_API_TOKEN||env.BOTPRESS_API_TOKEN,'x-desk-id':env.BOTPRESS_DESK_ID};
}
function httpError(status){
  const reason={400:'Check Desk ID and request configuration',401:'Desk token rejected',403:'Desk workspace access denied',404:'Desk resource not found',429:'Desk rate limit reached'}[status]||'Desk request failed';
  fail(reason+' (HTTP '+status+')');
}
async function fetchDesk(url,options,fetcher){
  let response;
  try{response=await fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(6000)});}
  catch{fail('Desk did not respond or the connection failed');}
  if(!response.ok)httpError(response.status);
  return response;
}
async function readBounded(response,id){
  if(!response.body)fail('Desk returned an empty response');
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let text='',bytes=0;
  const stream=response.headers.get('content-type')?.includes('text/event-stream');
  const parse=value=>{try{return JSON.parse(value);}catch{fail('Desk returned invalid JSON');}};
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      bytes+=value.byteLength;if(bytes>LIMIT)fail('Desk response exceeded the allowed size');
      text+=decoder.decode(value,{stream:true});
      if(stream){
        // SSE records are separated by a blank line; JSON-RPC notifications are ignored.
        let marker;
        while((marker=/\r?\n\r?\n/.exec(text))){
          const frame=text.slice(0,marker.index);text=text.slice(marker.index+marker[0].length);
          const data=frame.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).replace(/^ /,'')).join('\n');
          if(!data)continue;
          const parsed=parse(data);if(parsed?.id===id)return parsed;
        }
      }
    }
    if(stream)fail('Desk MCP stream ended without the requested response');
    text+=decoder.decode();
    return parse(text);
  }catch(error){if(error instanceof DomainError)throw error;fail('Desk response interrupted or timed out');}
  finally{try{await reader.cancel();}catch{}}
}
export async function deskIdentity(env=process.env,fetcher=fetch){
  // Documented authentication probe: don't expose the returned account/workspace payload.
  const response=await fetchDesk(BASE+'/v1/me',{headers:deskHeaders(env)},fetcher);
  await readBounded(response);return true;
}
async function readDeskTicket(ticketId,env=process.env,fetcher=fetch){
  if(!validTicketId(ticketId))fail('No verified Desk ticket ID',409);
  const url=BASE+'/trpc/tickets.get?'+new URLSearchParams({input:JSON.stringify({ticketId})});
  const response=await fetchDesk(url,{headers:deskHeaders(env)},fetcher);
  const raw=await readBounded(response);
  // Accept only an exact ticket identity in the tRPC result; unknown response shapes fail closed.
  const data=raw?.result?.data?.json??raw?.result?.data;
  const ticket=data?.ticket??data;
  if(raw?.error||!ticket||((ticket.id??ticket.ticketId)!==ticketId))fail('Desk did not return the expected ticket identity',409);
  return ticket;
}
export async function getDeskTicket(ticketId,env=process.env,fetcher=fetch){
  const ticket=await readDeskTicket(ticketId,env,fetcher);
  return {ticketId,...deskTicketState(ticket)};
}
export async function connectDeskMcp(env=process.env,fetcher=fetch){
  const headers=deskHeaders(env);
  let session,version,counter=0;
  async function rpc(method,params,notification=false){
    const id=notification?undefined:++counter;
    const response=await fetchDesk(MCP,{method:'POST',headers:{...headers,'Content-Type':'application/json',Accept:'application/json, text/event-stream',...(session?{'Mcp-Session-Id':session}:{}),...(version?{'MCP-Protocol-Version':version}:{})},body:JSON.stringify({jsonrpc:'2.0',...(notification?{}:{id}),method,params})},fetcher);
    if(method==='initialize'){
      const received=response.headers.get('mcp-session-id');
      if(received){if(received.length>512||/[^\x21-\x7e]/.test(received))fail('Invalid Desk MCP session identifier');session=received;}
    }
    if(notification){if(response.status!==202&&response.status!==204)fail('Desk MCP did not acknowledge initialization');return;}
    const json=await readBounded(response,id);
    if(json?.jsonrpc!=='2.0'||json.id!==id||json.error||!Object.hasOwn(json,'result'))fail('Desk MCP '+method+' did not return a successful result');
    return json.result;
  }
  const init=await rpc('initialize',{protocolVersion:PROTOCOLS[0],capabilities:{},clientInfo:{name:'Techtrends CRM',version:'1.0.0'}});
  if(!PROTOCOLS.includes(init?.protocolVersion)||!init?.capabilities?.tools)fail('Desk MCP did not negotiate a supported tools protocol');
  version=init.protocolVersion;
  await rpc('notifications/initialized',{},true);
  return {
    version,
    async list(){
      const tools=[];const seen=new Set();let cursor;
      // Bound scans: if a selected tool is not in the scanned pages, do not call it.
      for(let i=0;i<3;i++){
        const r=await rpc('tools/list',cursor?{cursor}:{});
        if(!Array.isArray(r?.tools))fail('Unexpected Desk MCP tools response');
        tools.push(...r.tools);if(tools.length>500)fail('Desk MCP tools response exceeded the limit');
        cursor=r.nextCursor;
        if(!cursor)return {tools,partial:false};
        if(typeof cursor!=='string'||cursor.length>2000||seen.has(cursor))fail('Invalid or repeated Desk MCP cursor');
        seen.add(cursor);
      }
      return {tools,partial:true};
    },
    async call(name,args){return rpc('tools/call',{name,arguments:args});},
    async close(){
      if(!session)return;
      try{await fetcher(MCP,{method:'DELETE',headers:{...headers,'Mcp-Session-Id':session,'MCP-Protocol-Version':version},redirect:'error',signal:AbortSignal.timeout(1500)});}catch{}
    }
  };
}
// Deliberately narrow: only a provider-advertised, explicit customer-facing reply
// tool with two required string parameters. No guessed RPC mutations or generic tool execution.
// The workspace explicitly advertises this mixed message/note tool. Never rely on
// a default activity type: choose a customer message only from its live schema.
function activityReplyShape(tool){
  if(tool.name!=='ticketActivities_send'||!/send a message or note on a ticket/i.test(tool.description||''))return null;
  const schema=tool.inputSchema, props=schema?.properties;
  if(schema?.type!=='object'||!props||!Array.isArray(schema.required)||
    !Object.keys(schema).every(k=>['type','properties','required','additionalProperties','title','description','$schema'].includes(k)))return null;
  const simple=k=>props[k]?.type==='string'&&Object.keys(props[k]).every(x=>['type','title','description','minLength','maxLength'].includes(x));
  if(!simple('ticketId')||!simple('body'))return null;
  function advertised(k,choices){
    const spec=props[k];
    if(spec?.type!=='string'||!Object.keys(spec).every(x=>['type','title','description','enum','const','default','minLength','maxLength'].includes(x)))return undefined;
    const values=Array.isArray(spec.enum)?spec.enum:(typeof spec.const==='string'?[spec.const]:[]);
    if(!values.every(v=>typeof v==='string'))return undefined;
    for(const choice of choices){
      const matches=values.filter(v=>v.toLowerCase()===choice&&(!Object.hasOwn(spec,'const')||v===spec.const));
      if(matches.length===1)return matches[0];
    }
  }
  const activityType=advertised('activityType',['message','reply']);
  if(!activityType)return null;
  const fixed={activityType};
  const format=advertised('bodyFormat',['plain','text','plaintext','plain_text','plain-text','markdown']);
  if(format)fixed.bodyFormat=format;
  const supported=['ticketId','body',...Object.keys(fixed)];
  if(schema.required.some(k=>!supported.includes(k)))return null;
  return {ticket:'ticketId',text:'body',fixed};
}
export function replyShape(tool){
  if(!validToolName(tool?.name)||tool.annotations?.readOnlyHint===true)return null;
  if(tool.name==='ticketActivities_send')return activityReplyShape(tool);
  const desc=typeof tool.description==='string'?tool.description:'';
  if(!/\b(reply|respond|send a message|send message)\b/i.test(desc)||!/(customer|visitor|end.user|requester|public|contact)/i.test(desc))return null;
  if(/(internal.note|delete|assign|close.ticket)/i.test(tool.name+' '+desc))return null;
  const schema=tool.inputSchema;
  if(schema?.type!=='object'||!schema.properties||!Array.isArray(schema.required)||['oneOf','anyOf','allOf','if','then','else','$ref','dependentRequired','patternProperties'].some(k=>Object.hasOwn(schema,k)))return null;
  const fields=Object.keys(schema.properties);
  const ticket=fields.find(k=>['ticketId','ticket_id'].includes(k));
  const text=fields.find(k=>['text','message','body','content'].includes(k));
  if(fields.length!==2||!ticket||!text||schema.required.length!==2||!schema.required.includes(ticket)||!schema.required.includes(text))return null;
  const simple=k=>{const s=schema.properties[k];return s?.type==='string'&&Object.keys(s).every(key=>['type','title','description','minLength','maxLength'].includes(key));};
  if(!simple(ticket)||!simple(text))return null;
  return {ticket,text};
}
export function buildDeskReply(tool,ticketId,text){
  const shape=replyShape(tool);
  if(!shape||!validTicketId(ticketId)||typeof text!=='string'||!text.trim())fail('Desk tool is not a supported customer-reply schema',409);
  const args={[shape.ticket]:ticketId,[shape.text]:text,...shape.fixed};
  for(const [key,value] of Object.entries(args)){
    const spec=tool.inputSchema.properties[key];
    if((Number.isInteger(spec.minLength)&&value.length<spec.minLength)||(Number.isInteger(spec.maxLength)&&value.length>spec.maxLength))fail('Reply does not satisfy the advertised tool length constraints',400);
  }
  return args;
}
export async function inspectDesk(env=process.env,fetcher=fetch){
  await deskIdentity(env,fetcher);
  const client=await connectDeskMcp(env,fetcher);
  try{
    const {tools,partial}=await client.list();
    return {authenticated:true,protocol:client.version,partial,configuredTool:env.BOTPRESS_DESK_REPLY_TOOL||null,tools:tools.filter(t=>validToolName(t?.name)).map(t=>({name:t.name,description:typeof t.description==='string'?t.description.slice(0,500):'',candidate:Boolean(replyShape(t)),fields:Object.keys(t.inputSchema?.properties||{}).slice(0,20),...(['ticketActivities_send','tickets_assign','tickets_close'].includes(t.name)?{schemaPreview:JSON.stringify(t.inputSchema??null,null,2).slice(0,12000)}:{})}))};
  }finally{await client.close();}
}
export async function prepareDeskSend(ticketId,text,env=process.env,fetcher=fetch){
  if(deskReplyMode(env)==='disabled')fail('Desk replies disabled; configure an advertised reply tool',503);
  await getDeskTicket(ticketId,env,fetcher);
  const client=await connectDeskMcp(env,fetcher);
  try{
    const {tools}=await client.list();
    const matches=tools.filter(t=>t?.name===env.BOTPRESS_DESK_REPLY_TOOL);
    if(matches.length!==1)fail('Configured Desk reply tool was not uniquely advertised',409);
    const args=buildDeskReply(matches[0],ticketId,text);
    return {client,name:matches[0].name,args};
  }catch(error){await client.close();throw error;}
}
export async function invokeDeskSend(prepared){
  // Exactly one call, no retry; an MCP error does not prove no side effect happened.
  try{
    const result=await prepared.client.call(prepared.name,prepared.args);
    if(!result||result.isError===true||!Array.isArray(result.content)||(!result.content.length&&!result.structuredContent))return {status:'unknown',message:'Desk tool did not confirm success; inspect the Desk ticket and visitor widget. Do not resend automatically.'};
    return {status:'accepted',message:'Desk reply tool completed; confirm the reply in the Desk ticket and visitor widget. Delivery is not verified.'};
  }catch{return {status:'unknown',message:'Desk reply outcome uncertain; inspect the Desk ticket and visitor widget before sending again.'};}
  finally{await prepared.client.close();}
}

// Only explicit administrator-maintained CRM user -> Desk member mappings are accepted.
// No assignee or close actor ID is taken from a visitor or browser request.
const validMemberId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
export function deskMember(actor,env=process.env){
  try{const map=JSON.parse(env.BOTPRESS_DESK_AGENT_MAP||'{}');
    return map&&typeof map==='object'&&!Array.isArray(map)&&Object.hasOwn(map,actor)&&validMemberId(map[actor])?map[actor]:null;
  }catch{return null;}
}
export function deskHandoffMode(env=process.env){
  return deskConfigured(env)&&['test','live'].includes(env.BOTPRESS_DESK_HANDOFF_MODE)?env.BOTPRESS_DESK_HANDOFF_MODE:'disabled';
}
export function deskTicketState(ticket){
  // These are read-only observations, not inferred from the local CRM claim.
  const types=['admin','bot'];
  const direct=typeof ticket?.assigneeType==='string'&&types.includes(ticket.assigneeType.toLowerCase())&&validMemberId(ticket.assigneeId)?{type:ticket.assigneeType.toLowerCase(),id:ticket.assigneeId}:null;
  const nested=typeof ticket?.assignee?.type==='string'&&types.includes(ticket.assignee.type.toLowerCase())&&validMemberId(ticket.assignee.id)?{type:ticket.assignee.type.toLowerCase(),id:ticket.assignee.id}:null;
  const ambiguousAssignment=Boolean(direct&&nested&&(direct.type!==nested.type||direct.id!==nested.id));
  const assignment=ambiguousAssignment?null:direct||nested;
  const statuses=['automated','triage','open','waiting','closed'];
  const candidates=[ticket?.category,ticket?.status].filter(v=>typeof v==='string'&&statuses.includes(v.toLowerCase())).map(v=>v.toLowerCase());
  const category=candidates.length&&candidates.every(v=>v===candidates[0])?candidates[0]:null;
  return {assignment,category,ambiguousAssignment};
}
export function buildDeskHandoff(tool,action,ticketId,memberId){
  const assign=action==='assign', close=action==='close';
  if((!assign&&!close)||!validTicketId(ticketId)||!validMemberId(memberId)||tool?.annotations?.readOnlyHint===true)fail('Unsupported Desk handoff request',409);
  if(tool?.name!==(assign?'tickets_assign':'tickets_close')||!(assign?/assign a ticket to an admin or bot/i:/close a ticket/i).test(tool.description||''))fail('Expected Desk handoff tool not advertised',409);
  const schema=tool.inputSchema, props=schema?.properties;
  if(schema?.type!=='object'||!props||!Array.isArray(schema.required)||!Object.keys(schema).every(k=>['type','properties','required','additionalProperties','title','description','$schema'].includes(k)))fail('Unsupported Desk handoff schema',409);
  const args=assign?{ticketId,assigneeType:null,assigneeId:memberId}:{ticketId,adminId:memberId};
  if(assign){
    const a=props.assigneeType;
    const values=Array.isArray(a?.enum)?a.enum:(typeof a?.const==='string'?[a.const]:[]);
    const admins=values.filter(v=>typeof v==='string'&&v.toLowerCase()==='admin'&&(!Object.hasOwn(a,'const')||a.const===v));
    if(admins.length!==1)fail('Desk does not explicitly advertise an admin assignment type',409);
    args.assigneeType=admins[0];
  }
  if(schema.required.some(k=>!Object.hasOwn(args,k)))fail('Desk handoff requires unsupported parameters',409);
  for(const [k,v] of Object.entries(args)){
    const p=props[k];
    if(p?.type!=='string'||!Object.keys(p).every(x=>['type','description','title','enum','const','default','minLength','maxLength'].includes(x))||
       (p.enum&&!p.enum.includes(v))||(Object.hasOwn(p,'const')&&p.const!==v)||
       (Number.isInteger(p.minLength)&&v.length<p.minLength)||(Number.isInteger(p.maxLength)&&v.length>p.maxLength))fail('Desk handoff parameter schema incompatible: '+k,409);
  }
  return args;
}
export function handoffObserved(state,action,memberId){
  return action==='assign'?state.assignment?.type==='admin'&&state.assignment.id===memberId&&state.category!=='closed':action==='close'&&state.category==='closed';
}
export async function prepareDeskHandoff(ticketId,action,memberId,env=process.env,fetcher=fetch){
  if(deskHandoffMode(env)==='disabled')fail('Desk handoff disabled',503);
  const before=await getDeskTicket(ticketId,env,fetcher);
  if(handoffObserved(before,action,memberId))return {already:true,state:before};
  if(action==='close'&&(before.assignment?.type!=='admin'||before.assignment.id!==memberId))fail('Desk ticket is not verified as assigned to your mapped member; verify it in Desk first',409);
  if(action==='assign'&&(before.ambiguousAssignment||before.category==='closed'||before.assignment?.type==='admin'||(!before.assignment&&before.category!=='triage'&&before.category!=='automated')))fail('Ticket state is not verified as available for takeover; check Desk',409);
  const client=await connectDeskMcp(env,fetcher);
  try{
    const {tools}=await client.list(), name=action==='assign'?'tickets_assign':'tickets_close';
    const matches=tools.filter(t=>t.name===name);
    if(matches.length!==1)fail('Desk handoff tool not uniquely advertised',409);
    return {client,name,args:buildDeskHandoff(matches[0],action,ticketId,memberId),action,ticketId,memberId,env,fetcher};
  }catch(e){await client.close();throw e;}
}
export async function invokeDeskHandoff(prepared){
  // Do not retry, even if the mutation throws. Use a read-only ticket lookup instead.
  try{await prepared.client.call(prepared.name,prepared.args);}catch{}
  finally{await prepared.client.close();}
  try{
    const state=await getDeskTicket(prepared.ticketId,prepared.env,prepared.fetcher);
    if(handoffObserved(state,prepared.action,prepared.memberId))return {status:'verified',state,message:prepared.action==='assign'?'Desk human assignment verified. Confirm AI is paused in the visitor session.':'Desk ticket closure verified. Send a fresh visitor message to verify AI resumed.'};
  }catch{}
  return {status:'unknown',message:'Desk outcome not verified. Inspect the ticket and visitor session before taking another action. No automatic retry.'};
}
