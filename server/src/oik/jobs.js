import EnterpriseRecord from '../models/EnterpriseRecord.js';
import User from '../models/User.js';
import {runInTransaction} from '../services/tx.js';
import {audit,OikConfig,notice} from './models.js';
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
   sub.status='expired';sub.details.expiredAt=now;sub.markModified('details');await sub.save({session});await audit(system,'reservation_expired','subscription',sub.id,{after:{status:'expired'}},session);await notice(session,'expired:'+sub.id,{userId:sub.details.ownerId,title:'Reservation expired',message:'The unpaid reservation has been released.',module:'subscription',recordId:sub.id});expired++;
  });
 }
 const tenancies=await EnterpriseRecord.find({kind:'tenancy',status:{$in:['active','renewal_due','arrears']},deletedAt:null});
 for(const lease of tenancies){
  await runInTransaction(async session=>{
   const doc=await EnterpriseRecord.findOne({_id:lease._id,status:{$in:['active','renewal_due','arrears']}}).session(session);if(!doc)return;
   const x=doc.details;let changed=false;
   const due=(x.renewalDates||[]).filter(r=>new Date(r.dueAt)<=now&&!r.notifiedAt);
   for(const r of due){r.notifiedAt=now;await audit(system,'renewal_due','tenancy',doc.id,{after:{days:r.days,clientId:x.clientId}},session);await notice(session,'renewal:'+doc.id+':'+x.leaseEnd+':'+r.days,{roles:['facility'],clientId:x.clientId,title:'Lease renewal reminder',message:'Lease renewal is due in '+r.days+' days.',module:'tenancy',recordId:doc.id});reminders++;changed=true;}
   if(due.length&&doc.status==='active')doc.status='renewal_due';
   const band=x.rentDueAt&&doc.paidMinor<doc.amountMinor+(x.depositMinor||0)?arrearsBand(x.rentDueAt,now):0;
   if(band>(x.arrearsBand||0)){x.arrearsBand=band;doc.status='arrears';await audit(system,'rent_arrears','tenancy',doc.id,{after:{days:band}},session);await notice(session,'arrears:'+doc.id+':'+x.leaseEnd+':'+band,{roles:['facility','finance'],clientId:x.clientId,title:'Rent arrears',message:'Rent arrears have reached the '+band+'-day escalation threshold.',module:'tenancy',recordId:doc.id});changed=true;escalated++;}
   if(changed){doc.markModified('details');await doc.save({session});}
  });
 }
 const tickets=await EnterpriseRecord.find({kind:'ticket',status:{$nin:['resolved']},'details.priority':{$in:['high','critical']},createdAt:{$lte:new Date(+now-2*DAY)},'details.escalatedAt':{$exists:false}}).select('_id').lean();
 for(const t of tickets){
  await runInTransaction(async session=>{
   const doc=await EnterpriseRecord.findOneAndUpdate({_id:t._id,status:{$ne:'resolved'},'details.escalatedAt':{$exists:false}},{$set:{'details.escalatedAt':now}},{new:true,session});
   if(!doc)return;await audit(system,'complaint_escalated','ticket',doc.id,{after:{priority:doc.details.priority}},session);await notice(session,'complaint:'+doc.id,{roles:['sales_head','cx'],title:'High-priority complaint escalated',message:'A high-priority unresolved complaint has passed 48 hours.',module:'ticket',recordId:doc.id});escalated++;
  });
 }
 return {expired,reminders,escalated};
}
