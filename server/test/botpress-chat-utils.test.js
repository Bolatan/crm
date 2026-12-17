import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { bridgeAuthorized, visitorId, messageText } from '../src/services/botpressChatUtils.js';
test('bridge authenticates strong exact shared secrets and rejects missing or short keys',()=>{
 const key=randomBytes(32).toString('base64url');
 assert.equal(bridgeAuthorized(key,key),true);
 assert.equal(bridgeAuthorized(key+'x',key),false);
 assert.equal(bridgeAuthorized('short','short'),false);
 assert.equal(bridgeAuthorized(undefined,key),false);
});
test('visitor identifiers are deterministic hashes and reject malformed cookies',()=>{
 const token=randomBytes(32).toString('base64url');
 assert.match(visitorId(token),/^[a-f0-9]{64}$/);
 assert.equal(visitorId(token),visitorId(token));
 assert.notEqual(visitorId(token),visitorId(randomBytes(32).toString('base64url')));
 assert.throws(()=>visitorId('bad'));
});
test('text and unsupported payload labels are bounded',()=>{
 assert.equal(messageText({type:'text',text:'hello'}),'hello');
 assert.equal(messageText({type:'image'}),'[image]');
 assert.equal(messageText({text:'x'.repeat(20000)}).length,16000);
});
