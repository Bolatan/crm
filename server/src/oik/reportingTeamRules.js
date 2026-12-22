import {operationalRoles} from './policy.js';
// Direct reporting relationships do not grant additional roles or module permissions.
export const SUPERVISOR_ROLES=['manager','sales_head','telesales_supervisor'];
export const REPORT_ROLES=['rep','telesales','field_sales','agent'];
const matchesRoles=(value,roles)=>typeof value==='string'?roles.includes(value):operationalRoles(value).some(r=>roles.includes(r));
export const isSupervisorRole=role=>matchesRoles(role,SUPERVISOR_ROLES);
export const isReportRole=role=>matchesRoles(role,REPORT_ROLES);
export function reportingAssignmentError(member,supervisor){
 if(!isReportRole(member))return 'Only sales representatives, telesales, field sales and external agents can be assigned';
 if(!supervisor||!supervisor.active||!isSupervisorRole(supervisor))return 'Select an active sales manager or telesales supervisor';
 // MongoDB lean documents expose _id rather than the Mongoose id virtual.
 // A not-yet-created member has no identifier and cannot be the supervisor.
 const memberId=member._id??member.id,supervisorId=supervisor._id??supervisor.id;
 if(supervisorId==null)return 'Select an active sales manager or telesales supervisor';
 if(memberId!=null&&String(memberId)===String(supervisorId))return 'A user cannot report to themselves';
 return null;
}
// Non-null and explicitly cleared assignments take precedence over the legacy team.
// Users without the field retain their original same-team association.
export function reportingTeamQuery(id,team){
 return {$or:[{supervisorId:id,$or:[{role:{$in:REPORT_ROLES}},{assignedRoles:{$in:REPORT_ROLES}}]},...(team?[{team,supervisorId:{$exists:false}}]:[])]};
}
// Administrator roles may inspect all sales agents, including those without a supervisor.
export function reportingPerformanceQuery(role,id,team){
 if(['admin','super_admin','board'].includes(role))return {$or:[{role:{$in:REPORT_ROLES}},{assignedRoles:{$in:REPORT_ROLES}}]};
 if(isSupervisorRole(role))return reportingTeamQuery(id,team);
 return null;
}
export function reportMembers(rows,selfId){
 return rows.filter(u=>String(u._id)!==String(selfId)&&isReportRole(u));
}
export const leadProgress=status=>['qualified','nurturing','converted','won'].includes(status);
export const leadConverted=status=>['converted','won'].includes(status);
export function summarizeAgentPerformance(members,leadGroups,opportunityGroups,inspectionGroups){
 const byId=new Map(members.map(m=>[String(m._id),{id:String(m._id),name:m.name,role:m.role,active:m.active,leads:0,qualified:0,converted:0,opportunities:0,won:0,wonMinor:0,inspections:0,attended:0}]));
 const external=new Set(members.filter(m=>m.role==='agent').map(m=>String(m._id)));
 for(const g of leadGroups){
  const owner=String(g._id.owner),referral=String(g._id.referral),ids=new Set();
  if(!external.has(owner))ids.add(owner);
  if(external.has(referral))ids.add(referral);
  else if(external.has(owner))ids.add(owner);
  for(const id of ids){const p=byId.get(id);if(!p)continue;p.leads+=g.count;if(leadProgress(g._id.status))p.qualified+=g.count;if(leadConverted(g._id.status))p.converted+=g.count;}
 }
 for(const g of opportunityGroups){const p=byId.get(String(g._id.owner));if(!p)continue;p.opportunities+=g.count;if(g._id.status==='won'){p.won+=g.count;p.wonMinor+=g.amount||0;}}
 for(const g of inspectionGroups){const p=byId.get(String(g._id.owner));if(!p)continue;p.inspections+=g.count;if(g._id.status==='attended')p.attended+=g.count;}
 return Array.from(byId.values());
}
