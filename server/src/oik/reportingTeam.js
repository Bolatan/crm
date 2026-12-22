import mongoose from 'mongoose';
import User from '../models/User.js';
import Lead from '../models/Lead.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import {operationalRoles} from './policy.js';
import {permissions,scoped,role,fail,grants} from './access.js';
import {reportingPerformanceQuery,reportMembers,summarizeAgentPerformance} from './reportingTeamRules.js';

export async function reportingPerformance(req,days){
 const candidates=operationalRoles(req.user).filter(r=>['admin','board','sales_head','telesales_supervisor'].includes(r));
 const authorized=(await grants(req,'reports','read',candidates)).filter(g=>['team','all'].includes(g.scope));
 const reader=authorized.find(g=>g.scope==='all'&&['admin','board'].includes(g.role))||authorized.find(g=>g.role!=='board');
 const memberQuery=reader&&reportingPerformanceQuery(reader.role,req.user.id,req.user.team);
 if(!memberQuery)fail(403,'Administrator, executive, sales manager or supervisor access required');
 if(![7,30,90,0].includes(days))fail(422,'Choose 7, 30, 90 days or all time');
 const p=await permissions(req);
 if(!['team','all'].includes(p.reports.scope)||(reader?.role==='board'&&p.reports.scope!=='all'))fail(403,'Team reporting permission required');
 const members=reportMembers(await User.find(memberQuery).select('name role assignedRoles active').sort({name:1}).lean(),req.user.id);
 const ids=members.map(m=>m._id),strings=ids.map(String);
 const from=days?new Date(Date.now()-days*86400000):null;
 const leadAllowed=['team','all'].includes(p.lead.scope),opportunityAllowed=['team','all'].includes(p.opportunity.scope),inspectionAllowed=['team','all'].includes(p.inspection.scope);
 let leads=[],opportunities=[],inspections=[];
 if(ids.length&&leadAllowed){
  const scope=await scoped(req,'lead');
  // Mongoose does not cast aggregate filters. Convert the IDs in this known scope.
  if(scope.owner?.$in)scope.owner.$in=scope.owner.$in.map(x=>new mongoose.Types.ObjectId(String(x)));
  leads=await Lead.aggregate([{$match:{$and:[scope,{$or:[{owner:{$in:ids}},{referralAgent:{$in:ids}}]},...(from?[{created_at:{$gte:from}}]:[])]}},{$group:{_id:{owner:'$owner',referral:'$referralAgent',status:'$status'},count:{$sum:1}}}]);
 }
 async function records(module,allowed){
  if(!ids.length||!allowed)return [];
  const scope=await scoped(req,module);
  if(scope.$or)for(const term of scope.$or)if(term.createdBy?.$in)term.createdBy.$in=term.createdBy.$in.map(x=>new mongoose.Types.ObjectId(String(x)));
  return EnterpriseRecord.aggregate([{$match:{$and:[scope,{$or:[{'details.ownerId':{$in:strings}},{'details.ownerId':{$exists:false},createdBy:{$in:ids}}]},...(from?[{createdAt:{$gte:from}}]:[])]}},{$group:{_id:{owner:{$cond:[{$eq:[{$type:'$details.ownerId'},'missing']},{$toString:'$createdBy'},'$details.ownerId']},status:'$status'},count:{$sum:1},amount:{$sum:'$amountMinor'}}}]);
 }
 [opportunities,inspections]=await Promise.all([records('opportunity',opportunityAllowed),records('inspection',inspectionAllowed)]);
 return {days,metrics:{leads:leadAllowed,opportunities:opportunityAllowed,inspections:inspectionAllowed},agents:summarizeAgentPerformance(members,leads,opportunities,inspections)};
}
