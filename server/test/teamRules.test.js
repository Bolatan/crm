import test from 'node:test';
import assert from 'node:assert/strict';
import {teamInput,teamNameExists,teamDirectory,selectableTeam,teamEditPlan} from '../src/oik/teamRules.js';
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
test('only System and Super Administrators can view, create and edit teams',()=>{
 const override={scope:'all',create:true,edit:true,delete:true,export:true,approve:true};
 for(const role of Object.keys(ROLES)){
  const cap=ceiling(role,'teams');
  if(['admin','super_admin'].includes(role))assert.deepEqual(cap,{scope:'all',create:true,edit:true,delete:false,export:false,approve:false});
  else{assert.equal(cap.scope,'none');assert.equal(effective(role,'teams',override).create,false);assert.equal(effective(role,'teams',override).edit,false);}
 }
});

const exampleTeams=()=>teamDirectory([{name:'Lagos',description:'Office'},{name:'Unstaffed'}],[{team:'Lagos',active:true},{team:'Lagos',active:false},{team:'Ibadan',active:true},{team:'lagos',active:true}]);
test('rename moves every exact matching user, keeping role and named supervisor fields untouched',()=>{
 const teams=exampleTeams(),plan=teamEditPlan(teams,{currentName:'Lagos',name:'Lagos Sales',description:'Sales office'});
 assert.deepEqual(plan.membershipUpdate,{filter:{team:'Lagos'},update:{$set:{team:'Lagos Sales'}}});
 assert.equal(plan.previous.members,2);assert.equal(plan.team.members,2);assert.equal(plan.team.activeMembers,1);
 assert.equal(plan.team.name,'Lagos Sales');assert.equal(plan.team.description,'Sales office');
 assert.equal(plan.teams.some(t=>t.name==='Lagos'),false);
 assert.equal(plan.teams.find(t=>t.name==='lagos').members,1);
 assert.equal(selectableTeam('Lagos Sales',plan.teams),'Lagos Sales');assert.throws(()=>selectableTeam('Lagos',plan.teams));
});
test('description-only edits do not change membership, including existing case-variant teams',()=>{
 const plan=teamEditPlan(exampleTeams(),{currentName:'Lagos',description:'Updated description'});
 assert.equal(plan.membershipUpdate,null);assert.equal(plan.team.name,'Lagos');assert.equal(plan.team.description,'Updated description');
 assert.equal(plan.teams.find(t=>t.name==='lagos').members,1);
 const legacy=teamEditPlan(exampleTeams(),{currentName:'Ibadan',description:'New description'});
 assert.equal(legacy.team.registered,true);assert.equal(legacy.membershipUpdate,null);
});
test('case-only rename and rename of empty teams are supported when no duplicate exists',()=>{
 const plan=teamEditPlan(exampleTeams(),{currentName:'Unstaffed',name:'UNSTAFFED'});
 assert.equal(plan.team.members,0);assert.deepEqual(plan.membershipUpdate,{filter:{team:'Unstaffed'},update:{$set:{team:'UNSTAFFED'}}});
 assert.equal(plan.teams.some(t=>t.name==='Unstaffed'),false);
});
test('duplicate, stale, malformed and case-collision team edits fail closed',()=>{
 const teams=exampleTeams();
 for(const name of ['Ibadan',' ibadan ','lagos','LAGOS'])assert.equal(teamEditPlan(teams,{currentName:'Lagos',name}).status,409);
 assert.equal(teamEditPlan(teams,{currentName:'Nonexistent',name:'New'}).status,404);
 for(const bad of [null,{}, {currentName:'Lagos'}, {currentName:'Lagos',name:''},{currentName:'Lagos',description:'x'.repeat(501)},{currentName:'Lagos',name:'x',role:'admin'}])assert.equal(teamEditPlan(teams,bad).status,422);
});
