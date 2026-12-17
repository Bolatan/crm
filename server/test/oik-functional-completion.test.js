import test from 'node:test';
import assert from 'node:assert/strict';
import {batchItems,earnedCommission,exportRequestAllowed} from '../src/oik/completionRules.js';
import {validateTemplate,templateLines,templateCompatible} from '../src/oik/templateRules.js';
import {ceiling,effective,MODULES} from '../src/oik/policy.js';
const ids=['a'.repeat(24),'b'.repeat(24)];
test('group creation plans distinct unit or attendee records and never accepts arbitrary modules',()=>{
 assert.deepEqual(batchItems('subscription',{clientId:'c'},ids),ids.map(unitId=>({clientId:'c',unitId})));
 assert.deepEqual(batchItems('inspection',{estateId:'e'},ids),ids.map(leadId=>({estateId:'e',leadId})));
 assert.throws(()=>batchItems('purchase_receipt',{},ids));
 assert.throws(()=>batchItems('subscription',{unitId:ids[0]},ids));
 assert.throws(()=>batchItems('subscription',{},[ids[0],ids[0].toUpperCase()]));
 assert.throws(()=>batchItems('opportunity',{valueMinor:0},ids));
});
test('commission earnings are integer kobo, bounded and deterministic',()=>{
 assert.equal(earnedCommission(100001,500),5000);
 assert.equal(earnedCommission(Number.MAX_SAFE_INTEGER,10000),Number.MAX_SAFE_INTEGER);
 assert.throws(()=>earnedCommission(10000,10001));
 assert.throws(()=>earnedCommission(0,100));
 assert.throws(()=>earnedCommission(1,1));
});
test('module permissions preserve maker and checker ceilings and export restrictions',()=>{
 for(const m of ['document_template','referral_commission','export_request'])assert.ok(MODULES[m]);
 assert.equal(ceiling('sales_head','referral_commission').create,true);
 assert.equal(ceiling('sales_head','referral_commission').approve,false);
 assert.equal(ceiling('finance','referral_commission').approve,true);
 assert.equal(ceiling('finance','referral_commission').create,false);
 assert.equal(ceiling('legal','document_template').approve,true);
 assert.equal(ceiling('agent','export_request').scope,'none');
 assert.equal(effective('telesales','export_request',{scope:'all',export:true}).scope,'own');
 assert.equal(effective('telesales','export_request',{scope:'all',export:true}).export,false);
 assert.equal(exportRequestAllowed('telesales',ceiling('telesales','lead')),true);
 assert.equal(exportRequestAllowed('agent',ceiling('agent','lead')),false);
 assert.equal(exportRequestAllowed('telesales',ceiling('telesales','title_document')),false);
});
test('template text uses only known fields and never silently truncates a draft',()=>{
 assert.equal(validateTemplate('Agreement for {{client}}'),'Agreement for {{client}}');
 assert.deepEqual(templateLines('Agreement for {{ client }}\n{{amount}}',{client:'Client A',amount:'NGN 123'}),['Agreement for Client A','NGN 123']);
 assert.throws(()=>templateLines('{{secret}}',{}));
 assert.throws(()=>templateLines('{{client}}',{}));
 assert.throws(()=>templateLines('line\n'.repeat(37),{}));
 assert.equal(templateCompatible('deed','client_document',{details:{documentType:'deed'}}),true);
 assert.equal(templateCompatible('deed','client_document',{details:{documentType:'survey'}}),false);
 assert.equal(templateCompatible('tenancy_agreement','subscription',{}),false);
});
