// Both MFA-authenticated administrator roles may grant administrator roles.
export const privilegedRole = role => ['admin','super_admin'].includes(role);
export function canInviteRole(actor){
 return privilegedRole(actor);
}
export function canManageUser({actor,target,nextRole,self,superCount,pending,resetOnly,roleChangeOnly=false}){
 if(self)return false;
 if(actor==='super_admin')return true;
 if(actor!=='admin')return false;
 if(target==='super_admin')return superCount===1&&pending&&resetOnly;
 // Promote another System Administrator, but do not allow changes to their
 // credentials, active state, profile or demotion by a System Administrator.
 if(target==='admin')return roleChangeOnly&&nextRole==='super_admin';
 return !privilegedRole(nextRole)||roleChangeOnly;
}
export function removesLastSuper({role,active,nextRole,nextActive,activeSuperCount}){
 return role==='super_admin'&&active&&(nextRole!=='super_admin'||!nextActive)&&activeSuperCount<=1;
}
