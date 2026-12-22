import test from 'node:test';
import assert from 'node:assert/strict';
import {ROLES,MODULES,ceiling,effective} from '../src/oik/policy.js';
import {hrManagedRole,hrStaffRole,hrAccountChangeError,hrTeamRenameAllowed,hrActivityEvent,hrActivityModules,hrPerformanceRows} from '../src/oik/hrRules.js';
test('HR grants only staff, teams and aggregate oversight',()=>{
 assert.equal(ROLES.hr,'Human Resources Officer');
 for(const m of ['users','teams'])assert.deepEqual(ceiling('hr',m),{scope:'all',create:true,edit:true,delete:false,export:false,approve:false});
 for(const m of ['dashboard','activity','reports'])assert.equal(ceiling('hr',m).scope,'all');
 for(const m of Object.keys(MODULES).filter(m=>!['users','teams','dashboard','activity','reports'].includes(m)))assert.equal(ceiling('hr',m).scope,'none');
 assert.equal(effective('hr','purchase_receipt',{scope:'all',create:true,edit:true,approve:true}).scope,'none');
});
test('HR account controls protect administrative, executive, HR, and external accounts',()=>{
 for(const role of ['admin','super_admin','board','hr','agent','buyer','unknown'])assert.equal(hrManagedRole(role),false);
 for(const role of ['sales_head','telesales','rep','manager','finance','legal','cx','social_media_manager','compliance'])assert.equal(hrManagedRole(role),true);
 assert.equal(hrStaffRole('admin'),true); assert.equal(hrStaffRole('buyer'),false);
 const base={target:'telesales',nextRole:'cx',self:false,clientIdSpecified:false,pending:false};
 assert.equal(hrAccountChangeError(base),null);
 for(const patch of [{target:'admin'},{nextRole:'super_admin'},{self:true},{clientIdSpecified:true},{resetDelivery:'manual'},{resetDelivery:'email'}])assert.ok(hrAccountChangeError({...base,...patch}));
 assert.equal(hrAccountChangeError({...base,resetDelivery:'email',pending:true}),null);
 assert.equal(hrTeamRenameAllowed(['telesales','cx']),true);
 assert.equal(hrTeamRenameAllowed(['telesales','admin']),false);
});
test('HR oversight never returns customer IDs, audit payloads or money',()=>{
 assert.equal(hrActivityModules.includes('users'),false);
 const e=hrActivityEvent({_id:'a',actor:'u',module:'lead',action:'contact',recordId:'private',before:{email:'private'},after:{value:200}},new Map([['u','Staff']]));
 assert.equal(e.actorName,'Staff');assert.equal('recordId' in e,false);assert.equal('before' in e,false);assert.equal('after' in e,false);
 const [row]=hrPerformanceRows([{_id:'u',name:'Staff',role:'telesales',active:true,email:'secret'}],[{_id:'u',count:3,lastActivity:'today'}],[{_id:{owner:'u',status:'converted'},count:2}],[{_id:{owner:'u',status:'won'},count:1,amount:1000}],[{_id:{owner:'u',status:'attended'},count:1}]);
 assert.equal(row.actions,3);assert.equal(row.converted,2);assert.equal(row.qualified,2);assert.equal(row.won,1);assert.equal(row.attended,1);assert.equal('amount' in row,false);assert.equal('email' in row,false);assert.equal('wonMinor' in row,false);
});
