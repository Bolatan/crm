import {createHash,randomUUID} from 'node:crypto';
import {DeskInboxOperation,DeskInboxLock} from '../models/BotpressDeskInbox.js';
import {DomainError} from './domainError.js';
import {deskMember, deskReplyMode, deskHandoffMode, getDeskTicket, prepareDeskSend, invokeDeskSend, prepareDeskHandoff, invokeDeskHandoff, validTicketId, deskConfigured} from './botpressDesk.js';
import {replyPermission} from './botpressEdgeReply.js';
const fail=(status,message)=>{throw new DomainError(status,message);};
export async function ticketDetail(ticketId,actor){
 if(!validTicketId(ticketId))fail(400,'Enter an exact Desk ticket ID');
 const state=await getDeskTicket(ticketId);
 const member=deskMember(actor);
 return {ticketId,category:state.category,assignmentType:state.assignment?.type??null,mine:Boolean(member&&state.assignment?.type==='admin'&&state.assignment.id===member),ambiguousAssignment:state.ambiguousAssignment,memberMapped:Boolean(member),replyMode:deskReplyMode(),handoffMode:deskHandoffMode()};
}
export function requireDeskReplyAssignment(state,member){
 if(!member||state.ambiguousAssignment||!state.category||state.category==='closed'||state.assignment?.type!=='admin'||state.assignment.id!==member)fail(409,'Desk must verify this ticket is assigned to your mapped member and not closed before replying');
}
export async function deskInboxMutation(ticketId,actor,role,{id,action,text,confirmed}){
 if(!deskConfigured()||!validTicketId(ticketId))fail(400,'Desk is not configured or ticket ID is invalid');
 if(!['reply','assign','close'].includes(action)||typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))fail(400,'Invalid Desk operation');
 if(action==='reply'&&(typeof text!=='string'||!text.trim()||text.length>4000))fail(400,'Enter a message up to 4000 characters');
 replyPermission(action==='reply'?deskReplyMode():deskHandoffMode(),role,confirmed);
 const member=deskMember(actor);
 if(!member)fail(403,'No Desk member mapped to your CRM account');
 const deskId=process.env.BOTPRESS_DESK_ID,key=deskId+':'+ticketId,opId=key+':'+id,digest=createHash('sha256').update(action==='reply'?text:action).digest('hex');
 const existing=await DeskInboxOperation.findById(opId).lean();
 if(existing){
  if(existing.actorId!==actor||existing.action!==action||existing.digest!==digest)fail(409,'Desk request ID already used');
  return {status:existing.status,message:existing.message||'Previous request pending; inspect Desk before retrying',duplicate:true};
 }
 const owner=randomUUID(),now=new Date();
 await DeskInboxLock.updateOne({_id:key},{$setOnInsert:{_id:key}},{upsert:true});
 const lock=await DeskInboxLock.findOneAndUpdate({_id:key,$or:[{until:null},{until:{$lt:now}}]},{$set:{owner,until:new Date(+now+120000)}},{new:true});
 if(!lock)fail(409,'Desk ticket busy; inspect the ticket before retrying');
 let prepared,entry,completed=false;
 try{
  // Re-check state against Desk, not the browser or local CRM ownership.
  const state=await getDeskTicket(ticketId);
  if(action==='reply'){
   requireDeskReplyAssignment(state,member);
   prepared=await prepareDeskSend(ticketId,text);
  }else{
   prepared=await prepareDeskHandoff(ticketId,action,member);
   if(prepared.already)return {status:'verified',message:'Requested Desk state already verified; no mutation sent'};
  }
  // Persist the request before invoking any mutation. Mongo _id is unique.
  try{entry=await DeskInboxOperation.create({_id:opId,deskId,ticketId,actorId:actor,action,digest,status:'pending'});}
  catch(e){if(e?.code===11000)fail(409,'Desk request already recorded; inspect Desk before retrying');throw e;}
  const result=action==='reply'?await invokeDeskSend(prepared):await invokeDeskHandoff(prepared);
  completed=true;
  await DeskInboxOperation.updateOne({_id:opId},{$set:{status:result.status,message:result.message}});
  return {status:result.status,message:result.message};
 }catch(e){
  if(entry)await DeskInboxOperation.updateOne({_id:opId},{$set:{status:'unknown',message:'Desk outcome uncertain; inspect the ticket before another action'}});
  throw e;
 }finally{
  if(prepared?.client&&!completed)await prepared.client.close();
  await DeskInboxLock.updateOne({_id:key,owner},{$unset:{owner:1,until:1}});
 }
}
