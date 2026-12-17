import {test} from 'node:test';
import assert from 'node:assert/strict';
import {edgeReplyMode,isEdgeThread,assertEdgeThread,replyPermission,prepareEdgeReply,verifyAcceptedMessage,rejectedReply,deskTicketId} from '../src/services/botpressEdgeReply.js';
import {DomainError} from '../src/services/domainError.js';
const thread={source:'legacy',historyIntegration:'edge',botId:'bot',providerConversationId:'conv_'+'a'.repeat(26)};
const sender='user_'+'b'.repeat(26),visitor='user_'+'c'.repeat(26);
const env={BOTPRESS_BOT_ID:'bot',BOTPRESS_API_TOKEN:'secret'};
test('disabled by default and explicit test or live mode only',()=>{
 assert.equal(edgeReplyMode(env),'disabled');assert.equal(edgeReplyMode({...env,BOTPRESS_EDGE_REPLY_MODE:'test'}),'test');assert.equal(edgeReplyMode({...env,BOTPRESS_EDGE_REPLY_MODE:'live',BOTPRESS_CHAT_PROVIDER:'chat-api'}),'disabled');
 assert.throws(()=>replyPermission('test','rep',true),/administrators/);assert.throws(()=>replyPermission('live','rep',false),/Confirm/);assert.doesNotThrow(()=>replyPermission('test','admin',true));
});
test('native edge thread must match configured bot',()=>{
 assert.equal(isEdgeThread(thread,env),true);assert.equal(isEdgeThread({...thread,historyIntegration:'webchat'},env),false);assert.throws(()=>assertEdgeThread({...thread,botId:'other'},env),/not a verified/);
});
test('read only preparation uses actual outgoing sender and exact edge conversation',async()=>{
 const calls=[];
 const body=await prepareEdgeReply(async(path,params)=>{calls.push([path,params]);return path.startsWith('conversations/')?{conversation:{id:thread.providerConversationId,integration:'edge'}}:{messages:[
 {conversationId:thread.providerConversationId,direction:'incoming',userId:visitor,type:'text',payload:{text:'hi'}},
 {conversationId:thread.providerConversationId,direction:'outgoing',userId:sender,type:'text',payload:{text:'bot response'}}
 ]};},thread,'Hello from CRM');
 assert.deepEqual(calls,[['conversations/'+thread.providerConversationId,{}],['messages',{conversationId:thread.providerConversationId}]]);
 assert.deepEqual(body,{conversationId:thread.providerConversationId,userId:sender,type:'text',payload:{text:'Hello from CRM'},tags:{}});
});
test('no guessing sender or cross-integration delivery',async()=>{
 await assert.rejects(prepareEdgeReply(async()=>({conversation:{id:thread.providerConversationId,integration:'other'}}),thread,'test'),/did not verify/);
 await assert.rejects(prepareEdgeReply(async(path)=>path.startsWith('conversations/')?{conversation:{id:thread.providerConversationId,integration:'edge'}}:{messages:[{conversationId:thread.providerConversationId,direction:'incoming',userId:visitor,type:'text',payload:{text:'hi'}}]},thread,'test'),/No recent outbound/);
});
test('acknowledgment requires expected outgoing message and same destination',()=>{
 const body={conversationId:thread.providerConversationId,userId:sender,type:'text',payload:{text:'hi'},tags:{}};
 const m={...body,id:'msg_'+'d'.repeat(26),direction:'outgoing'};
 assert.equal(verifyAcceptedMessage({message:m},body).id,m.id);
 for(const wrong of [{direction:'incoming'},{conversationId:'different'},{userId:visitor},{payload:{text:'different'}}])assert.throws(()=>verifyAcceptedMessage({message:{...m,...wrong}},body),/did not confirm/);
});
test('explicit upstream rejection distinguished from uncertainty; Desk ticket is optional',()=>{
 assert.equal(rejectedReply(new DomainError(502,'HTTP 403',{providerStatus:403})),true);
 assert.equal(rejectedReply(new DomainError(502,'timeout')),false);
 assert.equal(rejectedReply(new DomainError(502,'HTTP 500',{providerStatus:500})),false);
 assert.equal(deskTicketId({ticketId:'tkt_example'}),'tkt_example');assert.equal(deskTicketId({}),null);
});
