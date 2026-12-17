import { DomainError } from './domainError.js';

// The Runtime API documents integrationName as an optional filter and returns
// integration and channel on conversation objects. Discovery never writes data.
export const discoveryParams=cursor=>({sortField:'updatedAt',sortDirection:'desc',...(cursor?{nextToken:cursor}:{})});
export function validIntegration(value){
  return typeof value==='string'&&value.length>0&&value.length<=200&&value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value);
}
function validCursor(data){
  const cursor=data?.meta?.nextToken;
  if(cursor!=null&&typeof cursor!=='string')throw new DomainError(502,'Unexpected Runtime API pagination response');
  return cursor||null;
}
function conversations(data){
  if(!Array.isArray(data?.conversations))throw new DomainError(502,'Unexpected Runtime API conversation response');
  return data.conversations;
}
export async function discoverRuntimePage(runtime,cursor){
  const data=await runtime('conversations',discoveryParams(cursor));
  const rows=conversations(data),groups=new Map();
  let unknown=0;
  for(const row of rows){
    if(!validIntegration(row?.integration)){unknown++;continue;}
    const entry=groups.get(row.integration)||{name:row.integration,count:0,channels:[]};
    entry.count++;
    if(validIntegration(row.channel)&&!entry.channels.includes(row.channel))entry.channels.push(row.channel);
    groups.set(row.integration,entry);
  }
  return {integrations:[...groups.values()].sort((a,b)=>a.name.localeCompare(b.name)),conversationCount:rows.length,unknownCount:unknown,nextToken:validCursor(data)};
}
export function runtimeError(error){
  const upstream=error instanceof DomainError?error.extra?.providerStatus:undefined;
  const messages={
    401:'Authentication rejected. Check the Botpress personal access token.',
    403:'Access denied. Confirm the token account can access this bot and workspace.',
    404:'Bot or Runtime resource not found. Confirm the bot ID and API availability.',
    429:'Botpress rate limit reached. Wait before retrying.'
  };
  return {upstreamStatus:upstream||null,message:messages[upstream]||(upstream>=500?'Botpress is temporarily unavailable. Try again later.':error instanceof DomainError?error.message:'Runtime API diagnostic failed. Try again later.')};
}
export async function testRuntimeSource(runtime,integration){
  if(!validIntegration(integration))throw new DomainError(400,'Invalid integration name');
  let rows,nextToken;
  try{
    const data=await runtime('conversations',{...discoveryParams(),integrationName:integration});
    rows=conversations(data);nextToken=validCursor(data);
  }catch(error){return {integration,status:'error',stage:'conversations',...runtimeError(error),messagesEndpointVerified:false};}
  const common={integration,conversations:rows.length,hasMore:Boolean(nextToken)};
  if(!rows.length)return {...common,status:'empty',stage:'conversations',messagesEndpointVerified:false,message:'No matching conversations on the first filtered page. Discover integrations without a filter; Viber access is not verified.'};
  const sample=rows.find(row=>row?.integration===integration&&typeof row.id==='string'&&row.id);
  if(!sample)return {...common,status:'unverified',stage:'conversations',messagesEndpointVerified:false,message:'Returned conversations do not identify the requested integration. The source cannot be verified.'};
  try{
    const data=await runtime('messages',{conversationId:sample.id});
    if(!Array.isArray(data?.messages))throw new DomainError(502,'Unexpected Runtime API message response');
    return {...common,status:'ok',stage:'messages',messagesEndpointVerified:true,sampleMessageCount:data.messages.length,message:'Conversation and message endpoints are accessible. Confirm a known Viber test transcript before enabling automatic sync.'};
  }catch(error){return {...common,status:'error',stage:'messages',messagesEndpointVerified:false,...runtimeError(error)};}
}
