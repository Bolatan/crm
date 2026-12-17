import { DomainError } from './domainError.js';

export function edgeReplyMode(env=process.env){
  return env.BOTPRESS_CHAT_PROVIDER!=='chat-api'&&env.BOTPRESS_API_TOKEN&&env.BOTPRESS_BOT_ID&&['test','live'].includes(env.BOTPRESS_EDGE_REPLY_MODE)?env.BOTPRESS_EDGE_REPLY_MODE:'disabled';
}
export function isEdgeThread(thread,env=process.env){
  return Boolean(thread?.source==='legacy'&&thread.historyIntegration==='edge'&&thread.botId===env.BOTPRESS_BOT_ID&&thread.providerConversationId);
}
const validId=value=>typeof value==='string'&&value.length>=28&&value.length<=36&&!/[\u0000-\u0020\u007f]/.test(value);
export function assertEdgeThread(thread,env=process.env){
  if(!isEdgeThread(thread,env)||!validId(thread.providerConversationId))throw new DomainError(409,'This is not a verified edge transcript for the configured bot');
}
export function replyPermission(mode,role,confirmed){
  if(mode==='disabled')throw new DomainError(503,'Native edge replies are disabled');
  if(mode==='test'&&!['admin','manager'].includes(role))throw new DomainError(403,'Only administrators can send a test reply');
  if(confirmed!==true)throw new DomainError(400,'Confirm the destination and that AI may still respond');
}
export async function edgeConversation(runtime,thread){
  const result=await runtime('conversations/'+encodeURIComponent(thread.providerConversationId),{});
  const conversation=result?.conversation;
  if(conversation?.id!==thread.providerConversationId||conversation?.integration!=='edge')throw new DomainError(409,'Botpress did not verify this conversation as edge');
  return conversation;
}
export async function prepareEdgeReply(runtime,thread,text,env=process.env){
  assertEdgeThread(thread,env);
  const botId=env.BOTPRESS_BOT_ID;
  if(!validId(botId))throw new DomainError(409,'Invalid configured Botpress bot ID');
  await edgeConversation(runtime,thread);
  // Official Botpress createMessage example uses event.botId as userId.
  // Use the configured, authenticated bot ID (never the visitor or a guessed sender).
  return {conversationId:thread.providerConversationId,userId:botId,type:'text',payload:{text},tags:{}};
}
// getMessage documents a string identifier, not the createMessage user/conversation ID length.
export const validProviderMessageId=value=>typeof value==='string'&&value.length>0&&value.length<=200&&/^[A-Za-z0-9_-]+$/.test(value);
export function acknowledgementIssues(result,body,expectedId){
  const m=result?.message;
  if(!m||typeof m!=='object')return ['message object missing'];
  const issues=[];
  if(!validProviderMessageId(m.id))issues.push('message ID missing or invalid');
  else if(expectedId&&m.id!==expectedId)issues.push('message ID differs');
  if(m.direction!=='outgoing')issues.push('outgoing direction not confirmed');
  if(m.conversationId!==body.conversationId)issues.push('conversation ID differs or missing');
  if(m.userId!==body.userId)issues.push('bot sender differs or missing');
  if(m.type!=='text')issues.push('text message type not confirmed');
  if(m.payload?.text!==body.payload.text)issues.push('text payload differs or missing');
  return issues;
}
export function verifyAcceptedMessage(result,body,expectedId){
  const issues=acknowledgementIssues(result,body,expectedId);
  if(issues.length)throw new DomainError(502,'Botpress did not confirm the expected outgoing message: '+issues.join('; '));
  return result.message;
}
export function replyDiagnostic(error){
  const status=error instanceof DomainError?error.extra?.providerStatus:null;
  if(Number.isInteger(status))return 'Botpress HTTP '+status;
  if(error instanceof DomainError){
    if(error.message.startsWith('Botpress did not confirm the expected outgoing message'))return error.message;
    if(error.message==='Botpress did not respond')return 'Botpress request timed out or connection failed';
    if(error.message==='Unexpected Botpress JSON response')return 'Botpress response was not valid JSON';
  }
  return 'Request outcome could not be confirmed';
}
export async function verifyOrLookup(runtime,result,body){
  const id=result?.message?.id;
  try{return {message:verifyAcceptedMessage(result,body),providerMessageId:id};}
  catch(firstError){
    if(!validProviderMessageId(id))return {providerMessageId:null,diagnostic:replyDiagnostic(firstError)};
    try{
      const lookup=await runtime('messages/'+encodeURIComponent(id),{});
      return {message:verifyAcceptedMessage(lookup,body,id),providerMessageId:id};
    }catch(error){
      return {providerMessageId:id,diagnostic:'Create acknowledgment: '+replyDiagnostic(firstError)+'. Read-only lookup: '+replyDiagnostic(error)};
    }
  }
}
export function matchingReplyCandidates(rows,body,sentAt){
  const start=+new Date(sentAt);
  if(!Number.isFinite(start))return 0;
  // Matching text/time is only a hint, not proof that this was the CRM request.
  return rows.filter(m=>{
    const time=+new Date(m?.createdAt);
    return Number.isFinite(time)&&time>=start-5000&&time<=start+120000&&acknowledgementIssues({message:m},body).length===0;
  }).length;
}
export function rejectedReply(error){
  return error instanceof DomainError&&[400,401,403,404,409,422].includes(error.extra?.providerStatus);
}
export function deskTicketId(conversation){
  // Botpress documented the conversation ticketId property for new Desk HITL tickets.
  const id=conversation?.ticketId;
  return typeof id==='string'&&/^tkt_[A-Za-z0-9_-]{1,100}$/.test(id)?id:null;
}

/** Expose only linkage metadata; never dump provider tags, users or payloads. */
export function deskLinkDiagnostic(conversation){
 const raw=conversation?.ticketId;
 return {conversationId:conversation.id,integration:conversation.integration,
  updatedAt:typeof conversation.updatedAt==='string'?conversation.updatedAt:null,
  ticketField:!Object.hasOwn(conversation,'ticketId')?'missing':raw==null||raw===''?'empty':deskTicketId(conversation)?'present':'invalid',
  ticketId:deskTicketId(conversation)};
}
export function edgeLookupCandidates(rows,ticketId,offset=0,limit=4){
 const candidates=rows.filter(row=>row?.integration==='edge'&&validId(row.id));
 // List linkage is a hint: always re-read the exact conversation before importing or enabling Desk.
 const hinted=candidates.find(row=>deskTicketId(row)===ticketId);
 const batch=candidates.slice(offset,offset+limit);
 return {hinted:hinted?.id||null,ids:Array.from(new Set([...(hinted?[hinted.id]:[]),...batch.map(r=>r.id)])),nextOffset:offset+limit<candidates.length?offset+limit:null,total:candidates.length};
}
export function verifiedDeskMatches(results,ticketId){
 return results.filter(result=>result?.integration==='edge'&&validId(result.id)&&deskTicketId(result)===ticketId);
}
