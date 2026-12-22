import test from 'node:test';
import assert from 'node:assert/strict';
import {bulkLeadInput,deleteUserError,BULK_LIMIT} from '../src/oik/bulkLeadRules.js';
const id='aaaaaaaaaaaaaaaaaaaaaaaa', other='bbbbbbbbbbbbbbbbbbbbbbbb';
test('deduplicates IDs, validates supported workflows and batch size',()=>{
 assert.deepEqual(bulkLeadInput({ids:[id,id.toUpperCase(),other],action:'delete'}).ids,[id,other]);
 for(const body of [{ids:[],action:'delete'},{ids:[id],action:'arbitrary'},{ids:['fake'],action:'contact'},{ids:Array(BULK_LIMIT+1).fill(id),action:'qualify'},{ids:[id],action:'assign'},{ids:[id],action:'delete',userId:other}])assert.throws(()=>bulkLeadInput(body),{status:422});
 assert.equal(bulkLeadInput({ids:[id],action:'assign',userId:other}).userId,other);
});
test('protects own and privileged accounts, last super and last administrator',()=>{
 const base={actor:'super_admin',target:'telesales',self:false,active:true,activeSuperCount:2,activeAdminCount:3};
 assert.equal(deleteUserError(base),null);
 assert.equal(deleteUserError({...base,actor:'admin'}),null);
 assert.equal(deleteUserError({...base,actor:'hr'}).status,403);
 assert.equal(deleteUserError({...base,self:true}).status,422);
 assert.equal(deleteUserError({...base,actor:'admin',target:'super_admin'}).status,403);
 assert.equal(deleteUserError({...base,actor:'admin',target:'admin'}).status,403);
 assert.equal(deleteUserError({...base,target:'super_admin',activeSuperCount:1}).status,409);
 assert.equal(deleteUserError({...base,target:'admin',activeAdminCount:1}).status,409);
 assert.equal(deleteUserError({...base,target:'super_admin'}),null);
});
