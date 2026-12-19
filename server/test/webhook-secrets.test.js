import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {secretList} from '../src/oik/webhookSecrets.js';
import {validSignature} from '../src/oik/websitePropertyRules.js';

test('secretList merges primary and extra secrets, trimmed and de-duplicated',()=>{
  assert.deepEqual(secretList('a',' b , c ,a,'),['a','b','c']);
  assert.deepEqual(secretList(undefined,undefined),[]);
  assert.deepEqual(secretList('',' '),[]);
});

test('a signature made with any configured property secret is accepted',()=>{
  const old='o'.repeat(32), added='n'.repeat(32), raw=Buffer.from('{"x":1}');
  const sig=k=>createHmac('sha256',k).update(raw).digest('hex');
  const ok=(signature)=>secretList(old,added).some(s=>validSignature(raw,signature,s));
  assert.equal(ok(sig(old)),true);
  assert.equal(ok(sig(added)),true);
  assert.equal(ok(sig('x'.repeat(32))),false);
});
