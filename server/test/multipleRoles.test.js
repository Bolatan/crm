import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAssignedRoles,accountRolesFor,operationalRoles,departmentAllowed,roleGrants,combineGrants} from '../src/oik/policy.js';
import {eligibleAssignee,isInternalTelesales} from '../src/oik/leadConsentRules.js';
import {eligibleSalesStaff} from '../src/oik/leadAutomationRules.js';
import {isSupervisorRole,reportingAssignmentError} from '../src/oik/reportingTeamRules.js';
import {onboardingMessage} from '../src/oik/onboarding.js';
test('assign and validate multiple roles, preserving existing single roles; protected roles are exclusive',()=>{
 assert.deepEqual(parseAssignedRoles(['telesales','social_media_manager','telesales'],'telesales'),{role:'telesales',assignedRoles:['telesales','social_media_manager']});
 assert.deepEqual(parseAssignedRoles(['finance','hr'],'finance'),{role:'hr',assignedRoles:['hr','finance']});
 assert.deepEqual(accountRolesFor({role:'rep'}),['telesales']);
 for(const roles of [[],['unknown'],['telesales','admin'],['buyer','finance'],['agent','telesales']])assert.throws(()=>parseAssignedRoles(roles,roles[0]));
 assert.deepEqual(accountRolesFor({role:'telesales',assignedRoles:['telesales','super_admin']}),['telesales']);
});
test('combined scopes never grant editing through a read-only role',()=>{
 const user={role:'board',assignedRoles:['board','telesales']};
 assert.equal(combineGrants(roleGrants(user,'lead')).scope,'all');
 assert.equal(combineGrants(roleGrants(user,'lead',{},'edit')).scope,'own');
 assert.equal(combineGrants(roleGrants(user,'lead',{},'delete')).scope,'none');
 assert.equal(combineGrants(roleGrants(user,'lead',{},'edit',['sales_head'])).scope,'none');
 assert.equal(combineGrants(roleGrants(user,'lead',{telesales:{lead:{scope:'none'}}},'edit')).scope,'none');
});
test('a telesales and social media manager can use both departments without switching',()=>{
 const user={role:'telesales',assignedRoles:['telesales','social_media_manager'],active:true};
 assert.equal(combineGrants(roleGrants(user,'lead',{},'edit')).scope,'own');
 assert.equal(combineGrants(roleGrants(user,'marketing_item',{},'approve',['social_media_manager'])).scope,'all');
 assert.ok(departmentAllowed({user},['social_media_manager']));
 assert.ok(isInternalTelesales(user));assert.ok(eligibleAssignee(user,'lead'));assert.ok(eligibleSalesStaff(user));
 assert.equal(combineGrants(roleGrants(user,'users')).scope,'none');
 assert.match(onboardingMessage({...user,name:'Staff'},'https://crm.example.com'),/Social Media Manager/);
});
test('secondary sales and supervisor roles are recognized in the staff directory',()=>{
 const manager={_id:'a',role:'hr',assignedRoles:['hr','telesales_supervisor'],active:true};
 const staff={_id:'b',role:'social_media_manager',assignedRoles:['social_media_manager','telesales']};
 assert.ok(isSupervisorRole(manager));
 assert.equal(reportingAssignmentError(staff,manager),null);
});
