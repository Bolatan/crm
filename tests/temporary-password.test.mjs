import {test} from 'node:test';
import assert from 'node:assert/strict';
import {temporaryPasswordRequirements,generateTemporaryPassword} from '../lib/temporary-password.mjs';
const requirements=(p,c=p)=>Object.fromEntries(temporaryPasswordRequirements(p,c).map(r=>[r.id,r.met]));
test('show the actual unmet password rules, including confirmation and UTF-8 byte limit',()=>{
 const incomplete=requirements('abcdefghijkL','different');
 assert.equal(incomplete.length,true);assert.equal(incomplete.upper,true);assert.equal(incomplete.lower,true);assert.equal(incomplete.number,false);assert.equal(incomplete.symbol,false);assert.equal(incomplete.match,false);
 assert.equal(requirements('Aa1!'+'😀'.repeat(18)).bytes,false);
 assert.equal(requirements('','').match,false);
 assert.ok(Object.values(requirements('ExampleOnly123!')).every(Boolean));
});
test('browser-generated passwords meet every rule and use crypto-provided entropy',()=>{
 for(let i=0;i<32;i++){const p=generateTemporaryPassword();assert.equal(p.length,20);assert.ok(Object.values(requirements(p)).every(Boolean));}
 assert.throws(()=>generateTemporaryPassword(bytes=>bytes.fill(0)),/Unable to generate/);
});
