import test from 'node:test';
import assert from 'node:assert/strict';
import {ROLES} from '../src/oik/policy.js';
import {ROLE_TUTORIALS,onboardingMessage,accountOrigin,credentialLink,RECOVERY_MESSAGE,RESET_TTL_MS} from '../src/oik/onboarding.js';
const origin='https://crm.example.com';
test('every configured role has a distinct onboarding tutorial and setup instructions',()=>{
 assert.deepEqual(Object.keys(ROLE_TUTORIALS).sort(),Object.keys(ROLES).sort());
 const messages=[];
 for(const [role,label] of Object.entries(ROLES)){
  const text=onboardingMessage({role,name:'Test User'},origin);
  assert.ok(text.includes(label));assert.ok(text.includes('authenticator'));assert.ok(text.includes(origin+'/login'));
  assert.ok(ROLE_TUTORIALS[role].length>=3);
  messages.push(ROLE_TUTORIALS[role].join(' '));
 }
 assert.equal(new Set(messages).size,Object.keys(ROLES).length);
 assert.ok(onboardingMessage({role:'rep',name:'Test'},origin).includes('Telesales Executive'));
 assert.ok(onboardingMessage({role:'manager',name:'Test'},origin).includes('Head of Sales'));
});
test('trusted HTTPS origin only, fragment links and strong token format',()=>{
 assert.equal(accountOrigin({OIK_APP_URL:origin}),origin);
 for(const bad of ['http://crm.example.com','https://crm.example.com/evil','https://user@crm.example.com','https://crm.example.com/?x=1'])assert.throws(()=>accountOrigin({OIK_APP_URL:bad}));
 const token='a'.repeat(43);
 assert.equal(credentialLink(origin,'reset',token),origin+'/login#reset='+token);
 assert.equal(credentialLink(origin,'invite',token),origin+'/login#invite='+token);
 assert.throws(()=>credentialLink(origin,'reset','invalid'));
 assert.throws(()=>credentialLink(origin,'arbitrary',token));
});
test('recovery links have a 30 minute lifetime and neutral recovery text',()=>{
 assert.equal(RESET_TTL_MS,1800000);assert.match(RECOVERY_MESSAGE,/If an eligible account exists/);
});
