import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {normalizeWebsiteProperty,validSignature,isNewRevision,canRepairVariants,VARIANT_SYNC_VERSION,variantReceiptVersion} from '../src/oik/websitePropertyRules.js';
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

const options=[{optionNumber:1,priceMinor:4500000000,bedrooms:2,bqRooms:0,bathrooms:2,parkingSpaces:2,description:'Two bed'},{optionNumber:2,priceMinor:6500000000,bedrooms:3,bqRooms:1,bathrooms:3,parkingSpaces:2,description:'Three bed',areaSqm:250,priceLabel:'per year',ownerId:'private',listingStatus:'sold'}];
const variantEvent={...event,snapshot:{...event.snapshot,priceMinor:4500000000,variants:options}};
test('all ordered individual options are normalized without private fields or fabricated area',()=>{
 const result=normalizeWebsiteProperty(variantEvent);
 assert.ok(result);
 assert.equal(result.snapshot.variants.length,2);
 assert.equal(result.snapshot.variants[0].bqRooms,0);
 assert.equal(result.snapshot.variants[0].areaSqm,undefined);
 assert.equal(result.snapshot.variants[1].priceMinor,6500000000);
 assert.equal(result.snapshot.variants[1].description,'Three bed');
 assert.equal(result.snapshot.variants[1].areaSqm,250);
 assert.equal(result.snapshot.variants[1].priceLabel,'per year');
 assert.equal(result.snapshot.variants[1].ownerId,undefined);
 assert.equal(result.snapshot.variants[1].listingStatus,undefined);
 assert.equal(result.sourceId,id);
 assert.equal(VARIANT_SYNC_VERSION,2);
 const bytes=Buffer.from(JSON.stringify(variantEvent));
 assert.equal(validSignature(bytes,createHmac('sha256',secret).update(bytes).digest('hex'),secret),true);
});
test('invalid option payloads reject the whole snapshot instead of silently losing options',()=>{
 for(const variants of [null,{},[options[0]],[options[0],{...options[1],optionNumber:1}],[options[0],{...options[1],priceMinor:-1}],[options[0],{...options[1],bedrooms:1.5}],[options[0],{...options[1],areaSqm:'250'}],[options[0],{...options[1],description:{}}],Array.from({length:21},(_,i)=>({...options[0],optionNumber:i+1}))]){
  assert.equal(normalizeWebsiteProperty({...event,snapshot:{...event.snapshot,variants}}),null);
 }
});
test('legacy snapshots remain compatible and explicit empty array clears options',()=>{
 assert.equal(Object.hasOwn(normalizeWebsiteProperty(event).snapshot,'variants'),false);
 assert.deepEqual(normalizeWebsiteProperty({...event,snapshot:{...event.snapshot,variants:[]}}).snapshot.variants,[]);
});
test('same-revision repair is limited to missing options; stale revisions and tombstones remain protected',()=>{
 const incoming=normalizeWebsiteProperty(variantEvent);
 const prior={revision:incoming.revision,snapshot:normalizeWebsiteProperty(event).snapshot,removed:false};
 assert.equal(canRepairVariants(prior,incoming),true);
 assert.equal(canRepairVariants({...prior,revision:incoming.revision+1},incoming),false);
 assert.equal(canRepairVariants({...prior,revision:incoming.revision-1},incoming),false);
 assert.equal(canRepairVariants({...prior,removed:true},incoming),false);
 assert.equal(canRepairVariants({...prior,snapshot:{...prior.snapshot,variants:[]}},incoming),false);
 assert.equal(canRepairVariants(prior,normalizeWebsiteProperty(event)),false);
 assert.equal(canRepairVariants(prior,normalizeWebsiteProperty({...event,operation:'delete'})),false);
});

test('option availability v2 accepts mixed options while keeping older sender acknowledgements compatible',()=>{
 const modern={...variantEvent,snapshot:{...variantEvent.snapshot,variantSyncVersion:2,variants:options.map((option,index)=>({...option,availabilityStatus:index?'available':'not available'}))}};
 const received=normalizeWebsiteProperty(modern);
 assert.ok(received);
 assert.deepEqual(received.snapshot.variants.map(v=>v.availabilityStatus),['not available','available']);
 assert.equal(variantReceiptVersion(received),2);
 const legacy=normalizeWebsiteProperty(variantEvent);
 assert.equal(variantReceiptVersion(legacy),1);
 assert.equal(legacy.snapshot.variants[0].availabilityStatus,undefined);
 assert.equal(variantReceiptVersion(normalizeWebsiteProperty(event)),undefined);
 assert.equal(normalizeWebsiteProperty({...modern,snapshot:{...modern.snapshot,listingStatus:'withdrawn'}}),null);
 assert.equal(normalizeWebsiteProperty({...modern,snapshot:{...modern.snapshot,variants:options}}),null);
 assert.equal(normalizeWebsiteProperty({...modern,snapshot:{...modern.snapshot,variants:modern.snapshot.variants.map(v=>({...v,availabilityStatus:'sold'}))}}),null);
 const withdrawn=normalizeWebsiteProperty({...modern,snapshot:{...modern.snapshot,listingStatus:'withdrawn',variants:modern.snapshot.variants.map(v=>({...v,availabilityStatus:'not available'}))}});
 assert.deepEqual(withdrawn.snapshot.variants.map(v=>v.availabilityStatus),['not available','not available']);
 assert.equal(variantReceiptVersion(normalizeWebsiteProperty({...modern,snapshot:{...modern.snapshot,variants:[]}})),2);
 const prior={revision:modern.revision,snapshot:legacy.snapshot,removed:false};
 assert.equal(canRepairVariants(prior,received),true);
 assert.equal(canRepairVariants({...prior,snapshot:received.snapshot},received),false);
 assert.equal(canRepairVariants({...prior,revision:modern.revision+1},received),false);
 assert.equal(canRepairVariants({...prior,removed:true},received),false);
});
