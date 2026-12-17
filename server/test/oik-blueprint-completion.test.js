import test from 'node:test';
import assert from 'node:assert/strict';
import {REPORT_SOURCES,reportWindow,summarizeReport,rentRoll,validateGovernance} from '../src/oik/reporting.js';
import {validateResaleOffer,verifiedResaleSettlement} from '../src/oik/resaleControls.js';
import {ceiling,effective} from '../src/oik/policy.js';

const now=new Date('2026-12-17T12:00:00Z');
test('report ranges are bounded and events counted by actual confirmation timestamp',()=>{
 const window=reportWindow(7,now);
 assert.throws(()=>reportWindow(1000,now));
 const rows=[
 {status:'confirmed',amountMinor:50000,details:{confirmedAt:'2026-12-16T12:00:00Z',estateId:'e1'}},
 {status:'claimed',amountMinor:90000,details:{confirmedAt:'2026-12-16T12:00:00Z',estateId:'e1'}},
 {status:'confirmed',amountMinor:40000,details:{confirmedAt:'2026-12-01T12:00:00Z',estateId:'e1'}},
 {status:'confirmed',amountMinor:30000,details:{confirmedAt:'2026-12-16T12:00:00Z',estateId:'e2'}}
 ];
 const r=summarizeReport(rows,REPORT_SOURCES.purchase_receipt,window,{e1:'Palm City'});
 assert.equal(r.count,2);assert.equal(r.amountMinor,80000);
 assert.equal(r.groups.find(g=>g.key==='e1').label,'Palm City');
 assert.deepEqual(r.statuses,[{status:'confirmed',count:2}]);
});
test('readiness never marks an unowned undocumented decision reviewed',()=>{
 assert.throws(()=>validateGovernance({status:'reviewed',owner:'',evidence:'DPA'}));
 assert.throws(()=>validateGovernance({status:'reviewed',owner:'Legal',evidence:''}));
 assert.throws(()=>validateGovernance({status:'approved',owner:'Legal',evidence:'DPA'}));
 assert.deepEqual(validateGovernance({status:'reviewed',owner:' Legal ',evidence:' Ref 1 '}),{status:'reviewed',owner:'Legal',evidence:'Ref 1'});
});
test('resale consideration, verified different buyer and company buy-back are separate',()=>{
 const buyer={id:'buyer',details:{kycStatus:'complete'}};
 assert.deepEqual(validateResaleOffer('resale','seller',{amountMinor:100000,buyerId:'buyer'},buyer),{agreedMinor:100000,buyerId:'buyer'});
 assert.throws(()=>validateResaleOffer('resale','buyer',{amountMinor:100000,buyerId:'buyer'},buyer),/different buyer/);
 assert.throws(()=>validateResaleOffer('resale','seller',{amountMinor:100000,buyerId:'buyer'},{...buyer,details:{kycStatus:'pending'}}),/KYC/);
 assert.throws(()=>validateResaleOffer('buy_back','seller',{amountMinor:100000,buyerId:'buyer'},null),/private buyer/);
 assert.throws(()=>validateResaleOffer('buy_back','seller',{amountMinor:0},null));
 assert.deepEqual(validateResaleOffer('buy_back','seller',{amountMinor:100000},null),{agreedMinor:100000});
});
test('transfer requires complete independent Finance settlement',()=>{
 const d={settlementConfirmedBy:'finance',settlementEvidence:'evidence',agreedMinor:90000};
 assert.equal(verifiedResaleSettlement(d,90000,'legal'),true);
 assert.equal(verifiedResaleSettlement(d,90000,'finance'),false);
 assert.equal(verifiedResaleSettlement(d,80000,'legal'),false);
 assert.equal(verifiedResaleSettlement({...d,settlementEvidence:null},90000,'legal'),false);
});
test('new modules maintain role ceilings and export separation',()=>{
 assert.equal(ceiling('finance','resale').approve,true);assert.equal(ceiling('sales_head','resale').approve,false);
 assert.equal(ceiling('legal','resale').approve,true);
 assert.equal(ceiling('buyer','resale').scope,'own');assert.equal(ceiling('buyer','resale').edit,false);
 assert.equal(ceiling('compliance','governance').edit,true);assert.equal(ceiling('telesales','governance').scope,'none');
 assert.equal(effective('agent','reports',{scope:'all',export:true}).export,false);
});

test('rent roll reconciles deposit and chronological rent credit without inventing missing schedules',()=>{
 const result=rentRoll([{_id:'a',title:'Lease A',status:'active',paidMinor:500,details:{depositMinor:100,annualRentMinor:1000,leaseEnd:'2027-01-01',rentSchedule:[{dueAt:'2026-12-01',amountMinor:1000},{dueAt:'2027-01-01',amountMinor:1000}]}},{_id:'b',title:'Lease B',status:'arrears',paidMinor:0,details:{annualRentMinor:1000}}],now);
 assert.equal(result.activeCount,2);assert.equal(result.arrearsMinor,600);assert.equal(result.renewalWithin90,1);assert.equal(result.unverifiedSchedules,1);assert.equal(result.leases[1].arrearsMinor,null);
});
