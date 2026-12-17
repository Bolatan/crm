// The initial MFA-authenticated system administrator may bootstrap one Super Admin.
export const privilegedRole = role => ['admin','super_admin'].includes(role);
export function canInviteRole(actor,requested,superCount){
 if(actor==='super_admin')return true;
 if(actor!=='admin')return false;
 return requested==='super_admin'?superCount===0:requested!=='admin';
}
export function canManageUser({actor,target,nextRole,self,superCount,pending,resetOnly}){
 if(self)return false;
 if(actor==='super_admin')return true;
 if(actor!=='admin')return false;
 if(target==='super_admin')return superCount===1&&pending&&resetOnly;
 return target!=='admin'&&!privilegedRole(nextRole);
}
export function removesLastSuper({role,active,nextRole,nextActive,activeSuperCount}){
 return role==='super_admin'&&active&&(nextRole!=='super_admin'||!nextActive)&&activeSuperCount<=1;
}
