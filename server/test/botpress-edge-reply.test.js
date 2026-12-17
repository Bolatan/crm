import {test} from 'node:test';
import assert from 'node:assert/strict';
import {edgeReplyMode,isEdgeThread,assertEdgeThread,replyPermission,prepareEdgeReply,verifyAcceptedMessage,rejectedReply,deskTicketId} from '../src/services/botpressEdgeReply.js';
import {DomainError} from '../src/services/domainError.js';
const sender='a5d9e550-51c7-4ae5-ab38-654086f99f35',visitor='user_'+'c'.repeat(26);
const thread={source:'legacy',historyIntegration:'edge',botId:sender,providerConversationId:'conv_'+'a'.repeat(26)};
const env={BOTPRESS_BOT_ID:sender,BOTPRESS_API_TOKEN:'secret'};
test('disabled by default and explicit test or live mode only',()=>{
 assert.equal(edgeReplyMode(env),'disabled');assert.equal(edgeReplyMode({...env,BOTPRESS_EDGE_REPLY_MODE:'test'}),'test');assert.equal(edgeReplyMode({...env,BOTPRESS_EDGE_REPLY_MODE:'live',BOTPRESS_CHAT_PROVIDER:'chat-api'}),'disabled');
 assert.throws(()=>replyPermission('test','rep',true),/administrators/);assert.throws(()=>replyPermission('live','rep',false),/Confirm/);assert.doesNotThrow(()=>replyPermission('test','admin',true));
});
test('native edge thread must match configured bot',()=>{
 assert.equal(isEdgeThread(thread,env),true);assert.equal(isEdgeThread({...thread,historyIntegration:'webchat'},env),false);assert.throws(()=>assertEdgeThread({...thread,botId:'other'},env),/not a verified/);
});
test('preparation uses configured bot ID and exact edge conversation without requiring prior sender metadata',async()=>{
 const calls=[];
 const body=await prepareEdgeReply(async(path,params)=>{calls.push([path,params]);return {conversation:{id:thread.providerConversationId,integration:'edge'}};},thread,'Hello from CRM',env);
 assert.deepEqual(calls,[['conversations/'+thread.providerConversationId,{}]]);
 assert.deepEqual(body,{conversationId:thread.providerConversationId,userId:sender,type:'text',payload:{text:'Hello from CRM'},tags:{}});
});
test('reject cross-integration, cross-bot and invalid bot IDs before sending',async()=>{
 await assert.rejects(prepareEdgeReply(async()=>({conversation:{id:thread.providerConversationId,integration:'other'}}),thread,'test',env),/did not verify/);
 await assert.rejects(prepareEdgeReply(async()=>{throw new Error('not reached');},{...thread,botId:'other'},'test',env),/not a verified/);
 await assert.rejects(prepareEdgeReply(async()=>{throw new Error('not reached');},{...thread,botId:'short'},'test',{...env,BOTPRESS_BOT_ID:'short'}),/Invalid configured/);
 await assert.rejects(prepareEdgeReply(async()=>({conversation:{id:'different',integration:'edge'}}),thread,'test',env),/did not verify/);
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
