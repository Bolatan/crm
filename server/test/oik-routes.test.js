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
 for(const path of ['/v1/oik/meta','/backend/v1/oik/records/property_unit','/v1/oik/permissions','/v1/oik/records/purchase_receipt','/v1/oik/reports','/v1/oik/reports/export','/v1/oik/governance'])assert.equal((await fetch(base+path)).status,401);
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
