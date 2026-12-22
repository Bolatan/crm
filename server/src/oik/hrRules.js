import {accountRoleFor,ROLES,MODULES} from './policy.js';
// HR delegates operating roles only; elevated oversight, HR and non-employee accounts remain administrator-managed.
export const HR_PROTECTED_ROLES=['admin','super_admin','board','hr','agent','buyer'];
export const hrManagedRole=role=>Object.hasOwn(ROLES,accountRoleFor(role))&&!HR_PROTECTED_ROLES.includes(accountRoleFor(role));
export const hrStaffRole=role=>Object.hasOwn(ROLES,accountRoleFor(role))&&!['agent','buyer'].includes(accountRoleFor(role));
export const hrManagedRoles=Object.keys(ROLES).filter(hrManagedRole);
export const hrActivityModules=Object.keys(MODULES).filter(m=>!['users','teams','activity','dashboard','reports','audit','permissions','migration','privacy_request','governance','export_request'].includes(m));
export function hrAccountChangeError({target,nextRole,self,clientIdSpecified,resetDelivery,pending}){
 if(self)return 'You cannot change your own account';
 if(!hrManagedRole(target)||!hrManagedRole(nextRole)||clientIdSpecified)return 'This account or role requires an administrator';
 if(resetDelivery&&(resetDelivery!=='email'||!pending))return 'HR may only resend pending invitations by registered email; password resets require an administrator or self-service recovery';
 return null;
}
export const hrTeamRenameAllowed=roles=>roles.every(hrManagedRole);
export function hrActivityEvent(event,names){
 return {_id:event._id,createdAt:event.createdAt,role:event.role,action:event.action,module:event.module,actorName:names.get(String(event.actor))||'Former or unavailable staff'};
}
export function hrPerformanceRows(staff,actions,leads,opportunities,inspections){
 const rows=new Map(staff.map(s=>[String(s._id),{id:String(s._id),name:s.name,role:accountRoleFor(s.role),team:s.team||'',active:s.active,actions:0,lastActivity:null,leads:0,qualified:0,converted:0,opportunities:0,won:0,inspections:0,attended:0}]));
 for(const a of actions){const r=rows.get(String(a._id));if(r){r.actions=a.count;r.lastActivity=a.lastActivity;}}
 for(const [groups,count,key,special,predicate] of [[leads,'leads','owner','qualified',s=>['qualified','nurturing','converted','won'].includes(s)],[opportunities,'opportunities','owner','won',s=>s==='won'],[inspections,'inspections','owner','attended',s=>s==='attended']]){
  for(const g of groups){const r=rows.get(String(g._id[key]));if(!r)continue;r[count]+=g.count;if(predicate(g._id.status))r[special]+=g.count;if(count==='leads'&&['converted','won'].includes(g._id.status))r.converted+=g.count;}
 }
 return [...rows.values()];
}
