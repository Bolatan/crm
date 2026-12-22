import {DomainError} from '../services/domainError.js';
import {canManageUser,removesLastSuper} from './superAdminPolicy.js';
export const BULK_LIMIT=10;
const validId=id=>typeof id==='string'&&/^[a-f0-9]{24}$/i.test(id);
export function bulkLeadInput(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['ids','action','userId'].includes(k)))throw new DomainError(422,'Invalid bulk request');
 const {ids,action,userId}=body;
 if(!['assign','contact','qualify','delete'].includes(action)||!Array.isArray(ids)||ids.length<1||ids.length>BULK_LIMIT||!ids.every(validId))throw new DomainError(422,'Select 1–10 valid leads and a supported action');
 if(action==='assign'?!validId(userId):userId!==undefined)throw new DomainError(422,'Select a valid staff member for assignment');
 return {ids:[...new Set(ids.map(id=>id.toLowerCase()))],action,userId};
}
export function deleteUserError({actor,target,self,active,activeSuperCount,activeAdminCount}){
 if(self)return {status:422,message:'You cannot delete your own account'};
 if(!canManageUser({actor,target,nextRole:target,self,resetOnly:false}))return {status:403,message:'Only a Super Administrator can delete privileged accounts'};
 if(removesLastSuper({role:target,active,nextRole:target,nextActive:false,activeSuperCount}))return {status:409,message:'The last active Super Administrator cannot be deleted'};
 if(active&&['admin','super_admin'].includes(target)&&activeAdminCount<=1)return {status:409,message:'The last active administrator cannot be deleted'};
 return null;
}
