import test from 'node:test';
import assert from 'node:assert/strict';
import {ROLES,MODULES,ceiling,effective,roleFor,accountRoleFor,isSuperAdmin,departmentAllowed} from '../src/oik/policy.js';
import {canInviteRole,canManageUser,removesLastSuper} from '../src/oik/superAdminPolicy.js';
test('super admin has all-scope module permissions within supported workflow actions, retaining a distinct account identity',()=>{
 assert.equal(ROLES.super_admin,'Super Administrator');
 assert.equal(roleFor('super_admin'),'admin');assert.equal(accountRoleFor('super_admin'),'super_admin');
 assert.equal(isSuperAdmin({user:{role:'admin',accountRole:'super_admin'}}),true);
 assert.equal(isSuperAdmin({user:{role:'admin',accountRole:'admin'}}),false);
 for(const m of Object.keys(MODULES)){
  const expected=m==='activity'?{scope:'all',create:false,edit:false,delete:false,export:false,approve:false}:m==='website_listing'?{scope:'all',create:false,edit:true,delete:false,export:false,approve:false}:m==='teams'?{scope:'all',create:true,edit:true,delete:false,export:false,approve:false}:m==='email_marketing'?{scope:'all',create:true,edit:true,delete:false,export:false,approve:true}:{scope:'all',create:true,edit:true,delete:true,export:true,approve:true};
  assert.deepEqual(ceiling('super_admin',m),expected);
  assert.deepEqual(effective('super_admin',m,{scope:'none'}),ceiling('super_admin',m));
 }
});
test('both administrator roles may invite additional administrators; other roles cannot',()=>{
 assert.equal(canInviteRole('admin','super_admin',0),true);
 assert.equal(canInviteRole('admin','super_admin',1),true);
 assert.equal(canInviteRole('admin','super_admin',5),true);
 assert.equal(canInviteRole('admin','admin',0),true);
 assert.equal(canInviteRole('admin','admin',1),true);
 assert.equal(canInviteRole('super_admin','admin',1),true);
 assert.equal(canInviteRole('super_admin','super_admin',1),true);
 assert.equal(canInviteRole('finance','super_admin',0),false);
 assert.equal(canInviteRole('hr','admin',0),false);
 assert.equal(canInviteRole('hr','super_admin',1),false);
});
test('privileged mutation guards, self protection and bootstrap recovery',()=>{
 const base={actor:'admin',target:'telesales',nextRole:'super_admin',self:false,superCount:1,pending:false,resetOnly:false};
 assert.equal(canManageUser(base),false); // privilege grants must be separate role-only changes
 assert.equal(canManageUser({...base,roleChangeOnly:true}),true);
 assert.equal(canManageUser({...base,nextRole:'admin',roleChangeOnly:true}),true);
 assert.equal(canManageUser({...base,target:'admin',roleChangeOnly:true}),true);
 assert.equal(canManageUser({...base,target:'admin'}),false);
 assert.equal(canManageUser({...base,target:'admin',nextRole:'admin',roleChangeOnly:true}),false);
 assert.equal(canManageUser({...base,target:'admin',nextRole:'telesales',roleChangeOnly:true}),false);
 assert.equal(canManageUser({...base,target:'super_admin',roleChangeOnly:true}),false);
 assert.equal(canManageUser({...base,self:true,roleChangeOnly:true}),false);
 assert.equal(canManageUser({...base,actor:'hr',roleChangeOnly:true}),false);
 assert.equal(canManageUser({...base,actor:'super_admin'}),true);
 assert.equal(canManageUser({...base,actor:'super_admin',self:true}),false);
 assert.equal(canManageUser({...base,target:'super_admin',pending:true,resetOnly:true}),true);
 assert.equal(canManageUser({...base,target:'super_admin',pending:false,resetOnly:true}),false);
 assert.equal(canManageUser({...base,target:'super_admin',pending:true,resetOnly:true,superCount:2}),false);
 assert.equal(removesLastSuper({role:'super_admin',active:true,nextRole:'admin',nextActive:true,activeSuperCount:1}),true);
 assert.equal(removesLastSuper({role:'super_admin',active:true,nextRole:'super_admin',nextActive:false,activeSuperCount:1}),true);
 assert.equal(removesLastSuper({role:'super_admin',active:true,nextRole:'admin',nextActive:true,activeSuperCount:2}),false);
});

test('super admin may perform departmental actions, but never impersonate external users',()=>{
 const superReq={user:{role:'admin',accountRole:'super_admin'}};
 const adminReq={user:{role:'admin',accountRole:'admin'}};
 for(const department of ['finance','legal','compliance','sales_head','facility','telesales']){
  assert.equal(departmentAllowed(superReq,[department]),true);
  assert.equal(departmentAllowed(adminReq,[department]),false);
 }
 assert.equal(departmentAllowed(superReq,['buyer']),false);
 assert.equal(departmentAllowed(superReq,['agent']),false);
});
