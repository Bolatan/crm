import { Router } from 'express';
import { connectDB } from '../db.js';
import { requireAuth } from '../middleware/session.js';
import { enabled,hasAnyRole } from '../oik/policy.js';
import { allowed,permittedRole } from '../oik/access.js';
import { audit } from '../oik/models.js';
import { ChatThread } from '../models/BotpressChat.js';
import { bridgeAuthorized,bridgeConfigured,historyConfigured,fail,getVisitor,visitorSend,refreshBridge,readMessages,withLease,record,importHistoryPage,importMessagePage,probeHistory,nativeSyncStatus,reconcileNative,historySource,discoverHistory,selectHistorySource,edgeReplyMode,isEdgeThread,edgeHandoffInfo,claimEdgeThread,sendEdgeReply,refreshEdgeRecent,checkEdgeReply,deskConfigured,deskReplyMode,inspectDesk,deskTicketForThread,sendDeskReply,deskHandoffMode,deskMember,performDeskHandoff,findDeskConversation } from '../services/botpressChat.js';

import { readDeskInbox } from '../services/botpressDeskInboxRead.js';
import { ticketDetail,deskInboxMutation } from '../services/botpressDeskInbox.js';
import { validTicketId } from '../services/botpressDesk.js';
import { validIntegration } from '../services/botpressRuntimeDiagnostics.js';
import { chatProvider } from '../services/botpressChatUtils.js';

export const visitorRouter=Router();
visitorRouter.use((req,res,next)=>{
  res.set('Cache-Control','no-store');
  if(!bridgeAuthorized(req.get('x-chat-bridge-key')))return res.status(401).json({error:'Unauthorized bridge'});
  if(!bridgeConfigured())return res.status(503).json({error:'Chat API bridge disabled'});
  next();
});
visitorRouter.use(async(_req,_res,next)=>{await connectDB();next();});
function validMessage(body){
  const text=typeof body?.text==='string'?body.text.trim():'';
  if(!text||text.length>4000)fail(400,'Enter a message up to 4000 characters');
  return text;
}
visitorRouter.get('/',async(req,res)=>{
  const thread=await getVisitor(req.get('x-chat-visitor'));
  if(!thread)return res.json({status:'ai',messages:[]});
  let warning;
  if(thread.status==='ai'&&thread.providerConversationId){
    try{await withLease(thread._id,refreshBridge);}
    catch(e){warning=e.status===409?undefined:'AI message synchronisation delayed';}
  }
  const current=await ChatThread.findById(thread._id);
  res.json({status:current.status,messages:await readMessages(thread._id,{visitor:true}),warning});
});
visitorRouter.post('/',async(req,res)=>{
  const text=validMessage(req.body);
  const id=req.body?.id;
  if(typeof id!=='string'||!/^[0-9a-f-]{36}$/i.test(id))fail(400,'Invalid message request ID');
  const thread=await getVisitor(req.get('x-chat-visitor'),true);
  await visitorSend(thread,text,id);
  res.json({status:(await ChatThread.findById(thread._id)).status,messages:await readMessages(thread._id,{visitor:true})});
});

const router=Router();
router.use(requireAuth);
router.use(async(req,res,next)=>{
  res.set('Cache-Control','no-store');
  await connectDB();
  if(enabled()){
    // Reuse the controlled workspace's Client Care permission; no access for external agents/buyers.
    if(!hasAnyRole(req.user,['admin','cx']))fail(403,'Client Care access required');
    const p=await allowed(req,'ticket','edit',['admin','cx']);
    req.chatRole=await permittedRole(req,'ticket','edit',['admin','cx']);
    if(p.scope!=='all')fail(403,'Full Client Care scope required');
  }else if(!['admin','manager','rep'].includes(req.user.role))fail(403,'Staff access required');
  next();
});
const safeThread=t=>({id:t._id,source:t.source,status:t.status,assignedTo:t.assignedTo,lastMessage:t.lastMessage,lastMessageAt:t.lastMessageAt,historicalComplete:t.historicalComplete,historicalCursor:t.historicalCursor,nativeSyncedAt:t.nativeSyncedAt,historyIntegration:t.historyIntegration,edgeEligible:isEdgeThread(t)});
router.get('/',async(req,res)=>{
  const before=req.query.before;
  const filter=before&&typeof before==='string'&&!Number.isNaN(+new Date(before))?{lastMessageAt:{$lt:new Date(before)}}:{};
  const threads=await ChatThread.find(filter).sort({lastMessageAt:-1,_id:-1}).limit(100).lean();
  const source=await historySource();
  res.json({deskConfigured:deskConfigured(),deskReplyMode:deskReplyMode(),deskHandoffMode:deskHandoffMode(),deskMemberMapped:Boolean(deskMember(req.user.id)),edgeReplyMode:edgeReplyMode(),historySource:source,threads:threads.map(safeThread),bridgeConfigured:bridgeConfigured(),historyConfigured:historyConfigured(),provider:chatProvider(),nativeSync:await nativeSyncStatus(source.integration),canImport:['admin','manager'].includes(req.user.role),me:req.user.id,oikMode:enabled()});
});
// Native Desk inbox is deliberately independent of the Runtime conversation ID.
const deskCursor=req=>{
 const cursor=req.query.cursor;
 if(cursor!==undefined&&(typeof cursor!=='string'||cursor.length>2000))fail(400,'Invalid Desk cursor');
 return cursor;
};
router.get('/desk/inbox',async(req,res)=>{
 res.json(await readDeskInbox('tickets',{cursor:deskCursor(req)}));
});
router.get('/desk/inbox/:ticketId',async(req,res)=>{
 res.json(await ticketDetail(req.params.ticketId,req.user.id));
});
router.get('/desk/inbox/:ticketId/activities',async(req,res)=>{
 if(!validTicketId(req.params.ticketId))fail(400,'Invalid Desk ticket ID');
 await ticketDetail(req.params.ticketId,req.user.id);
 res.json(await readDeskInbox('activities',{ticketId:req.params.ticketId,cursor:deskCursor(req)}));
});
router.post('/desk/inbox/:ticketId/operation',async(req,res)=>{
 const {id,action,confirmed}=req.body||{};
 const result=await deskInboxMutation(req.params.ticketId,req.user.id,(req.chatRole||req.user.role),{id,action,confirmed,text:action==='reply'?validMessage(req.body):undefined});
 if(enabled()&&!result.duplicate)await audit(req,'desk_inbox_'+action,'ticket',req.params.ticketId,{after:{requestId:id,status:result.status}});
 res.json(result);
});
router.post('/desk/find-conversation',async(req,res)=>{
  if(!['admin','manager'].includes(req.user.role))fail(403,'Administrator access required');
  const {ticketId,cursor,offset=0}=req.body||{};
  if(cursor!=null&&(typeof cursor!=='string'||cursor.length>2000))fail(400,'Invalid conversation cursor');
  if(!Number.isInteger(offset)||offset<0||offset>1000)fail(400,'Invalid scan offset');
  res.json(await findDeskConversation(ticketId,cursor||undefined,offset));
});
router.post('/desk/discover',async(req,res)=>{
  if(!['admin','manager'].includes(req.user.role))fail(403,'Administrator access required');
  res.json(await inspectDesk());
});
router.post('/history/sync',async(req,res)=>{
  if(!['admin','manager'].includes(req.user.role))fail(403,'Administrator access required');
  res.json(await reconcileNative());
});
router.post('/history/probe',async(req,res)=>{
  if(!['admin','manager'].includes(req.user.role))fail(403,'Administrator access required');
  const integration=req.body?.integration;
  if(integration!==undefined&&!validIntegration(integration))fail(400,'Invalid integration name');
  res.json(await probeHistory(integration));
});
router.post('/history/discover',async(req,res)=>{
  if(!['admin','manager'].includes(req.user.role))fail(403,'Administrator access required');
  const cursor=req.body?.cursor;
  if(cursor!=null&&(typeof cursor!=='string'||cursor.length>2000))fail(400,'Invalid cursor');
  res.json(await discoverHistory(cursor||undefined));
});
router.post('/history/source',async(req,res)=>{
  if(!['admin','manager'].includes(req.user.role))fail(403,'Administrator access required');
  const result=await selectHistorySource(req.body?.integration);
  if(result.saved&&enabled())await audit(req,'chat_history_source','ticket','botpress',{after:{integration:result.source.integration}});
  res.json(result);
});
router.post('/history/import',async(req,res)=>{
  if(!['admin','manager'].includes(req.user.role))fail(403,'Administrator access required');
  const cursor=typeof req.body?.cursor==='string'?req.body.cursor:undefined;
  if(cursor&&cursor.length>2000)fail(400,'Invalid cursor');
  const source=await historySource();
  if((cursor||req.body?.integration!==undefined)&&req.body?.integration!==source.integration)fail(409,'History source changed. Restart synchronization using the current source.');
  res.json(await importHistoryPage(cursor,source.integration));
});
router.get('/:id',async(req,res)=>{
  const thread=await ChatThread.findById(req.params.id);
  if(!thread)fail(404,'Conversation not found');
  let warning;
  if(bridgeConfigured()&&thread.source==='bridge'&&thread.providerConversationId&&thread.status==='ai'){
    try{await withLease(thread._id,refreshBridge);}catch(e){warning='AI message synchronisation delayed';}
  }
  const before=typeof req.query.before==='string'&&!Number.isNaN(+new Date(req.query.before))?req.query.before:undefined;
  res.json({thread:safeThread(await ChatThread.findById(thread._id)),messages:await readMessages(thread._id,{before}),warning});
});
router.post('/:id/history',async(req,res)=>{
  if(!['admin','manager'].includes(req.user.role))fail(403,'Administrator access required');
  const t=await ChatThread.findById(req.params.id);
  if(!t||t.source!=='legacy')fail(404,'Historical conversation not found');
  if(t.botId!==process.env.BOTPRESS_BOT_ID)fail(409,'Bot configuration differs from this conversation');
  res.json(await withLease(t._id,locked=>importMessagePage(locked,req.body?.restart===true?undefined:locked.historicalCursor)));
});
router.get('/:id/desk-ticket',async(req,res)=>{
  const thread=await ChatThread.findById(req.params.id);
  if(!thread)fail(404,'Conversation not found');
  const state=await deskTicketForThread(thread);
  res.json({ticketId:state.ticketId,category:state.category,assignmentType:state.assignment?.type||null,mine:state.assignment?.type==='admin'&&state.assignment.id===deskMember(req.user.id)});
});
router.post('/:id/desk-handoff',async(req,res)=>{
  const {id,action,confirmed}=req.body||{};
  if(!['assign','close'].includes(action)||typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))fail(400,'Invalid Desk handoff request');
  const result=await performDeskHandoff(req.params.id,req.user.id,(req.chatRole||req.user.role),id,action,confirmed);
  if(enabled()&&!result.duplicate)await audit(req,'desk_handoff','ticket',req.params.id,{after:{requestId:id,action,status:result.status}});
  res.json({status:result.status,message:result.message,duplicate:result.duplicate});
});
router.post('/:id/desk-reply',async(req,res)=>{
  const text=validMessage(req.body),id=req.body?.id;
  if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))fail(400,'Invalid message request ID');
  const result=await sendDeskReply(req.params.id,req.user.id,(req.chatRole||req.user.role),id,text,req.body?.confirmed);
  if(enabled()&&!result.duplicate)await audit(req,'desk_reply','ticket',req.params.id,{after:{messageId:id,status:result.status}});
  res.json(result);
});
router.get('/:id/edge-check/:messageId',async(req,res)=>{
  res.json(await checkEdgeReply(req.params.id,req.params.messageId));
});
router.post('/:id/edge-refresh',async(req,res)=>{
  res.json(await refreshEdgeRecent(req.params.id));
});
router.get('/:id/edge-handoff',async(req,res)=>{
  const thread=await ChatThread.findById(req.params.id);
  if(!thread)fail(404,'Conversation not found');
  res.json(await edgeHandoffInfo(thread));
});
router.post('/:id/edge-claim',async(req,res)=>{
  if(typeof req.body?.release!=='boolean')fail(400,'Expected claim or release');
  await claimEdgeThread(req.params.id,req.user.id,(req.chatRole||req.user.role),req.body.release);
  if(enabled())await audit(req,'edge_crm_claim','ticket',req.params.id,{after:{released:req.body.release}});
  res.json({thread:safeThread(await ChatThread.findById(req.params.id))});
});
router.post('/:id/edge-reply',async(req,res)=>{
  const text=validMessage(req.body),id=req.body?.id;
  if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))fail(400,'Invalid message request ID');
  const result=await sendEdgeReply(req.params.id,req.user.id,(req.chatRole||req.user.role),id,text,req.body?.confirmed);
  if(enabled()&&!result.duplicate)await audit(req,'edge_reply','ticket',req.params.id,{after:{messageId:id,status:result.status}});
  res.json(result);
});
router.post('/:id/status',async(req,res)=>{
  const t=await ChatThread.findById(req.params.id);
  if(!t||t.source!=='bridge')fail(409,'Native Botpress conversations are read-only; use Botpress Desk for handoff');
  if(!bridgeConfigured())fail(503,'Chat API bridge disabled');
  const status=req.body?.status;
  if(!['ai','human','closed'].includes(status))fail(400,'Invalid status');
  await withLease(t._id,async locked=>{
    if(locked.assignedTo&&locked.assignedTo!==req.user.id&&!['admin','manager'].includes(req.user.role))fail(403,'Conversation is assigned to another agent');
    // Capture pending AI output before takeover; while human-controlled never forward visitor messages to Botpress.
    if(locked.providerConversationId&&locked.status==='ai'&&status!=='ai'){try{await refreshBridge(locked);}catch{/* Human takeover must remain possible during provider outages. */}}
    if(locked.providerConversationId&&locked.status!=='ai'&&status==='ai')await refreshBridge(locked);
    await ChatThread.updateOne({_id:locked._id},{$set:{status,assignedTo:status==='human'?req.user.id:null}});
  });
  if(enabled())await audit(req,'chat_status','ticket',t._id,{after:{status}});
  res.json({thread:safeThread(await ChatThread.findById(t._id))});
});
router.post('/:id/reply',async(req,res)=>{
  const text=validMessage(req.body), t=await ChatThread.findById(req.params.id);
  if(!t||t.source!=='bridge')fail(409,'Native Botpress conversations are read-only; use Botpress Desk for handoff');
  if(!bridgeConfigured())fail(503,'Chat API bridge disabled');
  const id=req.body?.id;
  if(typeof id!=='string'||!/^[0-9a-f-]{36}$/i.test(id))fail(400,'Invalid message request ID');
  await withLease(t._id,async locked=>{
    if(locked.status!=='human'||locked.assignedTo!==req.user.id)fail(403,'Take over this conversation before replying');
    await record(locked,'agent:'+id,'agent',{type:'text',text},new Date(),{actorId:req.user.id});
  });
  if(enabled())await audit(req,'chat_reply','ticket',t._id,{after:{messageId:id}});
  res.json({messages:await readMessages(t._id)});
});
export default router;
