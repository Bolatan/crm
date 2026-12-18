import {test} from 'node:test';
import assert from 'node:assert/strict';
import {describeTemplate,getApprovedWhatsAppTemplates,selectVerifiedTemplate} from '../src/services/whatsappTemplates.js';
const row={id:'123',name:'estate_update',language:'en_GB',status:'APPROVED',category:'MARKETING',components:[{type:'HEADER',format:'TEXT',text:'OiK News'},{type:'BODY',text:'Our new estate is open.'},{type:'FOOTER',text:'OiK'}]};
const options={wabaId:'12345',phoneId:'777',token:'test-token'};
const reply=data=>({ok:true,json:async()=>data});
test('renders provider text and locale; fingerprints changes',()=>{
 const t=describeTemplate(row);assert.equal(t.supported,true);assert.match(t.preview,/Our new estate is open\./);assert.equal(t.language,'en_GB');
 assert.notEqual(t.fingerprint,describeTemplate({...row,components:[{type:'BODY',text:'Changed'}]}).fingerprint);
 assert.equal(describeTemplate({...row,status:'PENDING'}),null);
 assert.equal(describeTemplate({...row,components:[{type:'BODY',text:'Hello {{1}}'}]}).supported,false);
 assert.equal(describeTemplate({...row,components:[{type:'HEADER',format:'IMAGE'},{type:'BODY',text:'Hello'}]}).supported,false);
 const buttons=describeTemplate({...row,components:[{type:'BODY',text:'Hello'},{type:'BUTTONS',buttons:[{type:'URL',text:'Visit',url:'https://example.com'}]}]});assert.equal(buttons.supported,false);assert.match(buttons.preview,/https:\/\/example.com/);
});
test('follows cursor on fixed Meta origin and filters nonapproved',async()=>{
 const calls=[];const result=await getApprovedWhatsAppTemplates({...options,fetchImpl:async(url,init)=>{
  calls.push(url);assert.equal(init.headers.Authorization,'Bearer test-token');assert.equal(new URL(url).origin,'https://graph.facebook.com');assert.ok(!url.includes('test-token'));
  if(url.includes('phone_numbers'))return reply({data:[{id:'777'}]});
  if(!url.includes('after='))return reply({data:[row,{...row,id:'124',status:'REJECTED'}],paging:{next:'https://untrusted.example/token',cursors:{after:'next'}}});
  return reply({data:[{...row,id:'125',language:'en_US'}]});
 }});
 assert.equal(calls.length,3);assert.deepEqual(result.templates.map(t=>t.id),['123','125']);assert.equal(selectVerifiedTemplate(result,'123',describeTemplate(row).fingerprint).language,'en_GB');
 assert.throws(()=>selectVerifiedTemplate(result,'123','stale'),/changed/);
 assert.throws(()=>selectVerifiedTemplate(result,'124',describeTemplate(row).fingerprint),/changed/);
});
test('wrong WABA phone, missing configuration or provider outage fail closed',async()=>{
 await assert.rejects(getApprovedWhatsAppTemplates({...options,fetchImpl:async()=>reply({data:[{id:'999'}]})}),/does not belong/);
 await assert.rejects(getApprovedWhatsAppTemplates({...options,wabaId:''}),/Business Account ID/);
 await assert.rejects(getApprovedWhatsAppTemplates({...options,fetchImpl:async()=>({ok:false,json:async()=>({error:{message:'secret'}})})}),e=>!e.message.includes('secret')&&e.status===502);
});
