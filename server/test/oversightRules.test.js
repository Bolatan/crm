import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ceiling,effective} from '../src/oik/policy.js';
import {reportingPerformanceQuery} from '../src/oik/reportingTeamRules.js';
import {attribution,staffNames,staffIds,activityModules,activityEvent,oversightRole} from '../src/oik/oversightRules.js';
const a='aaaaaaaaaaaaaaaaaaaaaaaa',b='bbbbbbbbbbbbbbbbbbbbbbbb';
test('board gets read-only staff activity and all-team reporting without security administration',()=>{
 assert.deepEqual(ceiling('board','activity'),{scope:'all',create:false,edit:false,delete:false,export:false,approve:false});
 assert.equal(ceiling('board','audit').scope,'none');
 assert.equal(ceiling('board','users').scope,'none');
 assert.equal(ceiling('board','lead').scope,'all');
 assert.equal(ceiling('board','inspection').scope,'all');
 assert.deepEqual(reportingPerformanceQuery('board',a,'Sales A'),reportingPerformanceQuery('admin',a,'Sales A'));
 assert.equal(effective('super_admin','lead',{scope:'none'}).scope,'all');
 for(const role of ['telesales','field_sales','agent','buyer','telesales_supervisor']){assert.equal(ceiling(role,'activity').scope,'none');assert.equal(oversightRole(role),false);}
});
test('inspection creator is separate from the current owner; lead follows current owner',()=>{
 const names=staffNames([{_id:a,name:'Original Booker',active:false},{_id:b,name:'Current Assignee',active:true}]);
 assert.deepEqual(attribution('inspection',{createdBy:a,details:{ownerId:b}},names),{bookedByName:'Original Booker (inactive)',assignedStaffName:'Current Assignee'});
 assert.deepEqual(attribution('lead',{owner:b},names),{assignedStaffName:'Current Assignee'});
 assert.deepEqual(attribution('lead',{},names),{assignedStaffName:'Unassigned'});
 assert.equal(attribution('inspection',{details:{ownerId:b}},names).bookedByName,'Booking staff not recorded');
 assert.deepEqual(staffIds([a,a,b,null,'invalid']),[a,b]);
});
test('activity only includes fully visible business modules and cannot expose audit payloads',()=>{
 assert.deepEqual(activityModules({lead:{scope:'all'},inspection:{scope:'own'},users:{scope:'all'},privacy_request:{scope:'all'},audit:{scope:'all'}}),['lead']);
 const names=staffNames([{_id:a,name:'Sales Executive'}]);
 const e=activityEvent({_id:b,actor:a,module:'lead',action:'assign',role:'telesales',createdAt:'now',recordId:b,before:{private:true},after:{password:'secret'},ip:'127.0.0.1',reason:'secret'},names);
 assert.deepEqual(e,{_id:b,createdAt:'now',role:'telesales',module:'lead',action:'assign',recordId:b,actorName:'Sales Executive'});
});
