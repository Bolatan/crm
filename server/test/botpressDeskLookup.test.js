import test from 'node:test';
import assert from 'node:assert/strict';
import {deskLinkDiagnostic,edgeLookupCandidates,verifiedDeskMatches,edgeConversation} from '../src/services/botpressEdgeReply.js';
const ticket='tkt_test';
const row=(n,extra={})=>({id:'conversation_'+String(n).padStart(23,'0'),integration:'edge',...extra});
test('distinguishes missing, empty, invalid and exact ticket linkage without leaking payloads',()=>{
 assert.equal(deskLinkDiagnostic(row(1)).ticketField,'missing');
 assert.equal(deskLinkDiagnostic(row(1,{ticketId:null})).ticketField,'empty');
 assert.equal(deskLinkDiagnostic(row(1,{ticketId:'untrusted'})).ticketField,'invalid');
 const d=deskLinkDiagnostic(row(1,{ticketId:ticket,payload:{secret:'private'}}));
 assert.equal(d.ticketId,ticket);
 assert.equal(d.ticketField,'present');
 assert.equal('payload' in d,false);
});
test('bounded candidate batches prioritize exact list hints and exclude other integrations',()=>{
 const rows=[row(1),row(2),row(3),row(4),row(5),row(6,{ticketId:ticket}),row(7,{integration:'other',ticketId:ticket}),{id:'bad',integration:'edge',ticketId:ticket}];
 const first=edgeLookupCandidates(rows,ticket);
 assert.deepEqual(first.ids,[rows[5].id,...rows.slice(0,4).map(r=>r.id)]);
 assert.equal(first.nextOffset,4);
 const second=edgeLookupCandidates(rows,ticket,4);
 assert.deepEqual(second.ids,[rows[5].id,rows[4].id]);
 assert.equal(second.nextOffset,null);
});
test('only exact direct Runtime linkage can match, not missing or other IDs',async()=>{
 const candidate=row(1,{ticketId:ticket});
 const actual=row(1);
 const read=await edgeConversation(async()=>({conversation:actual}),{providerConversationId:candidate.id});
 assert.deepEqual(verifiedDeskMatches([read,row(2,{ticketId:'tkt_other'}),row(3,{ticketId:ticket,integration:'webchat'})],ticket),[]);
 assert.deepEqual(verifiedDeskMatches([candidate],ticket),[candidate]);
 assert.equal(verifiedDeskMatches([candidate,row(4,{ticketId:ticket})],ticket).length,2);
 await assert.rejects(edgeConversation(async()=>({conversation:row(2,{ticketId:ticket})}),{providerConversationId:candidate.id}),/did not verify/);
});
