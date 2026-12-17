import test from 'node:test';
import assert from 'node:assert/strict';
import {readArguments,readPage,safeActivity,safeTicket} from '../src/services/botpressDeskInboxRead.js';
const ticketId='tkt_abc';
const listTool={name:'tickets_list',description:'List tickets',inputSchema:{type:'object',properties:{limit:{type:'integer',maximum:25},cursor:{type:'string'}},required:[]}};
const activityTool={name:'ticketActivities_list',description:'List ticket activities',inputSchema:{type:'object',properties:{ticketId:{type:'string'}},required:['ticketId']}};
test('only advertised read arguments, bounded and exact ticket-scoped',()=>{
 assert.deepEqual(readArguments(listTool,'tickets',null,'page').args,{limit:25,cursor:'page'});
 assert.deepEqual(readArguments(activityTool,'activities',ticketId).args,{ticketId});
 assert.throws(()=>readArguments(activityTool,'activities',ticketId,'not-supported'));
 assert.throws(()=>readArguments({...listTool,name:'tickets_assign'},'tickets'));
 assert.throws(()=>readArguments({...activityTool,inputSchema:{...activityTool.inputSchema,required:['ticketId','unknown']}},'activities',ticketId));
});
test('explicit read-only schema and correct scope are mandatory',()=>{
 assert.throws(()=>readArguments({...listTool,annotations:{readOnlyHint:false}},'tickets'));
 assert.throws(()=>readArguments(activityTool,'activities','bad'));
 assert.throws(()=>safeActivity({id:'a1',ticketId:'tkt_wrong'},ticketId));
 assert.throws(()=>safeTicket({id:'unknown'}));
});
test('structured paginated results are sanitized and never expose raw provider fields',()=>{
 const result=readPage({structuredContent:{tickets:[{id:ticketId,title:'Test',category:'open',assigneeId:'u1',assigneeType:'admin',secret:'not exposed'}],nextCursor:'page'}},'tickets',null,'cursor');
 assert.deepEqual(result,{items:[{id:ticketId,title:'Test',category:'open',assignmentType:'admin',updatedAt:null,createdAt:null}],nextCursor:'page',partial:false});
 assert.equal(readPage({structuredContent:{tickets:[],nextCursor:'page'}},'tickets').partial,true);
});
test('activity content from JSON-RPC text is accepted only as structured JSON',()=>{
 const result=readPage({content:[{type:'text',text:JSON.stringify({activities:[{id:'act_1',ticketId,activityType:'message',body:'Hello',secret:'private'}]})}]},'activities',ticketId);
 assert.equal(result.items[0].body,'Hello');
 assert.equal('secret' in result.items[0],false);
 assert.throws(()=>readPage({content:[{type:'text',text:'unstructured'}]},'activities',ticketId));
 assert.throws(()=>readPage({structuredContent:{activities:[{id:'a1',ticketId:'tkt_wrong'}]}},'activities',ticketId));
});
