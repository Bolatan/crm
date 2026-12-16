import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {MAX_FILE_BYTES,parseFile,digest,sealFile,openFile,signatureSeal,verifySeal,unpaidSchedule} from '../src/oik/artifacts.js';
test('file type, size, base64 and name checked by server',()=>{
 const bytes=Buffer.from('%PDF-1.4\nexample');
 const file=parseFile({name:'../../danger.html',base64:bytes.toString('base64')});
 assert.equal(file.mime,'application/pdf');assert.equal(file.name,'danger.pdf');assert.equal(file.sha256,digest(bytes));
 assert.throws(()=>parseFile({name:'hi.pdf',base64:Buffer.from('<script>').toString('base64')}),/PDF/);
 assert.throws(()=>parseFile({base64:'%%%%'}));
 assert.throws(()=>parseFile({base64:Buffer.alloc(MAX_FILE_BYTES+1).toString('base64')}));
 const max=Buffer.alloc(MAX_FILE_BYTES);max.write('%PDF-');
 assert.equal(parseFile({base64:max.toString('base64')}).size,MAX_FILE_BYTES);
});
test('encrypted document is bound to exact bytes, AAD and encryption key',()=>{
 const key=randomBytes(32),bytes=Buffer.from('%PDF-1.4\nprivate'),aad='file:123:record';
 const encrypted=sealFile(bytes,aad,key),file={...encrypted,sha256:digest(bytes)};
 assert.notDeepEqual(encrypted.ciphertext,bytes);
 assert.deepEqual(openFile(file,aad,key),bytes);
 assert.throws(()=>openFile(file,'file:456:record',key),/integrity/);
 assert.throws(()=>openFile(file,aad,randomBytes(32)),/integrity/);
 assert.throws(()=>openFile({...file,sha256:digest(Buffer.from('changed'))},aad,key),/integrity/);
 const tampered=Buffer.from(file.ciphertext);tampered[0]^=1;
 assert.throws(()=>openFile({...file,ciphertext:tampered},aad,key),/integrity/);
});
test('signature seal detects altered document and signatory data',()=>{
 const key=randomBytes(32),payload=['record','hash',['client','date'],['legal','date']];
 const seal=signatureSeal(payload,key);
 assert.equal(verifySeal(payload,seal,key),true);
 assert.equal(verifySeal(['record','other',payload[2],payload[3]],seal,key),false);
 assert.equal(verifySeal(['record','hash',['imposter','date'],payload[3]],seal,key),false);
 assert.equal(verifySeal(payload,'bad',key),false);
});
test('payment reminders use earliest unpaid installment with credit and milestone bands',()=>{
 const schedule=[{dueAt:'2026-01-01T00:00:00.000Z',amountMinor:100},{dueAt:'2026-02-01T00:00:00.000Z',amountMinor:200}];
 const at=s=>new Date(s+'T00:00:00.000Z');
 assert.equal(unpaidSchedule(schedule,100,at('2026-01-22')).band,undefined);
 assert.equal(unpaidSchedule(schedule,100,at('2026-01-25')).band,-7);
 assert.equal(unpaidSchedule(schedule,120,at('2026-02-01')).balanceMinor,180);
 assert.equal(unpaidSchedule(schedule,100,at('2026-02-08')).band,7);
 assert.equal(unpaidSchedule(schedule,100,at('2026-02-15')).band,14);
 assert.equal(unpaidSchedule(schedule,100,at('2026-03-03')).band,30);
 assert.equal(unpaidSchedule(schedule,300,at('2026-03-03')),null);
 assert.equal(unpaidSchedule(schedule,0,at('2026-02-01')).index,0);
});
