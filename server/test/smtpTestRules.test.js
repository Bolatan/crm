import test from 'node:test';
import assert from 'node:assert/strict';
import {testRecipient,TEST_LIMIT,testRateKey,testErrorCode,deliverTestMessage} from '../src/oik/smtpTestRules.js';
test('SMTP test accepts exactly one mailbox, not lists, header injection or arbitrary content',()=>{
 assert.equal(testRecipient({recipient:'  diagnostic@example.com  '}),'diagnostic@example.com');
 assert.equal(testRecipient({recipient:'a+tag@example.com'}),'a+tag@example.com');
 for(const input of [null,{}, {recipient:1},{recipient:'a@example.com,b@example.com'},{recipient:'a@example.com; b@example.com'},{recipient:'Name <a@example.com>'},{recipient:'a@example.com\r\nBcc: x@example.com'},{recipient:'bad@example'},{recipient:'..bad@example.com'},{recipient:'a@example.com',subject:'arbitrary'}])assert.throws(()=>testRecipient(input));
});
test('test rate buckets are per actor and hour, with three attempts allowed',()=>{
 assert.equal(TEST_LIMIT,3);
 assert.equal(testRateKey('one',3600001),testRateKey('one',7199999));
 assert.notEqual(testRateKey('one',7199999),testRateKey('one',7200000));
 assert.notEqual(testRateKey('one',7200000),testRateKey('two',7200000));
});
test('diagnostic uses one fixed subject and body and reports SMTP acceptance only',async()=>{
 let payload;
 const smtp={sendMail:async message=>{payload=message;return {accepted:['diagnostic@example.com'],rejected:[]};}};
 assert.deepEqual(await deliverTestMessage(smtp,'sender@example.com','diagnostic@example.com'),{accepted:true});
 assert.deepEqual(payload.to,{address:'diagnostic@example.com',name:''});
 assert.equal(payload.from,'sender@example.com');assert.equal(payload.subject,'OiK CRM – SMTP test');
 assert.equal(Object.hasOwn(payload,'attachments'),false);
});
test('SMTP rejection, timeout and error classification never claim acceptance or expose replies',async()=>{
 await assert.rejects(deliverTestMessage({sendMail:async()=>({accepted:[],rejected:['diagnostic@example.com']})},'sender@example.com','diagnostic@example.com'),{code:'SMTP_REJECTED'});
 await assert.rejects(deliverTestMessage({sendMail:()=>new Promise(()=>{})},'sender@example.com','diagnostic@example.com',5),{code:'SMTP_TIMEOUT'});
 await assert.rejects(deliverTestMessage({sendMail:async()=>{throw Object.assign(Error('sensitive details'),{code:'EAUTH'});}},'sender@example.com','diagnostic@example.com'),{code:'EAUTH'});
 assert.equal(testErrorCode({code:'EAUTH',message:'secret'}),'EAUTH');
 assert.equal(testErrorCode({code:'secret-not-a-known-code'}),'DELIVERY_ERROR');
});
