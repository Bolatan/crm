import test from 'node:test';
import assert from 'node:assert/strict';
import {adminResetRequest,adminResetPlan,resetFilter,resetPasswordUpdate} from '../src/oik/passwordResetRules.js';
import {canManageUser} from '../src/oik/superAdminPolicy.js';
import {RESET_TTL_MS} from '../src/oik/onboarding.js';
const now=new Date('2026-01-01T00:00:00Z');
const staff={role:'telesales',active:true,mustSetPassword:false};
test('reset accepts only a standalone request with an explicit valid delivery choice',()=>{
 assert.equal(adminResetRequest({active:true}),null);
 assert.equal(adminResetRequest({resetPassword:true}),'email');
 assert.equal(adminResetRequest({resetPassword:true,resetDelivery:'manual'}),'manual');
 for(const invalid of [{resetDelivery:'manual'},{resetPassword:false},{resetPassword:true,resetDelivery:'bogus'},{resetPassword:true,role:'admin'},{resetPassword:true,resetDelivery:'manual',active:true}])assert.throws(()=>adminResetRequest(invalid));
});
test('administrators can reset regular existing accounts without SMTP but not privileged, inactive or pending accounts manually',()=>{
 for(const actor of ['admin','super_admin']){
  assert.equal(canManageUser({actor,target:staff.role,nextRole:staff.role,self:false,superCount:1,pending:false,resetOnly:true}),true);
 }
 for(const actor of ['finance','telesales'])assert.equal(canManageUser({actor,target:staff.role,nextRole:staff.role,self:false,superCount:1,pending:false,resetOnly:true}),false);
 assert.equal(canManageUser({actor:'admin',target:'admin',nextRole:'admin',self:false,superCount:1,pending:false,resetOnly:true}),false);
 assert.equal(canManageUser({actor:'super_admin',target:'super_admin',nextRole:'super_admin',self:true,superCount:2,pending:false,resetOnly:true}),false);
 for(const role of ['admin','super_admin'])assert.equal(adminResetPlan({...staff,role},'manual',true,'digest',now).status,403);
 assert.equal(adminResetPlan({...staff,active:false},'manual',true,'digest',now).status,409);
 assert.equal(adminResetPlan({...staff,mustSetPassword:true},'manual',true,'digest',now).status,403);
 assert.equal(adminResetPlan(staff,'email',false,'digest',now).status,503);
});
test('manual resets use the existing one-time expiry and leave passwords and MFA untouched until redemption',()=>{
 const plan=adminResetPlan(staff,'manual',false,'digest',now);
 assert.equal(plan.kind,'reset');
 assert.equal(+plan.expiresAt,+now+RESET_TTL_MS);
 assert.deepEqual(plan.changes,{passwordResetRequired:true,resetHash:'digest',resetExpiresAt:plan.expiresAt,inviteHash:undefined,inviteExpiresAt:undefined});
 assert.deepEqual(resetFilter('digest',now),{resetHash:'digest',resetExpiresAt:{$gt:now},active:true,mustSetPassword:{$ne:true}});
 const update=resetPasswordUpdate({passwordHash:'old',passwordHistory:['older']},'new');
 assert.deepEqual(update.$set.passwordHistory,['old','older']);
 assert.equal(update.$set.passwordResetRequired,false);
 assert.equal(update.$unset.resetHash,1);
 assert.equal(update.$inc.sessionVersion,1);
 assert.equal(Object.hasOwn(update.$set,'mfaSecret'),false);
});
test('email reset and pending invitation retain their original expiry and restrictions',()=>{
 assert.equal(adminResetPlan({...staff,role:'admin'},'email',true,'digest',now).kind,'reset');
 const pending=adminResetPlan({...staff,mustSetPassword:true},'email',false,'digest',now);
 assert.equal(pending.kind,'invite');
 assert.equal(+pending.expiresAt,+now+24*60*60*1000);
 assert.equal(pending.changes.inviteHash,'digest');
});
