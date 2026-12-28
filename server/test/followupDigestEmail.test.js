import test from 'node:test';
import assert from 'node:assert/strict';
import {digestEmail,deliverDigestNow,manualDigestRateKey,shouldSendDigest,MANUAL_DIGEST_LIMIT} from '../src/oik/followupDigestEmail.js';
import {emptyCounts} from '../src/oik/followupOversightRules.js';
const origin='https://crm.example.com';
const row=(name,counts)=>({name,...emptyCounts(),...counts});
const snapshot={
 asOf:'2026-12-28T08:00:00.000Z',
 totals:{...emptyCounts(),overdue:6,today:4,upcoming:10,completed:8,rescheduled:1,cancelled:1,lateCompleted:2,totalLateMinutes:30},
 staff:[row('Sales <A> & "B"',{overdue:6,today:4,upcoming:10,completed:8,rescheduled:1,cancelled:1})],
 items:[{leadName:'PRIVATE CLIENT',action:'PRIVATE ACTION',phone:'PRIVATE PHONE'}]
};
test('rich HTML and text contain matching live totals, outcome rate and staff figures',()=>{
 const {text,html}=digestEmail(snapshot,origin);
 assert.match(html,/Outstanding follow-ups/);assert.match(html,/Recorded outcomes · last 30 days/);
 assert.match(html,/Staff with overdue follow-ups/);assert.match(html,/width="60\.00%" bgcolor="#b91c1c"/);
 assert.match(html,/20<\/div>/);assert.match(html,/80%<\/div>/);assert.match(html,/15 min/);
 assert.match(html,/2026/);assert.match(html,/WAT/);assert.match(html,/href="https:\/\/crm\.example\.com\/oik"/);
 assert.match(text,/Outstanding: 20 \| Overdue: 6 \| Due today: 4 \| Future: 10/);
 assert.match(text,/Completion rate \(30 days\): 80%/);
 assert.match(html,/Sales &lt;A&gt; &amp; &quot;B&quot;/);
 assert.doesNotMatch(html,/Sales <A>|PRIVATE CLIENT|PRIVATE ACTION|PRIVATE PHONE|<script|<img|<svg/i);
 assert.doesNotMatch(text,/PRIVATE CLIENT|PRIVATE ACTION|PRIVATE PHONE/);
});
test('manual reports still render when there are no follow-ups; automatic digest remains conditional',()=>{
 const empty={asOf:snapshot.asOf,totals:emptyCounts(),staff:[],items:[]};
 assert.equal(shouldSendDigest(empty),false);assert.equal(shouldSendDigest(empty,true),true);
 assert.equal(shouldSendDigest(null,true),false);assert.equal(shouldSendDigest(snapshot),true);
 const {html,text}=digestEmail(empty,origin,{manual:true});
 assert.match(html,/On-demand report/);assert.match(html,/No follow-up activity/);
 assert.match(html,/0<\/div>/);assert.doesNotMatch(html,/NaN|Infinity|width="0\.00%"/);
 assert.match(html,/width="100\.00%" bgcolor="#e2e8f0"/);
 assert.match(text,/On-demand report/);
});
test('large reports preserve truncation and staff limit warnings; untrusted markup is escaped',()=>{
 const large={...snapshot,truncated:true,staff:Array.from({length:51},(_,i)=>row(i===0?'<img src=x onerror=alert(1)>':'Staff '+i,{overdue:1}))};
 const {html,text}=digestEmail(large,origin);
 assert.match(html,/Counts may be incomplete/);assert.match(html,/First 50 staff shown/);
 assert.match(text,/Additional staff/);
 assert.match(html,/&lt;img src=x onerror=alert\(1\)&gt;/);
 assert.doesNotMatch(html,/<img src=|Staff 50</);assert.ok(Buffer.byteLength(html)<100000);
});
test('manual rate limits use an independent account/hour namespace',()=>{
 assert.equal(MANUAL_DIGEST_LIMIT,3);
 assert.equal(manualDigestRateKey('manager-a',0),'followup-report-email:manager-a:0');
 assert.equal(manualDigestRateKey('manager-a',3599999),'followup-report-email:manager-a:0');
 assert.notEqual(manualDigestRateKey('manager-a',3600000),manualDigestRateKey('manager-a',0));
 assert.notEqual(manualDigestRateKey('manager-b',0),manualDigestRateKey('manager-a',0));
});
test('immediate SMTP attempt sends HTML and fallback and requires single-recipient acceptance',async()=>{
 const report=digestEmail(snapshot,origin,{manual:true});
 const message={from:'crm@example.com',to:{address:'manager@example.com',name:''},subject:'On-demand report',...report};
 let received;
 const result=await deliverDigestNow({sendMail:async m=>{received=m;return {accepted:['manager@example.com'],rejected:[]};}},message,100);
 assert.equal(result.accepted,true);assert.deepEqual(received,message);
 await assert.rejects(deliverDigestNow({sendMail:async()=>({accepted:[],rejected:['manager@example.com']})},message,100),{code:'SMTP_REJECTED'});
 await assert.rejects(deliverDigestNow({sendMail:()=>new Promise(()=>{})},message,5),{code:'SMTP_TIMEOUT'});
});
