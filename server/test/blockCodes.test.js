import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nextBlockCode} from '../src/oik/blockCodes.js';
test('starts each estate sequence at BLK-001',()=>{
 assert.equal(nextBlockCode([]),'BLK-001');
 assert.equal(nextBlockCode(['A','Phase 1',null]),'BLK-001');
});
test('continues beyond previous codes, including archived and legacy codes',()=>{
 assert.equal(nextBlockCode(['BLK-001','blk-005','BLK-003','A']),'BLK-006');
 assert.equal(nextBlockCode([' BLK-0009 ','BLK-010']),'BLK-011');
 assert.equal(nextBlockCode(['BLK-999']),'BLK-1000');
});
test('does not overflow safe integer sequence',()=>{
 assert.equal(nextBlockCode(['BLK-'+Number.MAX_SAFE_INTEGER]),null);
});
