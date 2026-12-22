import test from 'node:test';
import assert from 'node:assert/strict';
import {ROLES,MODULES,ceiling,effective,estateClear,CHECKS,expiresOn,renewalDates,arrearsBand,DAY,roleFor} from '../src/oik/policy.js';
import {newSecret,codeAt,matchStep} from '../src/oik/totp.js';
test('only authorized role families can export; deletion is administrator-only',()=>{
 const exporting=Object.keys(ROLES).filter(r=>Object.keys(MODULES).some(m=>ceiling(r,m).export));
 assert.deepEqual(exporting,['admin','super_admin','board','finance']);
 for(const r of Object.keys(ROLES).filter(x=>!['admin','super_admin'].includes(x)))for(const m of Object.keys(MODULES))assert.equal(ceiling(r,m).delete,false);
});
test('role grid cannot raise scopes or grant forbidden actions',()=>{
 const attempted={scope:'all',create:true,edit:true,delete:true,export:true,approve:true};
 assert.equal(effective('telesales','lead',attempted).scope,'own');
 assert.equal(effective('telesales','lead',attempted).export,false);
 assert.equal(effective('field_sales','purchase_receipt',attempted).scope,'none');
 assert.equal(effective('board','subscription',attempted).edit,false);
 assert.equal(effective('sales_head','purchase_receipt',attempted).approve,false);
 assert.equal(effective('finance','lead',attempted).create,false);
 assert.equal(effective('agent','lead',attempted).export,false);
 assert.equal(effective('buyer','purchase_receipt',attempted).scope,'own');
 assert.equal(effective('telesales','lead',{...attempted,scope:'none'}).create,false);
 assert.equal(roleFor('manager'),'sales_head');
});
test('missing, pending, adverse or unevidenced checks fail closed; newest dated result governs',()=>{
 const good=CHECKS.map(checkType=>({details:{checkType,result:'CLEAR',evidence:'restricted-ref',verifiedAt:'2026-01-01'}}));
 assert.equal(estateClear(good),true);
 assert.equal(estateClear(good.slice(1)),false);
 for(const result of ['NOT CLEAR','PENDING'])assert.equal(estateClear([{details:{...good[0].details,result}},...good]),false);
 assert.equal(estateClear([{details:{...good[0].details,evidence:''}},...good]),false);
 assert.equal(estateClear([{details:{...good[0].details,result:'N/A'}},...good]),true);
});
test('reservation and letting clocks',()=>{
 const now=new Date('2026-01-01T00:00:00.000Z');
 assert.equal(+expiresOn(now),+now+14*DAY);
 assert.deepEqual(renewalDates(now).map(x=>+x.dueAt),[90,60,30].map(n=>+now-n*DAY));
 for(const [late,band] of [[0,0],[6,0],[7,7],[13,7],[14,14],[30,30]])assert.equal(arrearsBand(now,new Date(+now+DAY*late)),band);
});
test('standard TOTP vector, replay protection and generated key shape',()=>{
 const secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
 assert.equal(codeAt(secret,1),'287082'); // RFC 6238 SHA-1 59s test vector, truncated to 6 digits
 assert.equal(matchStep(secret,'287082',59000),1);
 assert.equal(matchStep(secret,'287082',59000,1),null);
 assert.equal(matchStep(secret,'000000',59000),null);
 assert.match(newSecret(),/^[A-Z2-7]{32}$/);
});

test('Social Media Manager has full social workflow permissions with least-privilege reference access',()=>{
 const role='social_media_manager';
 assert.equal(ROLES[role],'Social Media Manager');
 assert.deepEqual(ceiling(role,'marketing_item'),{scope:'all',create:true,edit:true,delete:false,export:false,approve:true});
 for(const module of ['estate','property_unit','dashboard'])assert.equal(ceiling(role,module).create,false);
 for(const module of Object.keys(MODULES).filter(m=>!['estate','property_unit','dashboard','marketing_item'].includes(m)))assert.equal(ceiling(role,module).scope,'none');
 const override={scope:'all',create:true,edit:true,delete:true,export:true,approve:true};
 assert.equal(effective(role,'users',override).scope,'none');
 assert.equal(effective(role,'marketing_item',override).delete,false);
 assert.equal(effective(role,'marketing_item',{...override,approve:false}).approve,false);
});

test('Customer Care Officer retains the existing cx role and permissions',()=>{
 assert.equal(ROLES.cx,'Customer Care Officer');
 assert.equal(roleFor('cx'),'cx');
 assert.equal(ceiling('cx','ticket').edit,true);
});
