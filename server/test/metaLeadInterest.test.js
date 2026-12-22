import test from 'node:test';
import assert from 'node:assert/strict';
import {controlledLeadFields,metaLeadInterest,metaInterestRepair} from '../src/oik/socialLeadRules.js';
const page={pageId:'page1'},form={formId:'form1'},identity={id:'lead1',pageId:'page1',formId:'form1'};
test('Meta question variants populate interest, including punctuation and long question keys',()=>{
 for(const key of ['which_property_are_you_interested_in?','What type of property are you looking for?','preferred_estate','property_title','which_estate_would_you_prefer','what_are_you_interested_in']){
  const lead=controlledLeadFields({answers:{[key]:'2 bedroom apartment',email:'sample@example.com'},custom_fields:{}},'meta','lead1',page,form);
  assert.equal(lead.custom_fields.interest,'2 bedroom apartment');
  assert.equal(lead.consent_marketing,false);
 }
});
test('explicit interest is authoritative; multiple real answers retained and unrelated data ignored',()=>{
 const mapped={answers:{'which_property?':'Land','preferred_location':'Lekki','consent_to_marketing':'Yes','phone_number':'123','interest_rate':'5%',email:'sample@example.com'},message:'Please call me'};
 assert.equal(metaLeadInterest(mapped),'Land; Lekki');
 assert.equal(metaLeadInterest({...mapped,custom_fields:{interest:'Existing manual interest'}}),'Existing manual interest');
 assert.equal(metaLeadInterest({answers:{'are_you_interested_in_property?':'Yes',email:'sample@example.com'}}),null);
 assert.equal(metaLeadInterest({answers:{email:'sample@example.com'},message:'Please call'}),'Please call');
});
test('repair only exact live submission with blank interest, never upserts or changes other fields',()=>{
 const op=metaInterestRepair(identity,'Estate A','record1').updateOne;
 assert.equal(op.filter._id,'record1');assert.equal(op.filter.platform_lead_id,'lead1');
 assert.equal(op.filter.page_id,'page1');assert.equal(op.filter.form_id,'form1');assert.equal(op.filter.deletedAt,null);
 assert.deepEqual(op.filter.$or,[{'custom_fields.interest':null},{'custom_fields.interest':/^\s*$/}]);
 assert.deepEqual(op.update,{$set:{'custom_fields.interest':'Estate A'}});assert.equal(op.upsert,undefined);
 assert.equal(metaInterestRepair(identity,' ','record1'),null);
});
