import test from 'node:test';
import assert from 'node:assert/strict';
import {conversionState,conversionInput,validConsent,matchedClient,clientLinkedToLead,leadConversionPermissions} from '../src/oik/leadConversionRules.js';
import {followupReminder,followupStillRelevant} from '../src/oik/leadAutomationRules.js';
const lead={_id:'lead1',owner:'exec1',status:'qualified'};
const staff=(role,id='exec1',assignedRoles)=>({role,accountRole:role,id,assignedRoles});
test('conversion role controls enforce individual role, own/team scope and overrides',()=>{
 for(const role of ['admin','super_admin','sales_head'])assert.equal(leadConversionPermissions(staff(role,'manager'),lead).convert,true);
 assert.equal(leadConversionPermissions(staff('telesales'),lead).convert,true);
 assert.equal(leadConversionPermissions(staff('telesales','other'),lead).convert,false);
 assert.equal(leadConversionPermissions(staff('telesales_supervisor','supervisor'),lead,{},[{_id:'exec1',role:'telesales'}]).convert,true);
 assert.equal(leadConversionPermissions(staff('telesales_supervisor','supervisor'),lead).convert,false);
 for(const role of ['board','agent','field_sales','hr','finance','legal','compliance','cx','buyer'])assert.equal(leadConversionPermissions(staff(role),lead).convert,false,role);
 assert.equal(leadConversionPermissions(staff('board','other',['board','telesales']),lead).convert,false);
 assert.equal(leadConversionPermissions(staff('board','exec1',['board','telesales']),lead).convert,true);
 assert.equal(leadConversionPermissions(staff('telesales'),lead,{telesales:{client:{scope:'none'}}}).convert,false);
 const cap=leadConversionPermissions(staff('telesales'),lead,{telesales:{opportunity:{scope:'none'}}});assert.equal(cap.convert,true);assert.equal(cap.conversionOpportunity,false);
});
test('only qualified unconverted live leads can convert',()=>{
 assert.doesNotThrow(()=>conversionState(lead));
 for(const status of ['new','contacted','nurturing','converted','disqualified','won','lost'])assert.throws(()=>conversionState({...lead,status}));
 assert.throws(()=>conversionState({...lead,converted_at:new Date()}));assert.throws(()=>conversionState({...lead,conversion:{clientId:'c'}}));assert.throws(()=>conversionState({...lead,deletedAt:new Date()}));
});
test('conversion input rejects workflow/identity injection and validates optional opportunity keys',()=>{
 assert.deepEqual(conversionInput({}),{address:'',diaspora:false,opportunity:undefined});
 assert.equal(conversionInput({address:'  Lagos  ',diaspora:true}).address,'Lagos');
 for(const input of [null,[],{status:'converted'},{clientId:'other'},{ownerId:'other'},{opportunity:{clientId:'other'}},{opportunity:[]},{diaspora:'yes'}])assert.throws(()=>conversionInput(input));
});
test('lawful basis requires actual nonfuture date and evidence',()=>{
 const now=new Date('2026-12-23');assert.equal(validConsent('consent','2026-12-22','Recorded consent',now),true);
 for(const args of [['unknown','2026-12-22','Evidence'],['consent','2026-12-24','Evidence'],['consent','bad','Evidence'],['consent','2026-12-22',' ']])assert.equal(validConsent(...args,now),false);
});
test('auto-link only one active matching client; conflicting and archived records rejected',()=>{
 const identity={email:'client@example.org',phone:'+2348031234567'},client={_id:'c1',status:'active',details:{...identity,leadId:'previous'}};
 assert.equal(matchedClient([],identity),null);assert.equal(matchedClient([client],identity),client);
 assert.throws(()=>matchedClient([client,{...client,_id:'c2'}],identity));
 assert.throws(()=>matchedClient([{...client,deletedAt:new Date()}],identity));
 assert.throws(()=>matchedClient([{...client,details:{...identity,phone:'different'}}],identity));
 assert.throws(()=>matchedClient([{...client,details:{leadId:'lead1'}}],identity));
 assert.equal(clientLinkedToLead(client,{...lead,status:'converted',conversion:{clientId:'c1'}}),true);
 assert.equal(clientLinkedToLead(client,{...lead,status:'qualified',conversion:{clientId:'c1'}}),false);
 assert.equal(clientLinkedToLead(client,{...lead,_id:'previous'}),true);
});
test('converted leads stop existing follow-up notifications without deleting history',()=>{
 const now=new Date('2026-12-23T10:00:00Z'),scheduled={...lead,custom_fields:{nextAction:'Call',nextActionDate:'2026-12-23T11:00:00.000Z'}};
 const due=followupReminder(scheduled,now);assert.ok(due);
 const job={recipientId:'exec1',reminder:due};assert.equal(followupStillRelevant(scheduled,job,now),true);
 assert.equal(followupStillRelevant({...scheduled,status:'converted'},job,now),false);
});
