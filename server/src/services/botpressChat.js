import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { ChatThread,ChatMessage,NativeChatSync,BotpressHistorySource,DeskHandoffOperation } from '../models/BotpressChat.js';
import { DomainError } from './domainError.js';
import { hash, visitorId, messageText,bridgeAuthorized,chatProvider,historyParams,nativeSyncEnabled } from './botpressChatUtils.js';
import { discoverRuntimePage,testRuntimeSource,validIntegration,runtimeError } from './botpressRuntimeDiagnostics.js';
import { edgeReplyMode,isEdgeThread,assertEdgeThread,replyPermission,prepareEdgeReply,verifyAcceptedMessage,verifyOrLookup,replyDiagnostic,validProviderMessageId,matchingReplyCandidates,rejectedReply,edgeConversation,deskTicketId,deskLinkDiagnostic,edgeLookupCandidates,verifiedDeskMatches } from './botpressEdgeReply.js';
import { deskConfigured,deskReplyMode,getDeskTicket,validTicketId,inspectDesk,prepareDeskSend,invokeDeskSend,deskHandoffMode,deskMember,prepareDeskHandoff,invokeDeskHandoff } from './botpressDesk.js';
export { deskConfigured,deskReplyMode,inspectDesk,deskHandoffMode,deskMember } from './botpressDesk.js';
export { edgeReplyMode,isEdgeThread } from './botpressEdgeReply.js';
export { bridgeAuthorized } from './botpressChatUtils.js';

export const fail=(status,message)=>{ throw new DomainError(status,message); };
export const bridgeConfigured=()=>Boolean(chatProvider()==='chat-api'&&process.env.BOTPRESS_CHAT_WEBHOOK_ID&&process.env.BOTPRESS_CHAT_ENCRYPTION_KEY?.length>=32&&process.env.BOTPRESS_BRIDGE_SECRET?.length>=32&&process.env.BOTPRESS_BOT_ID);
export const historyConfigured=()=>Boolean(process.env.BOTPRESS_API_TOKEN&&process.env.BOTPRESS_BOT_ID);
export async function request(url,headers,body,method=body===undefined?'GET':'POST'){
  let response;
  try { response=await fetch(url,{method,headers:{...headers,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000),redirect:'error'}); }
  catch { fail(502,'Botpress did not respond'); }
  if(!response.ok)throw new DomainError(502,'Botpress returned HTTP '+response.status,{providerStatus:response.status});
  try{return await response.json();}catch{fail(502,'Unexpected Botpress JSON response');}
}
function chatRequest(thread,path,body){
  if(!bridgeConfigured())fail(503,'Botpress Chat API is not configured');
  const webhook=process.env.BOTPRESS_CHAT_WEBHOOK_ID;
  const key=jwt.sign({id:thread._id},process.env.BOTPRESS_CHAT_ENCRYPTION_KEY,{algorithm:'HS256'});
  return request('https://chat.botpress.cloud/'+encodeURIComponent(webhook)+path,{'x-user-key':key},body);
}
function runtime(path,params={},body){
  if(!historyConfigured())fail(503,'Botpress history API is not configured');
  return request('https://api.botpress.cloud/v1/chat/'+path+'?'+new URLSearchParams(params),{Authorization:'Bearer '+process.env.BOTPRESS_API_TOKEN,'x-bot-id':process.env.BOTPRESS_BOT_ID},body);
}
export async function record(thread,externalId,sender,payload,sentAt,extra={}){
  const text=messageText(payload);
  const timestamp=new Date(sentAt);
  const date=Number.isNaN(+timestamp)?new Date():timestamp;
  // A provider message may be received repeatedly; its identity is stable.
  await ChatMessage.updateOne({threadId:thread._id,externalId},{$setOnInsert:{threadId:thread._id,externalId,sender,text,payload,sentAt:date,...extra}},{upsert:true});
  if(!extra.hidden)await ChatThread.updateOne({_id:thread._id,$or:[{lastMessageAt:{$lte:date}},{lastMessageAt:{$exists:false}}]},{$set:{lastMessageAt:date,lastMessage:text}});
}
export async function withLease(id,fn,leaseMs=45000){
  const lease=randomUUID(), now=new Date();
  const thread=await ChatThread.findOneAndUpdate({_id:id,$or:[{leaseUntil:{$lt:now}},{leaseUntil:null}]},{$set:{lease,leaseUntil:new Date(+now+leaseMs)}},{new:true});
  if(!thread)fail(409,'Conversation busy; try again');
  try{return await fn(thread);}
  finally{await ChatThread.updateOne({_id:id,lease},{$unset:{lease:1,leaseUntil:1}});}
}
export async function getVisitor(token,create=false){
  const id=visitorId(token);
  let thread=await ChatThread.findOne({_id:id,source:'bridge'});
  if(!thread&&create){
    if(!bridgeConfigured())fail(503,'Botpress Chat API is not configured');
    thread=await ChatThread.findOneAndUpdate({_id:id},{$setOnInsert:{source:'bridge',status:'ai',botId:process.env.BOTPRESS_BOT_ID,lastMessageAt:new Date()}},{upsert:true,new:true});
  }
  if(thread&&thread.botId!==process.env.BOTPRESS_BOT_ID)fail(409,'Chat configuration changed; start a new chat');
  return thread;
}
async function initialise(thread){
  if(thread.providerConversationId)return;
  const u=await chatRequest(thread,'/users/get-or-create',{});
  if(!u.user?.id)fail(502,'Botpress user unavailable');
  const c=await chatRequest(thread,'/conversations/get-or-create',{id:thread._id});
  if(!c.conversation?.id)fail(502,'Botpress conversation unavailable');
  await ChatThread.updateOne({_id:thread._id},{$set:{providerUserId:u.user.id,providerConversationId:c.conversation.id}});
  thread.providerUserId=u.user.id;thread.providerConversationId=c.conversation.id;
}
export async function refreshBridge(thread){
  if(!thread.providerConversationId)return;
  // Start at newest messages; process a bounded number of pages per poll.
  let cursor;
  for(let page=0;page<3;page++){
    const suffix=cursor?'?'+new URLSearchParams({nextToken:cursor}):'';
    const data=await chatRequest(thread,'/conversations/'+encodeURIComponent(thread.providerConversationId)+'/messages'+suffix);
    for(const m of data.messages??[]){
      if(!m.id||!m.userId)continue;
      const sender=m.userId===thread.providerUserId?'visitor':'ai';
      const pending=sender==='visitor'?await ChatMessage.exists({threadId:thread._id,externalId:'provider:'+m.id}):null;
      if(!pending)await record(thread,'provider:'+m.id,sender,m.payload,m.createdAt,{hidden:sender==='ai'&&thread.status!=='ai'});
    }
    cursor=data.meta?.nextToken;if(!cursor)break;
  }
}
export async function visitorSend(thread,text,id){
  return withLease(thread._id,async locked=>{
    const existing=await ChatMessage.findOne({threadId:locked._id,clientRequestId:id});
    if(existing)return;
    if(locked.status==='closed')fail(409,'Conversation is closed. Start a new chat.');
    if(locked.lastSendAt&&Date.now()-+locked.lastSendAt<1200)fail(429,'Please wait before sending again');
    await ChatThread.updateOne({_id:locked._id},{$set:{lastSendAt:new Date()}});
    if(locked.status==='human'){
      await record(locked,'visitor:'+id,'visitor',{type:'text',text},new Date(),{clientRequestId:id});return;
    }
    await initialise(locked);
    const entry=await ChatMessage.create({threadId:locked._id,externalId:'visitor:'+id,clientRequestId:id,sender:'visitor',text,payload:{type:'text',text},sentAt:new Date(),status:'pending'});
    try{
      const result=await chatRequest(locked,'/messages',{conversationId:locked.providerConversationId,payload:{type:'text',text}});
      if(!result.message?.id)fail(502,'Botpress did not return a message ID');
      await ChatMessage.updateOne({_id:entry._id},{$set:{externalId:'provider:'+result.message.id,status:'sent',sentAt:new Date(result.message.createdAt||Date.now())}});
      await ChatThread.updateOne({_id:locked._id},{$set:{lastMessage:text,lastMessageAt:new Date()}});
    }catch(error){
      await ChatMessage.updateOne({_id:entry._id},{$set:{status:'unknown'}});
      throw error;
    }
  });
}
export async function readMessages(threadId,{visitor=false,before}={}){
  const filter={threadId,...(visitor?{hidden:{$ne:true}}:{})};
  if(before)filter.sentAt={$lt:new Date(before)};
  const docs=await ChatMessage.find(filter).sort({sentAt:-1,_id:-1}).limit(100).lean();
  return docs.reverse().map(m=>({id:String(m._id),sender:m.sender,text:m.text,sentAt:m.sentAt,status:m.status,hidden:m.hidden,actorId:visitor?undefined:m.actorId,deliveryDiagnostic:visitor?undefined:m.deliveryDiagnostic}));
}
// Scope the administrative override to the configured bot. A different bot falls back to env.
const historySourceId=()=>hash('botpress-history-source:'+process.env.BOTPRESS_BOT_ID);
export async function historySource(){
  const saved=process.env.BOTPRESS_BOT_ID?await BotpressHistorySource.findById(historySourceId()).lean():null;
  return {integration:saved?.integration||historyParams().integrationName,origin:saved?'crm':'environment',verifiedAt:saved?.verifiedAt||null};
}
export async function discoverHistory(cursor){
  try{return {status:'ok',...await discoverRuntimePage(runtime,cursor)};}
  catch(error){return {status:'error',...runtimeError(error)};}
}
export async function probeHistory(integration){
  const source=integration??(await historySource()).integration;
  return testRuntimeSource(runtime,source);
}
export async function selectHistorySource(integration){
  if(!validIntegration(integration))fail(400,'Invalid integration name');
  const result=await probeHistory(integration);
  if(!result.messagesEndpointVerified)return {saved:false,diagnostic:result};
  const verifiedAt=new Date();
  await BotpressHistorySource.updateOne({_id:historySourceId()},{$set:{integration,verifiedAt}},{upsert:true});
  return {saved:true,source:{integration,origin:'crm',verifiedAt},diagnostic:result};
}
async function importNativeConversation(item,source){
  if(!item?.id||item.integration!==source)return null;
  const id='legacy:'+hash(process.env.BOTPRESS_BOT_ID+':'+item.id);
  const existing=await ChatThread.exists({botId:process.env.BOTPRESS_BOT_ID,providerConversationId:item.id,source:'bridge'});
  if(existing)return null;
  const updated=new Date(item.updatedAt||item.createdAt||0);
  await ChatThread.updateOne({_id:id},{$set:{historyIntegration:source},$setOnInsert:{source:'legacy',status:'closed',botId:process.env.BOTPRESS_BOT_ID,providerConversationId:item.id,lastMessageAt:new Date(item.createdAt||0)}},{upsert:true});
  await ChatThread.updateOne({_id:id,$or:[{providerUpdatedAt:{$ne:updated}},{nativeSyncedAt:null},{nativeSyncedAt:{$lt:new Date(Date.now()-86400000)}}]},{$set:{nativeSyncPending:true,providerUpdatedAt:updated}});
  return id;
}
export async function importHistoryPage(cursor,integration){
  const source=integration??(await historySource()).integration;
  const data=await runtime('conversations',historyParams(cursor,process.env,source));
  if(!Array.isArray(data.conversations))fail(502,'Unexpected Runtime API conversation response');
  const ids=[];
  for(const item of data.conversations){const id=await importNativeConversation(item,source);if(id)ids.push(id);}
  return {imported:ids.length,ids,integration:source,nextToken:data.meta?.nextToken||null};
}
// Administrator-triggered, bounded read-only provider lookup. Import only a verified exact match.
export async function findDeskConversation(ticketId,cursor,offset=0){
  if(!validTicketId(ticketId))fail(400,'Enter the exact Desk ticket ID beginning with tkt_');
  await getDeskTicket(ticketId);
  const data=await runtime('conversations',historyParams(cursor,process.env,'edge'));
  if(!Array.isArray(data?.conversations))fail(502,'Unexpected Runtime API conversation response');
  const batch=edgeLookupCandidates(data.conversations,ticketId,offset);
  const results=await Promise.allSettled(batch.ids.map(id=>edgeConversation(runtime,{providerConversationId:id})));
  const checked=results.filter(r=>r.status==='fulfilled').map(r=>r.value);
  const matches=verifiedDeskMatches(checked,ticketId);
  const detail={ticketId,checked:results.length,readErrors:results.length-checked.length,
    missing:checked.filter(v=>deskLinkDiagnostic(v).ticketField!=='present').length,
    listHint:!!batch.hinted,nextCursor:batch.nextOffset!==null?(cursor||null):(data.meta?.nextToken||null),nextOffset:batch.nextOffset??0,
    more:batch.nextOffset!==null||!!data.meta?.nextToken};
  if(matches.length>1)return {...detail,status:'ambiguous',message:'Multiple Runtime conversations returned this Desk ticket ID. No conversation was imported or linked.'};
  if(matches.length===1){
    const conversation=matches[0];
    const id=await importNativeConversation(conversation,'edge');
    if(!id)return {...detail,status:'unverified',message:'Matching conversation is already managed by a different CRM bridge. No Desk link was created.'};
    return {...detail,status:'matched',id,conversationId:conversation.id,message:'Exact Runtime conversation and Desk ticket linkage verified. Open the transcript and verify the ticket before replying.'};
  }
  return {...detail,status:'unverified',message:batch.hinted?'List returned a possible ticket link, but the exact conversation read did not verify it. No link created.':'No exact ticket ID was returned by the checked Runtime conversations. This does not prove that the Desk ticket is unrelated.'};
}
export async function importMessagePage(thread,cursor){
  const data=await runtime('messages',{conversationId:thread.providerConversationId,...(cursor?{nextToken:cursor}:{})});
  if(!Array.isArray(data.messages))fail(502,'Unexpected Runtime API message response');
  for(const m of data.messages){
    if(!m.id)continue;
    await record(thread,'provider:'+m.id,m.direction==='incoming'?'visitor':'ai',m.payload,m.createdAt);
  }
  const nextToken=data.meta?.nextToken||null;
  await ChatThread.updateOne({_id:thread._id},{$set:{historicalCursor:nextToken,historicalComplete:!nextToken,nativeSyncPending:Boolean(nextToken),...(nextToken?{}:{nativeSyncedAt:new Date()})}});
  return {nextToken};
}

const nativeStateId=integration=>hash(process.env.BOTPRESS_BOT_ID+':'+integration);
export async function nativeSyncStatus(source){
  if(!nativeSyncEnabled())return {enabled:false};
  const state=await NativeChatSync.findById(nativeStateId(source??(await historySource()).integration)).lean();
  return {enabled:true,lastSuccessAt:state?.lastSuccessAt,lastError:state?.lastError};
}
export async function reconcileNative(){
  if(!nativeSyncEnabled())return {enabled:false};
  const {integration:source}=await historySource();
  const id=nativeStateId(source),lease=randomUUID(),now=new Date();
  await NativeChatSync.updateOne({_id:id},{$setOnInsert:{_id:id}},{upsert:true});
  const state=await NativeChatSync.findOneAndUpdate({_id:id,$or:[{leaseUntil:null},{leaseUntil:{$lt:now}}]},{$set:{lease,leaseUntil:new Date(+now+120000)}},{new:true});
  if(!state)return {enabled:true,busy:true};
  let imported=0,synced=0,failed=0,error;
  try{
    try{
      const page=await importHistoryPage(state.cursor||undefined,source);
      imported=page.imported;
      await NativeChatSync.updateOne({_id:id,lease},{$set:{cursor:page.nextToken}});
    }catch(e){failed++;error=e instanceof DomainError?e.message:'Native sync failed';}
    // One discovery request and at most two message requests per invocation. The queue rotates fairly.
    const pending=await ChatThread.find({source:'legacy',botId:process.env.BOTPRESS_BOT_ID,historyIntegration:source,nativeSyncPending:true}).sort({nativeSyncAttemptAt:1,_id:1}).limit(2);
    for(const thread of pending){
      try{
        await withLease(thread._id,async locked=>{
          await ChatThread.updateOne({_id:locked._id},{$set:{nativeSyncAttemptAt:new Date()}});
          await importMessagePage(locked,locked.historicalCursor||undefined);
        });
        synced++;
      }catch(e){failed++;error=e instanceof DomainError?e.message:'Native sync failed';}
    }
    await NativeChatSync.updateOne({_id:id,lease},{$set:{lastError:error||null,...(failed?{}:{lastSuccessAt:new Date()})}});
    return {enabled:true,imported,synced,failed};
  }finally{await NativeChatSync.updateOne({_id:id,lease},{$unset:{lease:1,leaseUntil:1}});}
}
export async function reconcileRecentChats(){
  if(!bridgeConfigured()){
    try{return {enabled:nativeSyncEnabled(),native:await reconcileNative()};}
    catch{return {enabled:nativeSyncEnabled(),native:{failed:1}};}
  }
  const threads=await ChatThread.find({source:'bridge',botId:process.env.BOTPRESS_BOT_ID,status:'ai',providerConversationId:{$exists:true},lastMessageAt:{$gte:new Date(Date.now()-7*86400000)}}).sort({lastMessageAt:-1}).limit(5);
  let synced=0,failed=0;
  for(const t of threads){try{await withLease(t._id,refreshBridge);synced++;}catch{failed++;}}
  return {synced,failed};
}

export async function edgeHandoffInfo(thread){
  assertEdgeThread(thread);
  const conversation=await edgeConversation(runtime,thread);
  return {ticketId:deskTicketId(conversation),aiState:'unknown',diagnostic:deskLinkDiagnostic(conversation)};
}
export async function claimEdgeThread(threadId,actor,role,release=false){
  return withLease(threadId,async thread=>{
    assertEdgeThread(thread);
    const modes=[deskReplyMode(),edgeReplyMode(),deskMember(actor)?deskHandoffMode():'disabled'];
    const mode=modes.includes('live')?'live':modes.includes('test')?'test':'disabled';
    if(mode==='disabled')fail(503,'Native replies are disabled');
    if(mode==='test'&&!['admin','manager'].includes(role))fail(403,'Test mode requires administrator access');
    if(thread.assignedTo&&thread.assignedTo!==actor&&(!release||!['admin','manager'].includes(role)))fail(409,'Another agent owns this conversation');
    await ChatThread.updateOne({_id:thread._id},{$set:{assignedTo:release?null:actor}});
  });
}
export async function sendEdgeReply(threadId,actor,role,id,text,confirmed){
  replyPermission(edgeReplyMode(),role,confirmed);
  return withLease(threadId,async thread=>{
    assertEdgeThread(thread);
    if(thread.assignedTo!==actor)fail(403,'Claim this transcript in CRM before sending');
    const existing=await ChatMessage.findOne({threadId:thread._id,clientRequestId:id});
    if(existing){
      if(existing.actorId!==actor||existing.text!==text||existing.sender!=='agent')fail(409,'Message request ID already used');
      return {status:existing.status,duplicate:true,message:'Existing request; not sent again'+(existing.deliveryDiagnostic?' · '+existing.deliveryDiagnostic:'')};
    }
    if(thread.lastSendAt&&Date.now()-+thread.lastSendAt<1200)fail(429,'Please wait before sending again');
    const body=await prepareEdgeReply(runtime,thread,text);
    // Write the idempotency record before any provider mutation. Uncertain requests are never replayed.
    const entry=await ChatMessage.create({threadId:thread._id,externalId:'edge-agent:'+id,clientRequestId:id,sender:'agent',actorId:actor,text,payload:{type:'text',text},sentAt:new Date(),status:'pending'});
    await ChatThread.updateOne({_id:thread._id},{$set:{lastSendAt:new Date()}});
    let result,providerMessageId;
    try{
      const raw=await runtime('messages',{},body);
      const checked=await verifyOrLookup(runtime,raw,body);
      providerMessageId=checked.providerMessageId;
      if(!checked.message){
        await ChatMessage.updateOne({_id:entry._id},{$set:{status:'unknown',providerMessageId,deliveryDiagnostic:checked.diagnostic}});
        return {status:'unknown',message:checked.diagnostic+'. Check the widget before sending again'};
      }
      const message=checked.message;
      const date=new Date(message.createdAt||Date.now());
      await ChatMessage.updateOne({_id:entry._id},{$set:{externalId:'provider:'+message.id,providerMessageId:message.id,status:'accepted',sentAt:Number.isNaN(+date)?new Date():date}});
      await ChatThread.updateOne({_id:thread._id,$or:[{lastMessageAt:{$lte:Number.isNaN(+date)?new Date():date}},{lastMessageAt:{$exists:false}}]},{$set:{lastMessage:text,lastMessageAt:Number.isNaN(+date)?new Date():date}});
      result={status:'accepted',message:'Botpress accepted the outgoing message; verify it appeared in the visitor widget'};
    }catch(error){
      const status=rejectedReply(error)?'rejected':'unknown',diagnostic=replyDiagnostic(error);
      await ChatMessage.updateOne({_id:entry._id},{$set:{status,deliveryDiagnostic:diagnostic,...(providerMessageId?{providerMessageId}:{})}});
      result={status,message:diagnostic+'. '+(status==='rejected'?'Request rejected; no automatic retry':'Check the original widget and transcript before sending again')};
    }
    return result;
  });
}

export async function refreshEdgeRecent(threadId){
  return withLease(threadId,async thread=>{
    assertEdgeThread(thread);
    if(thread.edgeRecentAt&&Date.now()-+thread.edgeRecentAt<15000)return {throttled:true};
    await ChatThread.updateOne({_id:thread._id},{$set:{edgeRecentAt:new Date()}});
    const data=await runtime('messages',{conversationId:thread.providerConversationId});
    if(!Array.isArray(data?.messages))fail(502,'Unexpected Runtime API message response');
    let count=0;
    for(const m of data.messages){
      if(!m?.id||m.conversationId!==thread.providerConversationId||!['incoming','outgoing'].includes(m.direction))continue;
      await record(thread,'provider:'+m.id,m.direction==='incoming'?'visitor':'ai',m.payload,m.createdAt);count++;
    }
    // Do not modify the historical import cursor.
    return {count,hasMore:Boolean(data.meta?.nextToken)};
  });
}

export async function checkEdgeReply(threadId,messageId){
  const thread=await ChatThread.findById(threadId);
  assertEdgeThread(thread);
  if(!/^[a-f0-9]{24}$/i.test(messageId))fail(400,'Invalid message ID');
  const entry=await ChatMessage.findOne({_id:messageId,threadId,sender:'agent',externalId:/^edge-agent:/,status:{$in:['unknown','pending']}});
  if(!entry)fail(404,'Uncertain native agent reply not found');
  const body={conversationId:thread.providerConversationId,userId:thread.botId,type:'text',payload:{text:entry.text}};
  if(validProviderMessageId(entry.providerMessageId)){
    try{
      const data=await runtime('messages/'+encodeURIComponent(entry.providerMessageId),{});
      verifyAcceptedMessage(data,body,entry.providerMessageId);
      return {status:'accepted',message:'Exact provider message found and verified. Botpress acceptance confirmed; visitor delivery still requires checking the widget.'};
    }catch(error){return {status:'unknown',message:'Read-only provider lookup: '+replyDiagnostic(error)+'. No message was resent.'};}
  }
  const time=+new Date(entry.sentAt);
  if(!Number.isFinite(time))fail(409,'Message has no valid timestamp');
  // List only within the original send window; never infer delivery from a matching text.
  const data=await runtime('messages',{conversationId:thread.providerConversationId,afterDate:new Date(time-5000).toISOString(),beforeDate:new Date(time+120000).toISOString()});
  if(!Array.isArray(data?.messages))fail(502,'Unexpected Runtime API message response');
  const count=matchingReplyCandidates(data.messages,body,entry.sentAt);
  return {status:'unknown',message:count?count+' matching outgoing candidate(s) in the send window. No original provider ID was saved, so this is not proof of delivery. Check the widget.':('No exact outgoing candidate found on the returned page. '+(data.meta?.nextToken?'More pages may exist. ':'')+'This does not prove failure; check the widget before considering a new reply.')};
}

export async function deskTicketForThread(thread){
  assertEdgeThread(thread);
  const conversation=await edgeConversation(runtime,thread);
  const ticketId=deskTicketId(conversation);
  if(!ticketId)fail(409,'No verified Desk ticket ID on the selected Runtime conversation. If a Desk ticket already exists, use Find conversation by Desk ticket ID.');
  return getDeskTicket(ticketId);
}
export async function sendDeskReply(threadId,actor,role,id,text,confirmed){
  replyPermission(deskReplyMode(),role,confirmed);
  return withLease(threadId,async thread=>{
    assertEdgeThread(thread);
    if(thread.assignedTo!==actor)fail(403,'Claim this transcript in CRM before sending');
    const existing=await ChatMessage.findOne({threadId:thread._id,clientRequestId:id});
    if(existing){
      if(existing.actorId!==actor||existing.text!==text||existing.sender!=='agent'||!existing.externalId.startsWith('desk-agent:'))fail(409,'Message request ID already used');
      return {status:existing.status,duplicate:true,message:'Existing Desk request; not sent again'};
    }
    // Resolve the provider ticket from the exact Runtime conversation, not from arbitrary UI input.
    const conversation=await edgeConversation(runtime,thread);
    const ticketId=deskTicketId(conversation);
    if(!ticketId)fail(409,'No verified Desk ticket ID. Escalate this conversation first.');
    const prepared=await prepareDeskSend(ticketId,text);
    let entry,result;
    try{
      entry=await ChatMessage.create({threadId:thread._id,externalId:'desk-agent:'+id,clientRequestId:id,sender:'agent',actorId:actor,text,payload:{type:'text',text},sentAt:new Date(),status:'pending'});
      result=await invokeDeskSend(prepared);
      await ChatMessage.updateOne({_id:entry._id},{$set:{status:result.status,deliveryDiagnostic:result.message}});
      if(result.status==='accepted')await ChatThread.updateOne({_id:thread._id},{$set:{lastMessageAt:new Date(),lastMessage:text}});
      return result;
    }catch(error){
      if(entry)await ChatMessage.updateOne({_id:entry._id},{$set:{status:'unknown',deliveryDiagnostic:'Desk request outcome uncertain; inspect the Desk ticket before retrying'}});
      throw error;
    }finally{
      // If local persistence failed before invocation, still terminate the session.
      if(!result)await prepared.client.close();
    }
  },90000);
}

export async function performDeskHandoff(threadId,actor,role,id,action,confirmed){
  replyPermission(deskHandoffMode(),role,confirmed);
  const member=deskMember(actor);
  if(!member)fail(403,'No Desk member mapped to this CRM user');
  return withLease(threadId,async thread=>{
    assertEdgeThread(thread);
    const key=threadId+':'+id;
    const existing=await DeskHandoffOperation.findById(key);
    if(existing){
      if(existing.actorId!==actor||existing.action!==action)fail(409,'Handoff request ID already used');
      return {status:existing.status,message:existing.message||'Previous request outcome pending; inspect Desk',duplicate:true};
    }
    if(thread.assignedTo!==actor)fail(403,'Claim this transcript in CRM before handoff');
    const {ticketId}=await deskTicketForThread(thread);
    const prepared=await prepareDeskHandoff(ticketId,action,member);
    if(prepared.already)return {status:'verified',message:'Requested Desk state already verified; no mutation sent',state:prepared.state};
    let entry,result;
    try{
      entry=await DeskHandoffOperation.create({_id:key,threadId,ticketId,actorId:actor,action,status:'pending'});
      result=await invokeDeskHandoff(prepared);
      await DeskHandoffOperation.updateOne({_id:key},{$set:{status:result.status,message:result.message}});
      // The CRM claim deliberately persists. Release manually only after checking AI resumed.
      return result;
    }catch(error){
      if(entry)await DeskHandoffOperation.updateOne({_id:key},{$set:{status:'unknown',message:'Handoff outcome uncertain; inspect Desk before another action'}});
      throw error;
    }finally{if(!result)await prepared.client.close();}
  },90000);
}
