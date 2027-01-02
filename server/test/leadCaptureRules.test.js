import test from 'node:test';
import assert from 'node:assert/strict';
import {leadCaptureDetails,matchingMetaFormName,metaCaptureRepairs} from '../src/oik/leadCaptureRules.js';
import {controlledLeadFields} from '../src/oik/socialLeadRules.js';
import {websiteLeadFields} from '../src/oik/websiteLeadFields.js';
const submitted='2026-12-01T10:15:00Z',created='2026-12-22T11:00:00Z';
test('original submitted date wins over delayed CRM import; missing timestamp explicitly falls back',()=>{
 const x=leadCaptureDetails({source:'facebook',submission_time:submitted,created_at:created,form_id:'123',form_name:'December campaign'});
 assert.equal(x.capturedAt.toISOString(),new Date(submitted).toISOString());
 assert.equal(x.captureDateBasis,'Original submission');assert.equal(x.formName,'December campaign');
 const old=leadCaptureDetails({source:'manual',submission_time:'invalid',created_at:created});
 assert.equal(old.capturedAt.toISOString(),new Date(created).toISOString());assert.match(old.captureDateBasis,/CRM creation/);
 assert.equal(leadCaptureDetails({source:'manual'}).capturedAt,null);
});
test('historical website names use exact supported form IDs or stored names, never inferred from interests',()=>{
 for(const [id,name] of [['site-contact','Website contact'],['property-enquiry','Property enquiry'],['inspection-request','Inspection request']]){
  assert.equal(leadCaptureDetails({source:'website',form_id:id}).formName,name);
  assert.equal(leadCaptureDetails({source:'website',answers:{form_id:id}}).formName,name);
  assert.equal(leadCaptureDetails({source:'website',form_name:id}).formName,name);
 }
 assert.equal(leadCaptureDetails({source:'website',form_id:'unknown',custom_fields:{interest:'Property enquiry'}}).formName,null);
 assert.equal(leadCaptureDetails({source:'website',form_id:'custom',form_name:'Custom form'}).formName,'Custom form');
});
test('historical Meta form names use saved attribution and unambiguous page/form catalog matches',()=>{
 const meta={source:'facebook',form_id:'123',page_id:'p1',form_name:'Form 123'};
 const c={provider:'meta',pages:[{pageId:'p1',forms:[{formId:'123',formName:'Actual form'}]},{pageId:'p2',forms:[{formId:'123',formName:'Different form'}]}]};
 assert.equal(leadCaptureDetails(meta).formName,null);
 assert.equal(matchingMetaFormName(meta,[c]),'Actual form');
 assert.equal(matchingMetaFormName({...meta,page_id:null},[c]),null);
 assert.equal(matchingMetaFormName({...meta,form_id:'missing'},[c]),null);
 assert.equal(leadCaptureDetails({...meta,first_touch:{source:'facebook',form_id:'123',form_name:'Historical name'}}).formName,'Historical name');
 assert.equal(leadCaptureDetails({...meta,first_touch:{source:'facebook',form_id:'other',form_name:'Different form'}}).formName,null);
});
test('verified backfill updates exact live identity only and preserves old form names and workflows',()=>{
 const identity={id:'lead1',pageId:'p1',formId:'123'};
 const ops=metaCaptureRepairs(identity,{form_name:'Real form',submission_time:submitted},'record1');
 assert.equal(ops.length,2);
 for(const {updateOne:op} of ops){
  assert.equal(op.filter._id,'record1');assert.equal(op.filter.platform_lead_id,'lead1');assert.equal(op.filter.page_id,'p1');assert.equal(op.filter.form_id,'123');assert.equal(op.filter.deletedAt,null);assert.equal(op.upsert,undefined);assert.equal(op.timestamps,false);
 }
 assert.deepEqual(ops[0].updateOne.update,{$set:{form_name:'Real form'}});
 assert.deepEqual(ops[1].updateOne.update,{$set:{submission_time:new Date(submitted),capture_sort_at:new Date(submitted)}});
 assert.deepEqual(metaCaptureRepairs(identity,{form_name:'Form 123',submission_time:null},'record1'),[]);
 assert.deepEqual(metaCaptureRepairs({...identity,id:'bad id'},{form_name:'Real form'},'record1'),[]);
});
test('new intake keeps provider date and name but does not invent a missing submission timestamp',()=>{
 const now=new Date(created),page={pageId:'p1'},form={formId:'123',formName:'Lead form'};
 const social=controlledLeadFields({submission_time:submitted},'meta','lead1',page,form,now);
 assert.equal(social.form_name,'Lead form');assert.equal(social.submission_time.toISOString(),new Date(submitted).toISOString());
 assert.equal(controlledLeadFields({},'meta','lead1',page,form,now).submission_time,null);
 const website={source:'website',form_id:'site-contact',platform_lead_id:'w1',name:'Customer',email:'customer@example.org',phone:'+2348000000000',message:'Hello'};
 assert.equal(websiteLeadFields({...website,created_time:submitted}).form_name,'Website contact');
 assert.equal(websiteLeadFields(website).submission_time,null);
});
