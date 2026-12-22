import test from 'node:test';
import assert from 'node:assert/strict';
import {unitReferenceForId} from '../src/services/unitReference.js';
import {prepareEnterpriseEdit,applyEnterpriseEdit} from '../src/services/enterpriseEdit.js';
test('unit references are stable and unique across record identities',()=>{
 const a='676abc1234567890abcdef01',b='676abc1234567890abcdef02';
 assert.equal(unitReferenceForId(a),'UNIT-676ABC1234567890ABCDEF01');
 assert.equal(unitReferenceForId(a.toUpperCase()),unitReferenceForId(a));
 assert.notEqual(unitReferenceForId(a),unitReferenceForId(b));
 assert.throws(()=>unitReferenceForId('manual'));
});
test('unit references cannot be changed by legacy edits',()=>{
 const record={kind:'property_unit',amountMinor:1000,details:{unitNumber:'A01',estateName:'Estate',assetType:'plot',availability:'available'}};
 const input={estateName:'Estate',assetType:'plot',areaSqm:500};
 const candidate=prepareEnterpriseEdit(record,input);
 assert.equal(candidate.unitNumber,'A01');
 assert.equal(applyEnterpriseEdit(record,candidate).details.unitNumber,'A01');
 assert.throws(()=>prepareEnterpriseEdit(record,{...input,unitNumber:'A02'}));
});
