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
export async function prepareEdgeReply(runtime,thread,text){
  if(!validId(thread.providerConversationId))throw new DomainError(409,'Invalid provider conversation ID');
  await edgeConversation(runtime,thread);
  const data=await runtime('messages',{conversationId:thread.providerConversationId});
  if(!Array.isArray(data?.messages))throw new DomainError(502,'Unexpected Runtime API message response');
  const rows=data.messages.filter(m=>m?.conversationId===thread.providerConversationId);
  const incoming=new Set(rows.filter(m=>m.direction==='incoming').map(m=>m.userId));
  // Never infer the bot's user ID from its public bot ID or reuse a visitor identity.
  const sample=rows.find(m=>m.direction==='outgoing'&&m.type==='text'&&typeof m.payload?.text==='string'&&validId(m.userId)&&!incoming.has(m.userId));
  if(!sample)throw new DomainError(409,'No recent outbound text with a verified sender. Ask the bot to reply to a fresh test message, then try again');
  return {conversationId:thread.providerConversationId,userId:sample.userId,type:'text',payload:{text},tags:{}};
}
export function verifyAcceptedMessage(result,body){
  const message=result?.message;
  if(!validId(message?.id)||message.direction!=='outgoing'||message.conversationId!==body.conversationId||message.userId!==body.userId||message.type!=='text'||message.payload?.text!==body.payload.text)
    throw new DomainError(502,'Botpress did not confirm the expected outgoing message');
  return message;
}
export function rejectedReply(error){
  return error instanceof DomainError&&[400,401,403,404,409,422].includes(error.extra?.providerStatus);
}
export function deskTicketId(conversation){
  // Botpress documented the conversation ticketId property for new Desk HITL tickets.
  const id=conversation?.ticketId;
  return typeof id==='string'&&/^tkt_[A-Za-z0-9_-]{1,100}$/.test(id)?id:null;
}
