import test from 'node:test';
import assert from 'node:assert/strict';
import {teamInput,teamNameExists,teamDirectory,selectableTeam} from '../src/oik/teamRules.js';
import {ceiling,effective,ROLES} from '../src/oik/policy.js';
test('new team names and descriptions are validated and normalized without allowing case duplicates',()=>{
 assert.deepEqual(teamInput({name:'  Lagos Sales  ',description:'  Field representatives  '}),{name:'Lagos Sales',description:'Field representatives'});
 assert.deepEqual(teamInput({name:'Abuja'}),{name:'Abuja',description:''});
 for(const input of [{name:''},{name:'x'.repeat(101)},{name:'Bad\nTeam'},{name:'Sales',description:'x'.repeat(501)},{name:5},{name:'Sales',members:[]},null])assert.throws(()=>teamInput(input));
 assert.equal(teamNameExists([{name:'Lagos Sales'}],'lagos sales'),true);
 assert.equal(teamNameExists([{name:'Lagos Sales'}],'Abuja Sales'),false);
});
test('team directory includes empty registered teams and existing exact team names, with membership counts',()=>{
 const directory=teamDirectory([{name:'Lagos',description:'Office'},{name:'Unstaffed'}],[{team:'Lagos',active:true},{team:'Lagos',active:false},{team:'lagos',active:true},{team:'Ibadan',active:true},{team:''},{team:null}]);
 const byName=Object.fromEntries(directory.map(t=>[t.name,t]));
 assert.deepEqual(byName.Lagos,{name:'Lagos',description:'Office',members:2,activeMembers:1,registered:true});
 assert.deepEqual(byName.Unstaffed,{name:'Unstaffed',description:'',members:0,activeMembers:0,registered:true});
 assert.deepEqual(byName.Ibadan,{name:'Ibadan',description:'',members:1,activeMembers:1,registered:false});
 assert.equal(byName.lagos.members,1);
 assert.equal(directory.length,4);
 // Persist the entire directory before changing membership; after the last member leaves the name remains.
 const reloaded=teamDirectory(directory.map(({name,description})=>({name,description})),[]);
 assert.equal(reloaded.find(t=>t.name==='Ibadan').members,0);
 assert.equal(reloaded.find(t=>t.name==='Ibadan').registered,true);
});
test('create or edit user accepts existing exact team choices or no team only',()=>{
 const teams=[{name:'Lagos'},{name:'Ibadan'}];
 assert.equal(selectableTeam('Lagos',teams),'Lagos');
 assert.equal(selectableTeam('',teams),'');
 for(const bad of ['lagos','New Team',' Lagos ',null,1,{}])assert.throws(()=>selectableTeam(bad,teams));
});
test('only System and Super Administrators can view and create teams',()=>{
 const override={scope:'all',create:true,edit:true,delete:true,export:true,approve:true};
 for(const role of Object.keys(ROLES)){
  const cap=ceiling(role,'teams');
  if(['admin','super_admin'].includes(role))assert.deepEqual(cap,{scope:'all',create:true,edit:false,delete:false,export:false,approve:false});
  else{assert.equal(cap.scope,'none');assert.equal(effective(role,'teams',override).create,false);}
 }
});
