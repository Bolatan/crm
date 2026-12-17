import { DomainError } from './domainError.js';
import { connectDeskMcp, validTicketId, deskTicketState } from './botpressDesk.js';
const fail=(message,status=502)=>{throw new DomainError(status,message);};
const str=(value,max=500)=>typeof value==='string'?value.slice(0,max):null;
const date=value=>typeof value==='string'&&!Number.isNaN(+new Date(value))?value:null;

// Discover exact read-only tools; do not guess undocumented input or cursor parameters.
export function readArguments(tool,kind,ticketId,cursor){
 const name=kind==='tickets'?'tickets_list':'ticketActivities_list';
 const desc=tool?.description||'',schema=tool?.inputSchema,props=schema?.properties??{};
 if(tool?.name!==name||tool.annotations?.readOnlyHint===false||!/(list|retrieve|get|fetch|search)/i.test(desc)||schema?.type!=='object'||(schema.required!==undefined&&!Array.isArray(schema.required))||['oneOf','allOf','anyOf','if','$ref','dependentRequired','patternProperties'].some(k=>Object.hasOwn(schema,k)))fail('Desk did not advertise a compatible '+name+' read schema',409);
 const args={};
 if(kind==='activities'){
  if(!validTicketId(ticketId)||props.ticketId?.type!=='string')fail('Desk activity tool does not advertise an exact ticket ID',409);
  args.ticketId=ticketId;
 }
 const cursorKey=['cursor','nextToken','pageToken'].find(k=>props[k]?.type==='string');
 if(cursor){if(!cursorKey||typeof cursor!=='string'||cursor.length>2000)fail('Desk pagination is not supported by the advertised schema',409);args[cursorKey]=cursor;}
 // Set a bounded page size only when the live schema advertises a compatible numeric parameter.
 const limitKey=['limit','pageSize'].find(k=>['integer','number'].includes(props[k]?.type));
 if(limitKey){
  const p=props[limitKey],min=p.minimum??1,max=p.maximum??50;
  if(!Number.isFinite(min)||!Number.isFinite(max)||min>50||max<min)fail('Desk page size is unsupported',409);
  args[limitKey]=Math.min(50,max);
 }
 if((schema.required||[]).some(k=>!Object.hasOwn(args,k)))fail('Desk read tool requires additional unsupported fields; use Desk directly',409);
 for(const [k,v] of Object.entries(args)){
  const p=props[k];
  if((p.enum&&!p.enum.includes(v))||(Object.hasOwn(p,'const')&&p.const!==v)||(typeof v==='string'&&((Number.isInteger(p.minLength)&&v.length<p.minLength)||(Number.isInteger(p.maxLength)&&v.length>p.maxLength))))fail('Desk read arguments do not satisfy advertised schema',409);
 }
 return {args,cursorKey};
}
function unwrap(result){
 if(!result||result.isError)fail('Desk read tool did not succeed');
 let data=result.structuredContent;
 if(!data){
  const blocks=Array.isArray(result.content)?result.content.filter(b=>b.type==='text'&&typeof b.text==='string'):[];
  if(blocks.length!==1)fail('Desk read tool did not return a structured list');
  try{data=JSON.parse(blocks[0].text);}catch{fail('Desk read tool returned non-JSON content');}
 }
 for(let i=0;i<3;i++){
  if(!data||Array.isArray(data))break;
  if(data.error)fail('Desk read tool returned an error');
  if(data.result&&typeof data.result==='object'){data=data.result;continue;}
  if(data.data&&typeof data.data==='object'){data=data.data;continue;}
  if(data.json&&typeof data.json==='object'){data=data.json;continue;}
  break;
 }
 return data;
}
export function safeTicket(ticket){
 const id=ticket?.id??ticket?.ticketId;
 if(!validTicketId(id))fail('Desk returned an invalid ticket identity');
 const state=deskTicketState(ticket);
 return {id,title:str(ticket.title??ticket.subject),category:state.category,assignmentType:state.assignment?.type??null,updatedAt:date(ticket.updatedAt),createdAt:date(ticket.createdAt)};
}
export function safeActivity(activity,ticketId){
 if(activity?.ticketId!=null&&activity.ticketId!==ticketId)fail('Desk returned an activity for another ticket');
 const id=activity?.id??activity?.activityId;
 if(typeof id!=='string'||!id||id.length>200)fail('Desk returned an invalid activity identity');
 return {id,type:str(activity.activityType??activity.type,100)||'unknown',body:str(activity.body??activity.text,12000),createdAt:date(activity.createdAt),authorType:str(activity.authorType??activity.actorType,100)};
}
export function readPage(result,kind,ticketId,cursorKey){
 const data=unwrap(result);
 const rows=Array.isArray(data)?data:data?.[kind]??data?.items??(kind==='activities'?data?.ticketActivities:undefined);
 if(!Array.isArray(rows)||rows.length>500)fail('Desk returned an unsupported list response');
 const cursor=data?.nextCursor??data?.nextToken??data?.nextPageToken??data?.meta?.nextCursor??data?.meta?.nextToken??null;
 const nextCursor=cursorKey&&typeof cursor==='string'&&cursor.length<=2000&&cursor?cursor:null;
 return {items:rows.map(row=>kind==='tickets'?safeTicket(row):safeActivity(row,ticketId)),nextCursor,partial:(!nextCursor&&Boolean(cursor||data?.hasMore))};
}
export async function readDeskInbox(kind,{ticketId,cursor}={},env=process.env,fetcher=fetch){
 const client=await connectDeskMcp(env,fetcher);
 try{
  const {tools}=await client.list();
  const name=kind==='tickets'?'tickets_list':'ticketActivities_list';
  const matches=tools.filter(tool=>tool.name===name);
  if(matches.length!==1)fail('Desk did not advertise '+name+' uniquely; use the exact ticket lookup or Desk UI',409);
  const {args,cursorKey}=readArguments(matches[0],kind,ticketId,cursor);
  const page=readPage(await client.call(name,args),kind,ticketId,cursorKey);
  if(cursor&&page.nextCursor===cursor)fail('Desk returned a repeated pagination cursor');
  return page;
 }finally{await client.close();}
}
