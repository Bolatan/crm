import test from 'node:test';
import assert from 'node:assert/strict';
import {INSPECTION_OUTCOME_ROLES,departmentAllowed,ceiling,effective} from '../src/oik/policy.js';

const req=role=>({user:{role}});
test('internal telesales executives and legacy reps may record inspection outcomes',()=>{
 for(const role of ['telesales','rep']){
  assert.equal(departmentAllowed(req(role),INSPECTION_OUTCOME_ROLES),true);
  const cap=ceiling(role,'inspection');
  assert.equal(cap.scope,'own');
  assert.equal(cap.edit,true);
  assert.equal(effective(role,'inspection',{scope:'all',edit:true}).scope,'own');
  assert.equal(effective(role,'inspection',{scope:'own',edit:false}).edit,false);
 }
});
test('existing inspection departments and super administrator retain access; other roles do not gain outcome permission',()=>{
 for(const role of ['field_sales','facility'])assert.equal(departmentAllowed(req(role),INSPECTION_OUTCOME_ROLES),true);
 assert.equal(departmentAllowed({user:{role:'admin',accountRole:'super_admin'}},INSPECTION_OUTCOME_ROLES),true);
 for(const role of ['agent','buyer','board','admin','telesales_supervisor','sales_head','finance','legal','cx','compliance'])assert.equal(departmentAllowed(req(role),INSPECTION_OUTCOME_ROLES),false);
});
