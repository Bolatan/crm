import test from 'node:test';
import assert from 'node:assert/strict';
import {leadConsentPlan,eligibleAssignee,hasConsentFields} from '../src/oik/leadConsentRules.js';
import {fileCapabilities} from '../src/oik/files.js';
import {parseFile,sealFile,openFile} from '../src/oik/artifacts.js';
import {hasRecordedBasis} from '../src/oik/transactionNoticeRules.js';
const now=new Date('2026-12-22T12:00:00Z');
const basis={consentBasis:'consent',consentDate:'2026-12-20'};
const attachment={name:'signed-consent.pdf',base64:Buffer.from('%PDF-1.4 test').toString('base64')};
const saved={consent_evidence_file:'64b000000000000000000001'};
test('unrelated lead updates do not change an existing lawful basis',()=>{
 assert.equal(hasConsentFields({interest:'Estate'}),false);
 assert.equal(leadConsentPlan({interest:'Estate'},undefined,undefined,saved,now),null);
 assert.equal(hasConsentFields({consentEvidence:''}),true);
});
test('written evidence requires complete actual basis and date',()=>{
 const plan=leadConsentPlan({...basis,consentEvidence:' Signed at enquiry '},'text',undefined,saved,now);
 assert.equal(plan.text,'Signed at enquiry');assert.equal(plan.existingId,null);
 assert.throws(()=>leadConsentPlan({...basis,consentEvidence:'   '},'text',undefined,{},now),/written consent/);
 assert.throws(()=>leadConsentPlan({consentEvidence:'Signed'},'text',undefined,{},now),/complete lawful basis/);
 assert.throws(()=>leadConsentPlan({...basis,consentDate:'2027-01-01',consentEvidence:'Signed'},'text',undefined,{},now),/complete lawful basis/);
});
test('upload-only is allowed and existing linked evidence may be retained',()=>{
 const plan=leadConsentPlan(basis,'file',attachment,{},now);
 assert.equal(plan.text,null);assert.deepEqual(plan.attachment,attachment);
 assert.equal(leadConsentPlan({...basis,consentEvidence:'Optional note'},'file',undefined,saved,now).existingId,saved.consent_evidence_file);
 assert.throws(()=>leadConsentPlan(basis,'file',undefined,{},now),/Upload the consent/);
 assert.throws(()=>leadConsentPlan({...basis,consentEvidence:'Signed'},'text',attachment,saved,now),/Select uploaded evidence/);
 assert.throws(()=>leadConsentPlan(basis,'file',{...attachment,fileId:'untrusted'},saved,now),/valid PDF/);
});
test('uploaded consent files use existing file validation, encryption and immutable references',()=>{
 const file=parseFile(attachment);assert.equal(file.mime,'application/pdf');
 const key=Buffer.alloc(32,1),aad='lead-consent';
 const encrypted=sealFile(file.bytes,aad,key);
 assert.deepEqual(openFile({...encrypted,sha256:file.sha256},aad,key),file.bytes);
 assert.throws(()=>openFile({...encrypted,sha256:file.sha256},'wrong-lead',key));
 assert.throws(()=>parseFile({name:'malicious.html',base64:Buffer.from('<script>').toString('base64')}));
 assert.equal(hasRecordedBasis(basis.consentBasis,basis.consentDate,'Verified stored evidence reference',now),true);
});
test('staff dropdown and assignment share active staff and role restrictions',()=>{
 const user={active:true,role:'telesales',mustSetPassword:false};
 assert.equal(eligibleAssignee(user,'lead'),true);
 assert.equal(eligibleAssignee({...user,active:false},'lead'),false);
 assert.equal(eligibleAssignee({...user,mustSetPassword:true},'lead'),false);
 for(const role of ['buyer','agent','board','finance'])assert.equal(eligibleAssignee({...user,role},'lead'),false);
 assert.equal(eligibleAssignee(user,'lead',{telesales:{lead:{scope:'none'}}}),false);
 assert.equal(eligibleAssignee(user,'unknown'),false);
});
test('consent attachments are private; generic uploads are not exposed',()=>{
 for(const role of ['admin','super_admin','sales_head','telesales','field_sales','compliance']){
  assert.deepEqual(fileCapabilities(role,'lead').consent_evidence,{read:true,write:false});
 }
 for(const role of ['buyer','agent','finance','board'])assert.deepEqual(fileCapabilities(role,'lead'),{});
});