import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reportingAssignmentError,reportingTeamQuery,reportingPerformanceQuery,REPORT_ROLES,reportMembers,summarizeAgentPerformance} from '../src/oik/reportingTeamRules.js';
const supervisor={id:'s',active:true,role:'telesales_supervisor'};
test('only sales agents can report to active supervisors or managers',()=>{
 for(const role of ['rep','telesales','field_sales','agent'])assert.equal(reportingAssignmentError({id:'a',role},supervisor),null);
 for(const role of ['admin','super_admin','buyer','finance','telesales_supervisor'])assert.ok(reportingAssignmentError({id:'a',role},supervisor));
 assert.ok(reportingAssignmentError({id:'a',role:'agent'},{...supervisor,active:false}));
 assert.ok(reportingAssignmentError({id:'s',role:'agent'},supervisor));
 assert.equal(reportingAssignmentError({id:'a',role:'agent'},{id:'m',role:'manager',active:true}),null);
});
test('explicit assignment overrides legacy team and explicit null cannot regain team access',()=>{
 const q=reportingTeamQuery('s','North');assert.equal(q.$or[0].supervisorId,'s');
 assert.deepEqual(q.$or[1],{team:'North',supervisorId:{$exists:false}});
 assert.equal(reportingTeamQuery('s','').$or.length,1);
 assert.deepEqual(reportMembers([{_id:'s',role:'telesales_supervisor'},{_id:'a',role:'agent'},{_id:'f',role:'finance'}],'s').map(x=>x._id),['a']);
});
test('metrics distinguish current owners and external referral attribution with no duplicate per agent',()=>{
 const members=[{_id:'a',name:'Sales',role:'rep',active:true},{_id:'b',name:'Referral',role:'agent',active:true},{_id:'c',name:'New',role:'telesales',active:true}];
 const result=summarizeAgentPerformance(members,[{_id:{owner:'a',referral:'b',status:'converted'},count:2},{_id:{owner:'b',referral:'b',status:'new'},count:1},{_id:{owner:'a',status:'qualified'},count:3}], [{_id:{owner:'a',status:'won'},amount:50000,count:1}], [{_id:{owner:'a',status:'attended'},count:2}]);
 assert.equal(result[0].leads,5);assert.equal(result[0].qualified,5);assert.equal(result[0].converted,2);assert.equal(result[0].wonMinor,50000);assert.equal(result[0].attended,2);
 assert.equal(result[1].leads,3);assert.equal(result[1].converted,2);assert.equal(result[2].leads,0);
});

test('administrators can report across all sales agents without a team or supervisor filter',()=>{
 for(const role of ['admin','super_admin','board'])assert.deepEqual(reportingPerformanceQuery(role,'admin-id','North'),{$or:[{role:{$in:REPORT_ROLES}},{assignedRoles:{$in:REPORT_ROLES}}]});
 for(const role of ['manager','sales_head','telesales_supervisor'])assert.deepEqual(reportingPerformanceQuery(role,'s','North'),reportingTeamQuery('s','North'));
 for(const role of ['rep','telesales','field_sales','agent','buyer','finance','legal','compliance'])assert.equal(reportingPerformanceQuery(role,'u','North'),null);
});

test('inviting a new user supports lean MongoDB supervisors with _id but no id virtual',()=>{
 const leanSupervisor={_id:{toString:()=> '507f1f77bcf86cd799439011'},active:true,role:'sales_head'};
 assert.equal(reportingAssignmentError({role:'telesales'},leanSupervisor),null);
 assert.equal(reportingAssignmentError({id:'different-id',role:'telesales'},leanSupervisor),null);
 assert.equal(reportingAssignmentError({_id:'507f1f77bcf86cd799439011',role:'telesales'},leanSupervisor),'A user cannot report to themselves');
 assert.equal(reportingAssignmentError({id:'507f1f77bcf86cd799439011',role:'agent'},leanSupervisor),'A user cannot report to themselves');
 assert.ok(reportingAssignmentError({role:'telesales'},{role:'sales_head',active:true}));
});
