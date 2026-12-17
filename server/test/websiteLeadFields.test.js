import test from 'node:test';
import assert from 'node:assert/strict';
import {websiteLeadFields,websiteLeadDetails} from '../src/oik/websiteLeadFields.js';
const base={source:'website',platform_lead_id:'test-123',name:'Test User',email:'test@example.com',phone:'+2348000000000',message:'Looking for land',created_time:'2026-12-17T10:00:00Z'};
test('all three intake forms retain submitted fields and metadata',()=>{
 for(const form_id of ['site-contact','property-enquiry','inspection-request']){
  const raw={...base,form_id,...(form_id==='site-contact'?{}:{property_id:'p123',property_title:'Green Estate'}),...(form_id==='inspection-request'?{preferred_at:'2026-12-18T10:00:00Z',message:''}:{})};
  const x=websiteLeadFields(raw);assert.ok(x,form_id);assert.equal(x.name,raw.name);assert.equal(x.answers.phone,raw.phone);assert.equal(x.message,raw.message);assert.equal(x.form_id,form_id);assert.equal(x.submission_time.toISOString(),'2026-12-17T10:00:00.000Z');
  if(raw.property_id)assert.equal(websiteLeadDetails(x).propertyTitle,raw.property_title);
  if(raw.preferred_at)assert.equal(websiteLeadDetails(x).preferredInspectionAt,'2026-12-18T10:00:00.000Z');
 }
});
test('reject unrecognized forms and missing fields, ignore privileged fields',()=>{
 assert.equal(websiteLeadFields({...base,form_id:'register'}),null);
 assert.equal(websiteLeadFields({...base,form_id:'inspection-request'}),null);
 const x=websiteLeadFields({...base,form_id:'site-contact',password:'secret',owner:'fake',consent_marketing:true,status:'converted'});
 for (const key of ['password','owner','consent_marketing','status']) {assert.equal(x[key],undefined);assert.equal(x.answers[key],undefined);}
});
test('legacy website fields display without raw payloads',()=>{
 const x=websiteLeadDetails({source:'website',form_id:'inspection-request',message:'Old enquiry',answers:{property_title:'Example',preferred_at:'2026-12-17'},raw_payload:{password:'secret'}});
 assert.equal(x.propertyTitle,'Example');assert.equal(x.message,'Old enquiry');assert.equal(x.password,undefined);
 assert.deepEqual(websiteLeadDetails({source:'facebook'}),{});
});
