import test from 'node:test';
import assert from 'node:assert/strict';
import {temporaryPasswordError,temporaryPasswordUpdate,temporaryPasswordExpired,temporaryPasswordClaim,temporaryPasswordRotation,resetPasswordUpdate,adminResetPlan} from '../src/oik/passwordResetRules.js';
const now=new Date('2026-12-31T07:00:00Z'),staff={_id:'staff',role:'telesales',active:true,passwordHash:'old',passwordHistory:['older'],sessionVersion:4,mfaSecret:'unchanged',mfaLastStep:10};
test('only admin roles can set temporary passwords for an active existing non-privileged account',()=>{
 for(const actor of ['admin','super_admin'])assert.equal(temporaryPasswordError({actor,user:staff,self:false}),null);
 for(const actor of ['hr','telesales','board'])assert.equal(temporaryPasswordError({actor,user:staff,self:false}).status,403);
 assert.equal(temporaryPasswordError({actor:'admin',user:staff,self:true}).status,403);
 for(const user of [{...staff,role:'admin'},{...staff,role:'super_admin'},{...staff,assignedRoles:['telesales','admin']},{...staff,mustSetPassword:true}])assert.equal(temporaryPasswordError({actor:'super_admin',user,self:false}).status,403);
 for(const user of [{...staff,active:false},{...staff,deletedAt:now}])assert.equal(temporaryPasswordError({actor:'admin',user,self:false}).status,409);
});
test('temporary reset clears links, preserves MFA and history, revokes sessions, and expires after 24 hours',()=>{
 const update=temporaryPasswordUpdate(staff,'temporary-hash',now);
 assert.equal(update.$set.passwordHash,'temporary-hash');assert.deepEqual(update.$set.passwordHistory,['old','older']);
 assert.equal(update.$set.passwordResetRequired,false);assert.equal(update.$set.mustChangePassword,true);
 assert.equal(+update.$set.temporaryPasswordExpiresAt,+now+86400000);assert.equal(update.$inc.sessionVersion,1);
 for(const key of ['resetHash','resetExpiresAt','inviteHash','inviteExpiresAt'])assert.equal(update.$unset[key],1);
 for(const key of ['role','mfaSecret','mfaPending','mfaLastStep','active']){assert.equal(update.$set[key],undefined);assert.equal(update.$unset[key],undefined)}
 assert.equal(temporaryPasswordExpired({...staff,...update.$set},now),false);
 assert.equal(temporaryPasswordExpired({...staff,...update.$set},new Date(+now+86400000)),true);
 assert.equal(temporaryPasswordExpired({...staff,mustChangePassword:true},now),true);
 assert.equal(temporaryPasswordExpired(staff,now),false);
});
test('rotation requires matching credential, account, version, unexpired temporary password and unused MFA step',()=>{
 const filter=temporaryPasswordClaim(staff,11,now);
 assert.equal(filter._id,staff._id);assert.equal(filter.passwordHash,staff.passwordHash);assert.equal(filter.role,staff.role);assert.equal(filter.active,true);assert.equal(filter.mustChangePassword,true);assert.equal(filter.deletedAt,null);
 assert.deepEqual(filter.temporaryPasswordExpiresAt,{$gt:now});assert.deepEqual(filter.$and[0].$or[0],{sessionVersion:4});assert.deepEqual(filter.$and[1].$or[0],{mfaLastStep:{$lt:11}});
 const update=temporaryPasswordRotation(staff,'private-hash',11);
 assert.equal(update.$set.mustChangePassword,false);assert.equal(update.$set.mfaLastStep,11);assert.equal(update.$unset.temporaryPasswordExpiresAt,1);assert.equal(update.$set.mfaSecret,undefined);assert.equal(update.$inc.sessionVersion,1);
 const enroll=temporaryPasswordRotation({...staff,mfaSecret:null,mfaPending:'enrollment'},'private-hash',11);assert.equal(enroll.$set.mfaSecret,'enrollment');assert.equal(enroll.$unset.mfaPending,1);
});
test('existing recovery paths supersede temporary credentials',()=>{
 const update=resetPasswordUpdate(staff,'recovered');assert.equal(update.$set.mustChangePassword,false);assert.equal(update.$unset.temporaryPasswordExpiresAt,1);
 const plan=adminResetPlan({...staff,mustChangePassword:true},'manual',false,'hash',now);assert.equal(plan.changes.mustChangePassword,false);assert.ok(Object.hasOwn(plan.changes,'temporaryPasswordExpiresAt'));assert.equal(plan.changes.temporaryPasswordExpiresAt,undefined);
});
