import {runScheduledSocialPosts} from './socialPublishing.js';
import {cleanupDraftMedia} from './socialMediaStorage.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import User from '../models/User.js';
import {runInTransaction} from '../services/tx.js';
import {audit,OikConfig,notice} from './models.js';
import {unpaidSchedule} from './artifacts.js';
import {queueClient,queueMail} from './queue.js';
import {queueTransaction} from './transactionNotices.js';
import {drainMail} from './mailer.js';
import {drainMarketing} from './emailMarketingWorker.js';
import {runLeadAutomation} from './leadAutomation.js';
import {queueManagementDigests} from './followupOversight.js';
import {DAY,arrearsBand} from './policy.js';
import {touchEstate} from './workflow.js';
const system={user:{role:'system'},ip:null};
export async function runBlueprintJobs(now=new Date()){
 await OikConfig.deleteMany({key:/^capture:/,updatedAt:{$lt:new Date(+now-DAY)}});
 let expired=0,reminders=0,escalated=0;
 const reserved=await EnterpriseRecord.find({kind:'subscription',status:'reserved','details.expiresAt':{$lte:now},deletedAt:null}).select('_id').lean();
 for(const candidate of reserved){
  await runInTransaction(async session=>{
   const sub=await EnterpriseRecord.findOne({_id:candidate._id,status:'reserved'}).session(session);if(!sub||new Date(sub.details.expiresAt)>now)return;
   // A payment claim made before expiry is retained for review; only unpaid/no-claim reservations auto-release.
   const unit=await EnterpriseRecord.findOne({_id:sub.details.unitId,kind:'property_unit',status:'reserved','details.reservation.subscriptionId':sub.id}).session(session);
   if(!unit)return;await touchEstate(unit.details.estateId,session);
   unit.status='available';unit.details.availability='available';unit.details.reservation=null;unit.markModified('details');await unit.save({session});
   sub.status='expired';sub.details.expiredAt=now;sub.markModified('details');await sub.save({session});await audit(system,'reservation_expired','subscription',sub.id,{after:{status:'expired'}},session);await notice(session,'expired:'+sub.id,{userId:sub.details.ownerId,title:'Reservation expired',message:'The unpaid reservation has been released.',module:'subscription',recordId:sub.id});await queueTransaction('subscription',sub,'expired',session);expired++;
  });
 }
 const tenancies=await EnterpriseRecord.find({kind:'tenancy',status:{$in:['active','renewal_due','arrears']},deletedAt:null});
 for(const lease of tenancies){
  await runInTransaction(async session=>{
   const doc=await EnterpriseRecord.findOne({_id:lease._id,status:{$in:['active','renewal_due','arrears']}}).session(session);if(!doc)return;
   const x=doc.details;let changed=false;
   const due=(x.renewalDates||[]).filter(r=>new Date(r.dueAt)<=now&&!r.notifiedAt);
   for(const r of due){r.notifiedAt=now;await audit(system,'renewal_due','tenancy',doc.id,{after:{days:r.days,clientId:x.clientId}},session);await notice(session,'renewal:'+doc.id+':'+x.leaseEnd+':'+r.days,{roles:['facility'],clientId:x.clientId,title:'Lease renewal reminder',message:'Lease renewal is due in '+r.days+' days.',module:'tenancy',recordId:doc.id});await queueClient('renewal:'+doc.id+':'+x.leaseEnd+':'+r.days,x.clientId,'reminder','tenancy',doc.id,'Lease renewal reminder','Please sign in to the portal to review your upcoming lease renewal.',session,{type:'lease_renewal',leaseEnd:String(x.leaseEnd)});reminders++;changed=true;}
   if(due.length&&doc.status==='active')doc.status='renewal_due';
   const outstanding=unpaidSchedule(x.rentSchedule,Math.max(0,doc.paidMinor-(x.depositMinor||0)),now);
   if(x.rentDueAt!==(outstanding?.dueAt||null)){x.rentDueAt=outstanding?.dueAt||null;changed=true;}
   const band=outstanding?.days>=7?arrearsBand(outstanding.dueAt,now):0;
   if(band===0&&doc.status==='arrears'){doc.status=(x.renewalDates||[]).some(r=>r.notifiedAt)?'renewal_due':'active';changed=true;}
   if(band>0&&doc.status!=='arrears'){doc.status='arrears';changed=true;}
   if(band!==(x.arrearsBand||0)){x.arrearsBand=band;changed=true;if(band>0){await audit(system,'rent_arrears','tenancy',doc.id,{after:{days:band}},session);escalated++;}}
   if(outstanding&&outstanding.band!==undefined){
    const key='rent:'+doc.id+':'+outstanding.index+':'+outstanding.dueAt+':'+outstanding.band;
    await notice(session,key,{roles:['facility','finance'],clientId:x.clientId,title:'Rent payment reminder',message:'An outstanding rent payment requires attention.',module:'tenancy',recordId:doc.id});
    await queueClient(key,x.clientId,'reminder','tenancy',doc.id,'Rent payment reminder','Please review your outstanding rent payment in the client portal.',session,{type:'payment',dueAt:outstanding.dueAt,index:outstanding.index,band:outstanding.band});
   }
   if(changed){doc.markModified('details');await doc.save({session});}
  });
 }
 const plans=await EnterpriseRecord.find({kind:'payment_plan',status:'active',deletedAt:null}).select('_id').lean();
 for(const plan of plans)await runInTransaction(async session=>{
  const doc=await EnterpriseRecord.findOne({_id:plan._id,status:'active',deletedAt:null}).session(session);if(!doc)return;
  const x=doc.details,sub=await EnterpriseRecord.findOne({_id:x.subscriptionId,kind:'subscription',deletedAt:null,status:{$in:['reserved','claimed','subscribed','allocated','sold_documented']}}).session(session);if(!sub)return;
  const outstanding=unpaidSchedule(x.schedule,sub.paidMinor,now);if(!outstanding||outstanding.band===undefined)return;
  const key='payment:'+doc.id+':'+outstanding.index+':'+outstanding.dueAt+':'+outstanding.band;
  await notice(session,key,{roles:['finance'],clientId:x.clientId,title:'Payment reminder',message:'An outstanding purchase installment requires attention.',module:'payment_plan',recordId:doc.id});
  await queueClient(key,x.clientId,'reminder','payment_plan',doc.id,'Payment reminder','Please sign in to review your outstanding installment and payment schedule.',session,{type:'payment',dueAt:outstanding.dueAt,index:outstanding.index,band:outstanding.band});
 });
 const overdueFirstResponse=await EnterpriseRecord.find({kind:'ticket',status:'open',deletedAt:null,'details.firstResponseAt':{$exists:false},$or:[{'details.slaDueAt':{$lte:now}},{'details.slaDueAt':{$lte:now.toISOString()}}]}).select('_id').lean();
 for(const candidate of overdueFirstResponse)await runInTransaction(async session=>{
  const ticket=await EnterpriseRecord.findOne({_id:candidate._id,kind:'ticket',status:'open','details.firstResponseAt':{$exists:false}}).session(session);
  if(!ticket)return;
  await notice(session,'first-response-overdue:'+ticket.id,{roles:['cx','sales_head'],title:'Complaint first response overdue',message:'Review the complaint and record the first response.',module:'ticket',recordId:ticket.id});
 });
 const tickets=await EnterpriseRecord.find({kind:'ticket',status:{$nin:['resolved']},'details.priority':{$in:['high','critical']},createdAt:{$lte:new Date(+now-2*DAY)},deletedAt:null,'details.escalatedAt':{$exists:false}}).select('_id').lean();
 for(const t of tickets){
  await runInTransaction(async session=>{
   const doc=await EnterpriseRecord.findOneAndUpdate({_id:t._id,status:{$ne:'resolved'},'details.escalatedAt':{$exists:false}},{$set:{'details.escalatedAt':now}},{new:true,session});
   if(!doc)return;await audit(system,'complaint_escalated','ticket',doc.id,{after:{priority:doc.details.priority}},session);await notice(session,'complaint:'+doc.id,{roles:['sales_head','cx'],title:'High-priority complaint escalated',message:'A high-priority unresolved complaint has passed 48 hours.',module:'ticket',recordId:doc.id});const staff=await User.find({active:true,role:{$in:['sales_head','manager','cx']}}).select('_id').session(session);for(const u of staff)await queueMail({key:'complaint:'+doc.id+':'+u.id,recipientType:'user',recipientId:u.id,kind:'reminder',module:'ticket',recordId:doc.id,subject:'Complaint escalation',text:'An unresolved high-priority complaint has exceeded its escalation threshold. Sign in to review it.',reminder:{type:'complaint'}},session);escalated++;
  });
 }
 const privacy=await EnterpriseRecord.find({kind:'privacy_request',status:'open',deletedAt:null,$or:[{'details.dueAt':{$lte:now}},{'details.dueAt':{$lte:now.toISOString()}}]}).select('_id').lean();
 for(const candidate of privacy)await runInTransaction(async session=>{
  const doc=await EnterpriseRecord.findOne({_id:candidate._id,status:'open',deletedAt:null}).session(session);
  if(!doc||!doc.details.dueAt||new Date(doc.details.dueAt)>now)return;
  await notice(session,'privacy-overdue:'+doc.id+':'+new Date(doc.details.dueAt).toISOString(),{roles:['compliance','cx','admin'],title:'Privacy/compliance request overdue',message:'Review the assigned request and response deadline immediately.',module:'privacy_request',recordId:doc.id});
 });
 const socialPublishing=await runScheduledSocialPosts(now);
 const mediaDraftsRemoved=await cleanupDraftMedia(now);
 let leadAutomation;try{leadAutomation=await runLeadAutomation(now);}catch{leadAutomation={error:'LEAD_AUTOMATION_ERROR'};}
 const leadFollowupMail=await drainMail(now,25,null,'lead_followup');
 let followupManagement;try{followupManagement=await queueManagementDigests(now);}catch{followupManagement={error:'FOLLOWUP_MANAGEMENT_QUEUE_ERROR'};}
 let managementMail;try{managementMail=await drainMail(now,10,null,'lead_management_digest',10000);}catch{managementMail={error:'FOLLOWUP_MANAGEMENT_DELIVERY_ERROR'};}
 const mail=await drainMail(now);
 let emailMarketing;try{emailMarketing=await drainMarketing();}catch{emailMarketing={error:'MARKETING_WORKER_ERROR'};}
 return {expired,reminders,escalated,privacyOverdue:privacy.length,firstResponseOverdue:overdueFirstResponse.length,mail,leadAutomation,leadFollowupMail,followupManagement,managementMail,emailMarketing,socialPublishing,mediaDraftsRemoved};
}
