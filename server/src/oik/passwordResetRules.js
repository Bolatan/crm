// Pure reset contract shared by the recovery service and regression tests.
export const validRecoveryToken=token=>typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token);
export const resetFilter=(hash,now=new Date())=>({resetHash:hash,resetExpiresAt:{$gt:now},active:true,mustSetPassword:{$ne:true}});
export const resetClaimFilter=(user,hash,now=new Date())=>({...resetFilter(hash,now),_id:user._id,passwordHash:user.passwordHash,role:user.role});
export function resetPasswordUpdate(user,passwordHash){
 return {$set:{passwordHash,passwordHistory:[user.passwordHash,...(user.passwordHistory||[])].slice(0,5),passwordResetRequired:false,loginFailures:0,loginLockedUntil:null},$unset:{resetHash:1,resetExpiresAt:1,inviteHash:1,inviteExpiresAt:1},$inc:{sessionVersion:1}};
}
