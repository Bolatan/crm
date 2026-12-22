import test from 'node:test';
import assert from 'node:assert/strict';
import {eligibleAssignee,isInternalTelesales,telesalesAvailability} from '../src/oik/leadConsentRules.js';
const user={active:true,mustSetPassword:false};
test('internal Telesales Executives including legacy reps can receive leads',()=>{
 for(const role of ['telesales','rep','super_admin','telesales_supervisor'])assert.equal(eligibleAssignee({...user,role},'lead'),true,role);
 for(const role of ['buyer','agent','board','finance'])assert.equal(eligibleAssignee({...user,role},'lead'),false,role);
 assert.equal(isInternalTelesales({role:'agent'}),false);
 assert.equal(isInternalTelesales({role:'rep'}),true);
});
test('report internal executive availability without exposing blocked accounts',()=>{
 const t={...user,role:'telesales'};
 assert.deepEqual(telesalesAvailability([t,{...t,active:false},{...t,mustSetPassword:true},{...t,passwordResetRequired:true},{...t,role:'agent'}]),{eligible:1,inactive:1,setupRequired:2,permissionDenied:0});
 assert.deepEqual(telesalesAvailability([t],{telesales:{lead:{scope:'none'}}}),{eligible:0,inactive:0,setupRequired:0,permissionDenied:1});
 assert.equal(eligibleAssignee({...t,passwordResetRequired:true},'lead'),false);
});
