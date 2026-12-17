import {test} from 'node:test';
import assert from 'node:assert/strict';
import {CONTENT_CATEGORIES,PROPERTY_CATEGORY,marketingScope,marketingReviewEvidence} from '../src/oik/marketingContentRules.js';

test('property advertising and legacy uncategorized records require an estate',()=>{
 for(const category of [PROPERTY_CATEGORY,undefined]){
  assert.ok(marketingScope(category,undefined,undefined).error);
  assert.equal(marketingScope(category,'estate-1').requiresEstate,true);
  assert.equal(marketingScope(category,'estate-1','unit-1').requiresEstate,true);
  assert.ok(marketingScope(category,undefined,'unit-1').error);
 }
});
test('general content categories do not require an estate or unit',()=>{
 const general=CONTENT_CATEGORIES.filter(c=>!c.requiresEstate);
 assert.equal(general.length,5);
 for(const category of general){
  const scope=marketingScope(category.id);
  assert.equal(scope.requiresEstate,false);
  assert.equal(scope.error,undefined);
 }
});
test('non-property labels cannot be combined with property associations and invalid labels fail closed',()=>{
 for(const category of CONTENT_CATEGORIES.filter(c=>!c.requiresEstate)){
  assert.ok(marketingScope(category.id,'estate-1').error);
  assert.ok(marketingScope(category.id,undefined,'unit-1').error);
 }
 for(const value of ['unknown','',null,true])assert.ok(marketingScope(value).error);
});
test('non-property approval needs explicit compliance attestation and evidence',()=>{
 const scope=marketingScope('seasons_greetings');
 for(const value of ['evidence',{},null,{evidence:'checked',nonPropertyConfirmed:false},{evidence:' ',nonPropertyConfirmed:true},{nonPropertyConfirmed:true}])assert.equal(marketingReviewEvidence(scope,value),null);
 assert.equal(marketingReviewEvidence(scope,{evidence:'checked',nonPropertyConfirmed:true}),'checked');
});
test('legacy and property approvals keep the established evidence format',()=>{
 const scope=marketingScope(undefined,'estate-1');
 assert.equal(marketingReviewEvidence(scope,'title evidence'),'title evidence');
 assert.equal(marketingReviewEvidence(scope,' '),null);
 assert.equal(marketingReviewEvidence(scope,{evidence:'checked',nonPropertyConfirmed:true}),null);
 assert.equal(marketingReviewEvidence(marketingScope('invalid'),'evidence'),null);
});
