import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {normalizeWebsiteProperty,validSignature,isNewRevision} from '../src/oik/websitePropertyRules.js';
const id='0123456789abcdef01234567', secret='x'.repeat(40);
const event={sourceId:id,revision:1,operation:'upsert',snapshot:{title:'Plot',type:'land',status:'for-sale',listingStatus:'available',currency:'NGN',priceMinor:10000,ownerId:'private',image:'javascript:alert(1)',images:['https://example.org/cover.jpg','http://example.org/no.jpg']}};
test('signed raw bytes must match',()=>{const b=Buffer.from(JSON.stringify(event)),sig=createHmac('sha256',secret).update(b).digest('hex');assert.equal(validSignature(b,sig,secret),true);assert.equal(validSignature(Buffer.from('{}'),sig,secret),false);assert.equal(validSignature(b,'bad',secret),false);assert.equal(validSignature(b,sig,'short'),false);});
test('strict identifiers and prices; private fields and unsafe URLs omitted',()=>{const x=normalizeWebsiteProperty(event);assert.equal(x.snapshot.ownerId,undefined);assert.equal(x.snapshot.image,undefined);assert.equal(x.snapshot.images.length,1);assert.equal(normalizeWebsiteProperty({...event,sourceId:'x'}),null);assert.equal(normalizeWebsiteProperty({...event,snapshot:{...event.snapshot,priceMinor:-1}}),null);});
test('tombstone and out-of-order events',()=>{assert.deepEqual(normalizeWebsiteProperty({sourceId:id,revision:3,operation:'delete'}),{sourceId:id,revision:3,operation:'delete'});assert.equal(isNewRevision({revision:3},2),false);assert.equal(isNewRevision({revision:3},3),false);assert.equal(isNewRevision({revision:3},4),true);});

test('optional BQ counts preserve zero and do not affect revision identity',()=>{
 for(const bqRooms of [0,1,3,1000]){
  const result=normalizeWebsiteProperty({...event,snapshot:{...event.snapshot,bqRooms}});
  assert.equal(result.snapshot.bqRooms,bqRooms);assert.equal(result.sourceId,id);assert.equal(result.revision,event.revision);
 }
});
test('legacy, cleared and invalid BQ values remain compatible',()=>{
 assert.equal(normalizeWebsiteProperty(event).snapshot.bqRooms,undefined);
 for(const bqRooms of [null,-1,1.5,1001,'1',true,{}]){
  const result=normalizeWebsiteProperty({...event,snapshot:{...event.snapshot,bqRooms}});
  assert.ok(result);assert.equal(result.snapshot.bqRooms,undefined);
 }
});

test('canonical inventory categories and legacy aliases normalize consistently',()=>{
 for(const [type,expected] of [['house','house'],['plot','plot'],['flat','flat'],['commercial','commercial'],['land','plot'],['apartment','flat']]){
  const result=normalizeWebsiteProperty({...event,snapshot:{...event.snapshot,type}});
  assert.equal(result.snapshot.type,expected);assert.equal(result.sourceId,id);assert.equal(result.revision,1);
 }
 for(const type of ['villa','constructor','__proto__',null,{},42])assert.equal(normalizeWebsiteProperty({...event,snapshot:{...event.snapshot,type}}),null);
});
