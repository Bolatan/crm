import test from 'node:test';
import assert from 'node:assert/strict';
import {PIPELINE_STAGES,pipelineStageMove} from '../src/oik/pipelineStageRules.js';
test('each of the five stages can move manually to every other stage',()=>{
 for(const from of PIPELINE_STAGES)for(const to of PIPELINE_STAGES)if(from!==to){
  assert.deepEqual(pipelineStageMove(from,{from,to,reason:' Manual movement '}),{from,to,reason:'Manual movement'});
 }
});
test('open-stage forward and backward moves do not need a reason',()=>{
 assert.deepEqual(pipelineStageMove('offer',{from:'offer',to:'qualified'}),{from:'offer',to:'qualified',reason:null});
 assert.deepEqual(pipelineStageMove('enquiry',{from:'enquiry',to:'offer'}),{from:'enquiry',to:'offer',reason:null});
});
test('manual won, lost and reopens require a reason',()=>{
 for(const [from,to] of [['offer','won'],['offer','lost'],['won','offer'],['lost','enquiry'],['won','lost']]){
  assert.throws(()=>pipelineStageMove(from,{from,to}),{status:422});
  assert.throws(()=>pipelineStageMove(from,{from,to,reason:'  '}),{status:422});
  assert.equal(pipelineStageMove(from,{from,to,reason:'Confirmed commercial decision'}).to,to);
 }
});
test('stale, unknown, same-stage or injected changes are rejected',()=>{
 assert.throws(()=>pipelineStageMove('won',{from:'offer',to:'qualified'}),{status:409});
 for(const input of [null,[],{from:'offer',to:'allocated'},{from:'offer',to:'offer'},{from:'offer',to:'won',reason:'yes',paidMinor:100},{from:'offer',to:'won',reason:42},{from:'offer',to:'won',reason:'x'.repeat(1001)}])assert.throws(()=>pipelineStageMove('offer',input),{status:422});
});
