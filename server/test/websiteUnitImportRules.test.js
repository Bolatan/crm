import {test} from 'node:test';
import assert from 'node:assert/strict';
import {websiteAssetType,websiteImportBlockReason,websiteUnitInput} from '../src/oik/websiteUnitImportRules.js';
const available={revision:2,snapshot:{status:'for-sale',listingStatus:'available',type:'land'}};
const body={revision:2,confirmedAvailable:true,title:'Plot 1',details:{estateId:'estate',assetType:'plot',areaSqm:500,priceMinor:500000000}};
test('map website property types to CRM units',()=>{assert.equal(websiteAssetType('land'),'plot');assert.equal(websiteAssetType('apartment'),'flat');assert.equal(websiteAssetType('house'),'house');assert.equal(websiteAssetType('commercial'),'commercial');});
test('only available, unlinked and never-imported listings are eligible',()=>{assert.equal(websiteImportBlockReason(available),null);for(const record of [{...available,removed:true},{...available,unitId:'unit'},{...available,importedUnitId:'unit'},{...available,snapshot:{...available.snapshot,listingStatus:'sold'}},{...available,snapshot:{...available.snapshot,status:'sold'}}])assert.ok(websiteImportBlockReason(record));});
test('explicit confirmation and current source revision required',()=>{assert.deepEqual(websiteUnitInput(available,body).input,{title:body.title,details:body.details});assert.equal(websiteUnitInput(available,{...body,revision:1}).conflict,true);assert.ok(websiteUnitInput(available,{...body,confirmedAvailable:false}).error);});
test('controlled fields cannot be injected; rent requires a confirmed annual value',()=>{assert.ok(websiteUnitInput(available,{...body,details:{...body.details,availability:'sold',titleLocked:false}}).error);assert.ok(websiteUnitInput(available,{...body,details:{...body.details,unitNumber:'MANUAL'}}).error);const rent={...available,snapshot:{...available.snapshot,status:'rent'}};assert.ok(websiteUnitInput(rent,body).error);assert.ok(websiteUnitInput(rent,{...body,details:{...body.details,annualRentMinor:10000}}).input);});

test('all canonical types and legacy snapshots remain importable',()=>{
 for(const type of ['house','plot','flat','commercial','land','apartment']){
  assert.equal(websiteImportBlockReason({...available,snapshot:{...available.snapshot,type}}),null);
  assert.ok(['house','plot','flat','commercial'].includes(websiteAssetType(type)));
 }
 assert.equal(websiteAssetType('plot'),'plot');
 assert.equal(websiteAssetType('flat'),'flat');
 for(const type of ['__proto__','constructor',null,{}])assert.equal(websiteAssetType(type),undefined);
});

test('variable listing options are catalogue data, never automatically treated as a single inventory unit',()=>{
 const variable={...available,snapshot:{...available.snapshot,variants:[{optionNumber:1,priceMinor:100},{optionNumber:2,priceMinor:200}]}};
 assert.match(websiteImportBlockReason(variable),/multiple options/);
 assert.equal(websiteImportBlockReason({...available,snapshot:{...available.snapshot,variants:[]}}),null);
});
