import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
process.env.JWT_SECRET='s'.repeat(40);
process.env.OIK_BLUEPRINT_MODE='true';
delete process.env.MONGODB_URI;
const {default:app}=await import('../src/app.js');
let server,base;
before(async()=>{server=app.listen(0);await new Promise(r=>server.once('listening',r));base='http://127.0.0.1:'+server.address().port;});
after(()=>server.close());
test('controlled routes require authentication; legacy alternate endpoints cannot bypass gates',async()=>{
 for(const path of ['/v1/oik/meta','/v1/oik/teams','/backend/v1/oik/records/property_unit','/backend/v1/oik/mail','/v1/oik/permissions','/v1/oik/records/purchase_receipt','/v1/oik/reports','/v1/oik/reports/export','/v1/oik/governance'])assert.equal((await fetch(base+path)).status,401);
 assert.equal((await fetch(base+'/backend/v1/oik/teams',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Sales'})})).status,401);
 assert.equal((await fetch(base+'/backend/v1/oik/mail/test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({recipient:'test@example.com'})})).status,401);
 assert.equal((await fetch(base+'/backend/v1/oik/teams',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({currentName:'Sales',name:'Lagos Sales'})})).status,401);
 for(const path of ['/v1/enterprise','/backend/v1/sales','/v1/marketing/posts','/v1/inventory/units/import','/v1/leads/capture','/v1/portal/records','/webhooks/meta','/v1/payment-gateways']){
  assert.equal((await fetch(base+path)).status,403,path);
 }
});
test('invalid and old sessions do not bypass mode authentication',async()=>{
 const bad=await fetch(base+'/v1/oik/meta',{headers:{cookie:'crm_session=bad'}});
 assert.equal(bad.status,401);
 // A legacy session should be rejected without touching MongoDB.
 const token=jwt.sign({role:'admin'},process.env.JWT_SECRET,{subject:'64b000000000000000000001'});
 const response=await fetch(base+'/v1/oik/meta',{headers:{cookie:'crm_session='+token}});
 assert.equal(response.status,401);
});

test('website intake is not an unauthenticated bypass of controlled mode',async()=>{
 const payload={source:'website',form_id:'site-contact',platform_lead_id:'test',name:'Test User',email:'test@example.com',phone:'+2348000000000',message:'Test inquiry'};
 process.env.CRM_LEAD_WEBHOOK_SECRET='test-secret';
 for(const path of ['/backend/v1/oik/public/website-leads','/backend/v1/leads/capture','/backend/webhooks/generic']){
  const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  assert.equal(response.status,401,path);
 }
 const wrong=await fetch(base+'/backend/v1/oik/public/website-leads',{method:'POST',headers:{'Content-Type':'application/json','X-Webhook-Secret':'wrong'},body:JSON.stringify(payload)});
 assert.equal(wrong.status,401);
 const unsupported=await fetch(base+'/backend/v1/leads/capture',{method:'POST',headers:{'Content-Type':'application/json','X-Webhook-Secret':'test-secret'},body:JSON.stringify({...payload,form_id:'unknown'})});
 assert.equal(unsupported.status,422);
 delete process.env.CRM_LEAD_WEBHOOK_SECRET;
});

test('media upload and preview require authentication, malformed public capability is refused',async()=>{
 const basePath=base+'/backend/v1/oik';
 const id='3c94cb09-28f9-42fc-84f4-79bfb1523ab1';
 assert.equal((await fetch(basePath+'/social-publishing/media-upload',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
 assert.equal((await fetch(basePath+'/social-publishing/media/'+id+'/preview')).status,401);
 assert.equal((await fetch(basePath+'/public/social-media/bad.mp4')).status,404);
});

test('marketing campaigns, consent changes and cron are protected',async()=>{
 for(const path of ['/backend/v1/oik/email-marketing','/backend/v1/oik/email-marketing/consents'])assert.equal((await fetch(base+path)).status,401);
 for(const path of ['/backend/v1/oik/email-marketing/campaigns','/backend/v1/oik/email-marketing/consents/64b000000000000000000001','/backend/v1/oik/email-marketing/campaigns/64b000000000000000000001/send'])assert.equal((await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
 assert.equal((await fetch(base+'/backend/v1/oik/public/email-unsubscribe/invalid')).status,404);
 assert.equal((await fetch(base+'/backend/v1/oik/public/email-unsubscribe/invalid',{method:'POST'})).status,404);
 process.env.OIK_EMAIL_BOUNCE_WEBHOOK_SECRET='test-secret-'.repeat(4);
 assert.equal((await fetch(base+'/backend/v1/oik/public/email-bounce',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
 delete process.env.OIK_EMAIL_BOUNCE_WEBHOOK_SECRET;
 process.env.CRON_SECRET='test-cron-secret';
 assert.equal((await fetch(base+'/backend/jobs/oik-email-marketing')).status,401);
 delete process.env.CRON_SECRET;
 const {unsubscribeToken}=await import('../src/oik/emailMarketingRules.js');
 const token=unsubscribeToken('64b000000000000000000001',process.env.JWT_SECRET);
 const landing=await fetch(base+'/backend/v1/oik/public/email-unsubscribe/'+token);
 assert.equal(landing.status,200);assert.match(await landing.text(),/Confirm unsubscribe/);
});

test('lead evidence upload, download and assignee list require authenticated access',async()=>{
 const id='64b000000000000000000001';
 for(const path of ['/records/lead/'+id+'/assignees','/records/lead/'+id+'/files/'+id+'/download'])assert.equal((await fetch(base+'/backend/v1/oik'+path)).status,401);
 for(const [method,path,body] of [['PATCH','/records/lead/'+id,{details:{consentBasis:'consent',consentDate:'2026-12-20'},consentMode:'file',consentAttachment:{name:'evidence.pdf',base64:'abc'}}],['POST','/records/lead/'+id+'/assign',{userId:id}],['POST','/records/lead/'+id+'/files',{category:'consent_evidence'}]])assert.equal((await fetch(base+'/backend/v1/oik'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).status,401);
});

test('controlled social lead intake verifies provider signature, scheduler and admin routes remain gated',async()=>{
 process.env.META_VERIFY_TOKEN='lead-test-token';process.env.META_APP_SECRET='lead-test-secret';
 const challenge=await fetch(base+'/backend/webhooks/meta?hub.mode=subscribe&hub.verify_token=lead-test-token&hub.challenge=1234');
 assert.equal(challenge.status,200);assert.equal(await challenge.text(),'1234');
 for(const endpoint of ['/backend/webhooks/meta','/backend/webhooks/linkedin'])assert.equal((await fetch(base+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
 const {createHmac}=await import('node:crypto');const body=JSON.stringify({entry:[]});
 const signature='sha256='+createHmac('sha256',process.env.META_APP_SECRET).update(body).digest('hex');
 assert.equal((await fetch(base+'/backend/webhooks/meta',{method:'POST',headers:{'Content-Type':'application/json','x-hub-signature-256':signature},body})).status,200);
 delete process.env.META_VERIFY_TOKEN;delete process.env.META_APP_SECRET;
 process.env.CRON_SECRET='test-cron';
 for(const endpoint of ['/backend/jobs/oik-lead-sync','/backend/jobs/poll-connectors','/backend/jobs/oik-lead-automation','/backend/jobs/oik-social-publish'])assert.equal((await fetch(base+endpoint)).status,401);
 delete process.env.CRON_SECRET;
 for(const endpoint of ['/backend/v1/oik/lead-automation','/backend/v1/oik/social-connections'])assert.equal((await fetch(base+endpoint)).status,401);
});
