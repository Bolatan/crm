import test from 'node:test';
import assert from 'node:assert/strict';
import {captureSortDate,parseLeadPage,cursorClause,mergeLeadPages,encodeLeadCursor,escapeSearch,searchFields,dashboardPipeline,dashboardTotals} from '../src/oik/cpuReadRules.js';
import {followupRefreshDelay} from '../../lib/oik-visible-refresh.mjs';
const date=n=>new Date('2026-12-'+String(n).padStart(2,'0')+'T00:00:00.000Z');
const id=n=>String(n).padStart(24,'0');
test('capture ordering is source-first, with epoch only for missing dates',()=>{
 assert.equal(+captureSortDate(date(1),date(20)),+date(1));
 assert.equal(+captureSortDate(null,date(20)),+date(20));
 assert.equal(+captureSortDate(null,null),0);
});
test('bounded page merges legacy and indexed rows with stable _id tie break and no duplicate IDs',()=>{
 const a={_id:id(1),capture_sort_at:date(20)},b={_id:id(2),__captureSort:date(22)},c={_id:id(3),capture_sort_at:date(20)};
 const {page,nextCursor}=mergeLeadPages([a,c],[b,{...a,__captureSort:date(20)}],2);
 assert.deepEqual(page.map(x=>x._id),[b._id,c._id]);
 assert.equal(nextCursor,encodeLeadCursor(c));
 assert.deepEqual(parseLeadPage({cursor:nextCursor,limit:'2',q:' hello '}),{cursor:{date:date(20),id:c._id},limit:2,q:'hello'});
 assert.deepEqual(cursorClause('capture_sort_at',{date:date(20),id:c._id}),{$or:[{capture_sort_at:{$lt:date(20)}},{capture_sort_at:date(20),_id:{$lt:c._id}}]});
 assert.equal(mergeLeadPages([a],[],2).nextCursor,null);
});
test('reject malformed cursors, huge pages and non-string search; regexes are literals; agent search excludes private fields',()=>{
 for(const query of [{limit:101},{limit:0},{cursor:'x'},{cursor:[]},{q:{}},{q:'x'.repeat(201)}])assert.throws(()=>parseLeadPage(query));
 assert.equal(new RegExp(escapeSearch('a.*(b)')).test('a.*(b)'),true);
 assert.equal(new RegExp(escapeSearch('a.*(b)')).test('axxb'),false);
 assert.deepEqual(searchFields(true),['status','source']);
});
test('dashboard aggregates only authorized scope, maintains metrics and omits restricted financial totals',()=>{
 const filter={deletedAt:null,owner:'assigned'};
 assert.deepEqual(dashboardPipeline(filter,'lead',date(20))[0],{$match:filter});
 assert.equal(dashboardPipeline(filter,'purchase_receipt',date(20),false)[1].$group.confirmedMinor,undefined);
 assert.ok(dashboardPipeline(filter,'purchase_receipt',date(20),true)[1].$group.confirmedMinor);
 assert.deepEqual(dashboardTotals([{_id:'open',count:4,weekly:1,overdue:2},{_id:'closed',count:3,weekly:2,overdue:0}],'ticket'),{count:7,byStatus:{open:4,closed:3},weekly:3,overdue:2});
 assert.deepEqual(dashboardTotals([],'tenancy'),{count:0,byStatus:{},weekly:0,arrears:0});
});
test('reminders are two-minute checks except when a staff deadline approaches',()=>{
 assert.equal(followupRefreshDelay([]),120000);
 assert.equal(followupRefreshDelay([{minutesUntil:6}]),120000);
 assert.equal(followupRefreshDelay([{minutesUntil:5}]),30000);
 assert.equal(followupRefreshDelay([{minutesUntil:-1},{minutesUntil:3,management:true}]),120000);
});
