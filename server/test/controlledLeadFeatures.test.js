import test from 'node:test';
import assert from 'node:assert/strict';
import {selectedLeadForm,controlledLeadFields,leadEventIdentity} from '../src/oik/socialLeadRules.js';
import {eligibleSalesStaff,nextStaff,followupDue,followupStillRelevant} from '../src/oik/leadAutomationRules.js';
const now=new Date('2026-12-22T08:00:00Z');
const page={pageId:'111',pageName:'Example page',enabled:true,pageAccessToken:'enc:token',forms:[{formId:'222',formName:'Enquiry',enabled:true}]};
const c={provider:'meta',status:'connected',accessToken:'enc:token',pages:[page]};
test('controlled lead acquisition requires a discovered enabled connected page and form',()=>{
 assert.ok(selectedLeadForm(c,'111','222',now));
 for(const variant of [{...c,status:'disconnected'},{...c,tokenExpiresAt:new Date('2026-12-21')},{...c,pages:[{...page,enabled:false}]},{...c,pages:[{...page,pageAccessToken:null}]},{...c,pages:[{...page,forms:[{...page.forms[0],enabled:false}]}]}])assert.equal(selectedLeadForm(variant,'111','222',now),null);
 assert.equal(selectedLeadForm(c,'111','999',now),null);
});
test('lead payloads cannot set owner, workflow status or promotional consent',()=>{
 const d=controlledLeadFields({platform:'instagram',name:'Customer',owner:'some-owner',status:'converted',consent_email:true,consent_marketing:true,consent_basis:'consent',custom_fields:{nextAction:'malicious',nextActionDate:'2026-12-25',nextActionTime:'12:00',interest:'Product'}},'meta','123',page,page.forms[0],now);
 assert.equal(d.platform,'instagram');assert.equal(d.status,'new');assert.equal(d.owner,null);assert.equal(d.consent_marketing,false);assert.equal(d.consent_email,false);assert.equal(d.consent_basis,undefined);assert.equal(d.custom_fields.nextAction,undefined);assert.equal(d.custom_fields.nextActionDate,undefined);assert.equal(d.custom_fields.nextActionTime,undefined);assert.equal(d.custom_fields.interest,'Product');
});
test('LinkedIn event identity deduplicates notification timestamps and rejects malformed identifiers',()=>{
 assert.deepEqual(leadEventIdentity('linkedin',{externalId:'abc@123',pageId:'111',formId:'222'}),{id:'abc',pageId:'111',formId:'222'});
 assert.equal(leadEventIdentity('meta',{externalId:'https://example.com',pageId:'111',formId:'222'}),null);
});
test('automatic assignment respects active staff, role ceilings and restricted overrides',()=>{
 const user={active:true,role:'telesales',mustSetPassword:false};
 assert.equal(eligibleSalesStaff(user),true);
 assert.equal(eligibleSalesStaff({...user,active:false}),false);
 assert.equal(eligibleSalesStaff({...user,role:'compliance'}),false);
 assert.equal(eligibleSalesStaff(user,{telesales:{lead:{scope:'none'}}}),false);
 assert.equal(nextStaff(['a','b','c'],'a',new Set(['a','c'])),'c');
 assert.equal(nextStaff(['a','b','c'],'c',new Set(['a','c'])),'a');
 assert.equal(nextStaff(['a'],null,new Set()),null);
});
test('follow-up mail ceases to be relevant after rescheduling, reassignment or conversion',()=>{
 const lead={owner:'a',status:'new',custom_fields:{nextAction:'Call',nextActionDate:'2026-12-21T00:00:00.000Z'}};
 const due=followupDue(lead,now),job={recipientId:'a',reminder:{type:'lead_followup',...due}};
 assert.equal(followupStillRelevant(lead,job,now),true);
 assert.equal(followupStillRelevant({...lead,owner:'b'},job,now),false);
 assert.equal(followupStillRelevant({...lead,status:'converted'},job,now),false);
 assert.equal(followupStillRelevant({...lead,custom_fields:{...lead.custom_fields,nextActionDate:'2026-12-25'}},job,now),false);
});