import test from 'node:test';
import assert from 'node:assert/strict';
import {audienceInput,audienceFilter,marketingEmail,eligibleLead,eligibleRecipients,emailContent,campaignInput,consentInput,unsubscribeToken,verifyUnsubscribeToken,renderMarketingMail,campaignSchedule,classifySmtpError,regex} from '../src/oik/emailMarketingRules.js';
import {ceiling,effective} from '../src/oik/policy.js';
const id='64b000000000000000000001',other='64b000000000000000000002',key='secret'.repeat(8),now=new Date('2026-12-22T08:00:00Z');
const lead={_id:id,name:'<John>',email:'Case@EXAMPLE.com',consent_marketing:true,consent_email:true,emailMarketingConsent:{email:'case@example.com',evidence:'Signed email opt-in',consentedAt:'2026-12-21T00:00:00Z'}};
const content={subject:'Hello {{name}}',body:'Offer for {{name}} <script>alert(1)</script>',heading:'Property update',propertyDetails:'Details',imageUrl:'https://example.com/photo.jpg',ctaLabel:'Learn more',ctaUrl:'https://example.com/properties'};
test('explicit consent, email identity, address deduplication and suppression',()=>{
 assert.equal(marketingEmail('  Case@EXAMPLE.com '),'case@example.com');
 for(const email of ['a@b','foo\n@example.com','a..b@example.com','a@example.com, b@example.com'])assert.equal(marketingEmail(email),null);
 assert.equal(eligibleLead(lead,now),'case@example.com');
 for(const patch of [{consent_marketing:false},{consent_email:false},{email:'new@example.com'},{emailMarketingConsent:undefined},{deletedAt:now},{emailMarketingConsent:{...lead.emailMarketingConsent,consentedAt:'2027-01-01'}}])assert.equal(eligibleLead({...lead,...patch},now),null);
 assert.equal(eligibleRecipients([lead,{...lead,_id:other}],new Set(),now).length,1);
 assert.deepEqual(eligibleRecipients([lead],new Set(['case@example.com']),now),[]);
});
test('audience requires explicit all or filters, rejects injection, combines filters',()=>{
 assert.throws(()=>audienceInput({}));assert.throws(()=>audienceInput({all:true,status:'new'}));assert.throws(()=>audienceInput({source:{$ne:null}}));assert.throws(()=>audienceInput({ownerId:'not-id'}));
 const a=audienceInput({estate:'Estate (Phase 1)',status:'new',ownerId:id});
 assert.equal(audienceFilter(a).$and.length,4);assert.equal(regex('.*').test('unrelated'),false);assert.equal(regex('Estate (Phase 1)').test('estate (phase 1)'),true);
});
test('only valid property linkage or general category, safe URLs and content',()=>{
 assert.throws(()=>campaignInput({name:'Test',content,audience:{all:true},category:'property_advertisement'}));
 assert.equal(campaignInput({name:'Test',content,audience:{all:true},category:'property_advertisement',estateId:id}).estateId,id);
 assert.equal(campaignInput({name:'Test',content,audience:{all:true},category:'general'}).estateId,null);
 assert.throws(()=>emailContent({...content,imageUrl:'javascript:alert(1)'}));
 assert.throws(()=>emailContent({...content,subject:'bad\r\nBcc: other@example.com'}));
 const mail=renderMarketingMail(emailContent(content),lead,'https://example.com/unsubscribe');assert.match(mail.html,/&lt;John&gt;/);assert.doesNotMatch(mail.html,/<script>/);assert.match(mail.html,/Unsubscribe/);assert.match(mail.text,/Unsubscribe/);assert.match(mail.subject,/John/);
});
test('consent evidence and actual date required, future opt-in invalid',()=>{
 assert.throws(()=>consentInput({optIn:true,confirm:true,evidence:'',consentedAt:now.toISOString()},now));
 assert.throws(()=>consentInput({optIn:true,confirm:true,evidence:'Signed',consentedAt:'2027-01-01'},now));
 assert.equal(consentInput({optIn:true,confirm:true,evidence:'Signed',consentedAt:'2026-12-21'},now).optIn,true);
 assert.equal(consentInput({optIn:false,confirm:true,evidence:'Requested withdrawal'},now).optIn,false);
});
test('signed unsubscribe tokens cannot be modified or forged',()=>{const token=unsubscribeToken(id,key);assert.equal(verifyUnsubscribeToken(token,key),id);assert.equal(verifyUnsubscribeToken(token.replace(id,other),key),null);assert.equal(verifyUnsubscribeToken(token,key+'x'),null);assert.throws(()=>unsubscribeToken(id,'short'));});
test('delivery schedule and bounce classification do not confuse authentication errors with recipient bounces',()=>{
 assert.equal(+campaignSchedule({when:'now',confirm:true},now),+now);
 assert.throws(()=>campaignSchedule({when:'schedule',scheduledAt:'2026-12-21',confirm:true},now));
 assert.throws(()=>campaignSchedule({when:'now'},now));
 assert.equal(classifySmtpError({code:'EENVELOPE',command:'RCPT TO',responseCode:550}).status,'bounced');
 assert.equal(classifySmtpError({code:'EENVELOPE',command:'MAIL FROM',responseCode:550}).status,'failed');
 assert.equal(classifySmtpError({code:'EAUTH',responseCode:535}).hard,false);
});
test('roles maintain approval separation and enforce scope ceilings',()=>{
 for(const r of ['admin','super_admin'])assert.equal(ceiling(r,'email_marketing').approve,true);
 assert.equal(ceiling('sales_head','email_marketing').create,true);assert.equal(ceiling('sales_head','email_marketing').approve,false);
 assert.equal(ceiling('compliance','email_marketing').approve,true);assert.equal(ceiling('compliance','email_marketing').edit,false);
 assert.equal(ceiling('telesales','email_marketing').scope,'none');
 assert.equal(effective('sales_head','email_marketing',{scope:'all',approve:true}).approve,false);
});
