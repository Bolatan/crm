import test from 'node:test';
import assert from 'node:assert/strict';
import {validRecoveryToken,resetFilter,resetClaimFilter,resetPasswordUpdate} from '../src/oik/passwordResetRules.js';
test('reset claim requires current unexpired token, active established account, unchanged password and role',()=>{
 const date=new Date('2026-12-17T10:00:00Z');
 const user={_id:'user1',role:'super_admin',passwordHash:'old'};
 assert.deepEqual(resetFilter('digest',date),{resetHash:'digest',resetExpiresAt:{$gt:date},active:true,mustSetPassword:{$ne:true}});
 assert.deepEqual(resetClaimFilter(user,'digest',date),{...resetFilter('digest',date),_id:'user1',role:'super_admin',passwordHash:'old'});
 assert.equal(validRecoveryToken('a'.repeat(43)),true);assert.equal(validRecoveryToken('a'.repeat(42)),false);assert.equal(validRecoveryToken('!'.repeat(43)),false);
});
test('reset consumes credential, revokes sessions and preserves existing MFA and role',()=>{
 const update=resetPasswordUpdate({passwordHash:'old',passwordHistory:['a','b','c','d','e']},'new');
 assert.equal(update.$set.passwordHash,'new');assert.deepEqual(update.$set.passwordHistory,['old','a','b','c','d']);
 assert.equal(update.$set.passwordResetRequired,false);assert.equal(update.$inc.sessionVersion,1);
 assert.equal(update.$unset.resetHash,1);assert.equal(update.$unset.resetExpiresAt,1);
 for(const field of ['mfaSecret','mfaPending','mfaLastStep','role','active']){assert.equal(update.$set[field],undefined);assert.equal(update.$unset[field],undefined);}
});
