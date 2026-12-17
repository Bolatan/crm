import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deskConfigured,deskReplyMode,replyShape,buildDeskReply,inspectDesk,prepareDeskSend,invokeDeskSend,getDeskTicket,deskMember,deskHandoffMode,buildDeskHandoff,deskTicketState,prepareDeskHandoff,invokeDeskHandoff} from '../src/services/botpressDesk.js';
const env={BOTPRESS_API_TOKEN:'private',BOTPRESS_DESK_ID:'dk_example',BOTPRESS_DESK_REPLY_TOOL:'example_reply',BOTPRESS_DESK_REPLY_MODE:'test'};
const tool={name:'example_reply',description:'Send a customer-facing reply to a ticket',inputSchema:{type:'object',properties:{ticketId:{type:'string'},text:{type:'string',maxLength:4000}},required:['ticketId','text']}};
const ticketId='tkt_example';
const json=(value,headers={})=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json',...headers}});
function mock({tools=[tool],ticket=ticketId,toolResult={content:[{type:'text',text:'OK'}]},sse=false}={}){
 const calls=[];
 const fetcher=async(url,options={})=>{
  const body=options.body?JSON.parse(options.body):null;calls.push({url,method:body?.method||options.method||'GET',body,headers:options.headers});
  assert.equal(options.headers['x-botpress-token'],'private');assert.equal(options.headers['x-desk-id'],'dk_example');assert.equal(options.headers.Authorization,undefined);
  if(url.endsWith('/v1/me'))return json({account:{id:'secret-account'}});
  if(url.includes('/trpc/tickets.get?'))return json({result:{data:{json:{ticket:{id:ticket}}}}});
  assert.equal(url,'https://api.desk.botpress.cloud/mcp');
  if(options.method==='DELETE')return new Response(null,{status:204});
  if(body.method==='notifications/initialized'){assert.equal(options.headers['Mcp-Session-Id'],'session');return new Response(null,{status:202});}
  const result=body.method==='initialize'?{protocolVersion:'2025-11-25',capabilities:{tools:{}}}:body.method==='tools/list'?{tools}:toolResult;
  const value={jsonrpc:'2.0',id:body.id,result};
  if(sse&&body.method==='tools/list')return new Response('event: message\ndata: '+JSON.stringify(value)+'\n\n',{headers:{'content-type':'text/event-stream'}});
  return json(value,body.method==='initialize'?{'Mcp-Session-Id':'session'}:{});
 };
 return {fetcher,calls};
}
test('Desk requires separate workspace ID and explicitly configured tool/mode',()=>{
 assert.equal(deskConfigured(env),true);assert.equal(deskConfigured({...env,BOTPRESS_DESK_ID:'bot'}),false);assert.equal(deskReplyMode(env),'test');assert.equal(deskReplyMode({...env,BOTPRESS_DESK_REPLY_TOOL:''}),'disabled');
});
test('only explicitly described customer-facing simple reply schemas accepted',()=>{
 assert.deepEqual(replyShape(tool),{ticket:'ticketId',text:'text'});
 for(const invalid of [{...tool,description:'Add internal note'},{...tool,annotations:{readOnlyHint:true}},{...tool,inputSchema:{...tool.inputSchema,required:['ticketId']}},{...tool,inputSchema:{...tool.inputSchema,properties:{...tool.inputSchema,other:{type:'string'}}}}])assert.equal(replyShape(invalid),null);
 assert.deepEqual(buildDeskReply(tool,ticketId,'hi'),{ticketId,text:'hi'});
 assert.throws(()=>buildDeskReply(tool,'fake','hi'),/not a supported/);
 assert.throws(()=>buildDeskReply(tool,ticketId,'x'.repeat(4001)),/length/);
});
test('discovery uses only authentication, initialization and tools/list, including SSE',async()=>{
 const {fetcher,calls}=mock({sse:true});
 const d=await inspectDesk(env,fetcher);
 assert.equal(d.authenticated,true);assert.equal(d.tools[0].candidate,true);assert.equal(d.configuredTool,tool.name);
 assert.ok(!JSON.stringify(d).includes('secret-account'));assert.ok(!calls.some(c=>c.method==='tools/call'));
 assert.deepEqual(calls.map(c=>c.method),['GET','initialize','notifications/initialized','tools/list','DELETE']);
});
test('ticket identity mismatch stops before any MCP invocation',async()=>{
 const {fetcher,calls}=mock({ticket:'tkt_other'});
 await assert.rejects(prepareDeskSend(ticketId,'hi',env,fetcher),/expected ticket identity/);assert.equal(calls.length,1);
});
test('requires exact advertised reply tool; no call during preparation',async()=>{
 const {fetcher,calls}=mock({tools:[{...tool,name:'other'}]});
 await assert.rejects(prepareDeskSend(ticketId,'hi',env,fetcher),/not uniquely advertised/);assert.ok(!calls.some(c=>c.method==='tools/call'));
});
test('verified ticket and advertised reply schema permit exactly one call',async()=>{
 const {fetcher,calls}=mock();const prepared=await prepareDeskSend(ticketId,'hi',env,fetcher);
 assert.ok(!calls.some(c=>c.method==='tools/call'));
 const result=await invokeDeskSend(prepared);assert.equal(result.status,'accepted');
 const sent=calls.filter(c=>c.method==='tools/call');assert.equal(sent.length,1);assert.deepEqual(sent[0].body.params,{name:tool.name,arguments:{ticketId,text:'hi'}});
});
test('tool error is uncertain; no automatic retry',async()=>{
 const {fetcher,calls}=mock({toolResult:{isError:true,content:[{type:'text',text:'unknown'}]}});
 const result=await invokeDeskSend(await prepareDeskSend(ticketId,'hi',env,fetcher));
 assert.equal(result.status,'unknown');assert.equal(calls.filter(c=>c.method==='tools/call').length,1);
});
test('unknown Desk ticket response shape rejected',async()=>{
 const fetcher=async()=>json({result:{data:{unexpected:{id:ticketId}}}});
 await assert.rejects(getDeskTicket(ticketId,env,fetcher),/expected ticket identity/);
});

 // Illustrative schema fixture: actual enum values must be verified at runtime.
const mixedTool={name:'ticketActivities_send',description:'Send a message or note on a ticket',inputSchema:{type:'object',properties:{ticketId:{type:'string'},body:{type:'string',maxLength:4000},activityType:{type:'string',enum:['message','note']},bodyFormat:{type:'string',enum:['markdown','html']},attachments:{type:'array'},parentActivityId:{type:'string'}},required:['ticketId','body','activityType','bodyFormat']}};
test('mixed activity tool requires explicitly advertised customer-message type and format',()=>{
 assert.deepEqual(buildDeskReply(mixedTool,ticketId,'hi'),{ticketId,body:'hi',activityType:'message',bodyFormat:'markdown'});
 const change=(key,value)=>({...mixedTool,inputSchema:{...mixedTool.inputSchema,properties:{...mixedTool.inputSchema.properties,[key]:value}}});
 for(const invalid of [change('activityType',{type:'string'}),change('activityType',{type:'string',enum:['note']}),change('bodyFormat',{type:'string',enum:['html']}),{...mixedTool,inputSchema:{...mixedTool.inputSchema,required:[...mixedTool.inputSchema.required,'attachments']}},{...mixedTool,annotations:{readOnlyHint:true}}]){
   assert.equal(replyShape(invalid),null);assert.throws(()=>buildDeskReply(invalid,ticketId,'hi'),/not a supported/);
 }
 assert.throws(()=>buildDeskReply(mixedTool,ticketId,'x'.repeat(4001)),/length/);
});
test('mixed tool discovery previews schemas without calling the provider mutation',async()=>{
 const assign={name:'tickets_assign',description:'Assign a ticket to an admin or bot',inputSchema:{type:'object',properties:{ticketId:{type:'string'},assigneeType:{type:'string',enum:['admin','bot']}}}};
 const {fetcher,calls}=mock({tools:[mixedTool,assign]});
 const d=await inspectDesk(env,fetcher);
 assert.equal(d.tools[0].candidate,true);assert.equal(d.tools[1].candidate,false);
 assert.deepEqual(JSON.parse(d.tools[0].schemaPreview),mixedTool.inputSchema);
 assert.deepEqual(JSON.parse(d.tools[1].schemaPreview),assign.inputSchema);
 assert.ok(!calls.some(c=>c.method==='tools/call'));
});
test('mixed tool sends exactly one explicit customer message, not a note',async()=>{
 const {fetcher,calls}=mock({tools:[mixedTool]});
 const prepared=await prepareDeskSend(ticketId,'hi',{...env,BOTPRESS_DESK_REPLY_TOOL:mixedTool.name},fetcher);
 assert.equal((await invokeDeskSend(prepared)).status,'accepted');
 assert.deepEqual(calls.filter(c=>c.method==='tools/call').map(c=>c.body.params),[{name:mixedTool.name,arguments:{ticketId,body:'hi',activityType:'message',bodyFormat:'markdown'}}]);
});

const handoffEnv={...env,BOTPRESS_DESK_HANDOFF_MODE:'test',BOTPRESS_DESK_AGENT_MAP:'{"crm-user":"admin_example"}'};
const assignTool={name:'tickets_assign',description:'Assign a ticket to an admin or bot',inputSchema:{type:'object',properties:{ticketId:{type:'string'},assigneeType:{type:'string',enum:['admin','bot']},assigneeId:{type:'string'}},required:['ticketId','assigneeType','assigneeId']}};
const closeTool={name:'tickets_close',description:'Close a ticket',inputSchema:{type:'object',properties:{ticketId:{type:'string'},adminId:{type:'string'}},required:['ticketId','adminId']}};
test('handoff mode and explicit member mappings fail closed',()=>{
 assert.equal(deskHandoffMode(handoffEnv),'test');
 assert.equal(deskHandoffMode(env),'disabled');
 assert.equal(deskMember('crm-user',handoffEnv),'admin_example');
 assert.equal(deskMember('constructor',handoffEnv),null);
 assert.equal(deskMember('crm-user',{...handoffEnv,BOTPRESS_DESK_AGENT_MAP:'bad'}),null);
});
test('assignment builds only explicit human enum and closing uses mapped member',()=>{
 assert.deepEqual(buildDeskHandoff(assignTool,'assign',ticketId,'admin_example'),{ticketId,assigneeType:'admin',assigneeId:'admin_example'});
 assert.deepEqual(buildDeskHandoff(closeTool,'close',ticketId,'admin_example'),{ticketId,adminId:'admin_example'});
 const x={...assignTool,inputSchema:{...assignTool.inputSchema,properties:{...assignTool.inputSchema.properties,assigneeType:{type:'string',enum:['bot']}}}};
 assert.throws(()=>buildDeskHandoff(x,'assign',ticketId,'admin_example'),/explicitly advertise/);
 assert.throws(()=>buildDeskHandoff({...closeTool,inputSchema:{...closeTool.inputSchema,required:['ticketId','adminId','reason']}},'close',ticketId,'admin_example'),/unsupported parameters/);
 assert.throws(()=>buildDeskHandoff({...closeTool,annotations:{readOnlyHint:true}},'close',ticketId,'admin_example'),/Unsupported/);
});
function handoffMock(states,tools=[assignTool,closeTool]){
 const base=mock({tools});let reads=0;const calls=[];
 return {calls,fetcher:async(url,opt)=>{
  if(url.includes('/trpc/tickets.get?')){calls.push('get');return json({result:{data:{json:{ticket:{id:ticketId,...states[Math.min(reads++,states.length-1)]}}}}});}
  if(opt.body&&JSON.parse(opt.body).method==='tools/call')calls.push(JSON.parse(opt.body).params);
  return base.fetcher(url,opt);
 }};
}
test('takeover and closure call once then verify actual Desk state',async()=>{
 const human={assigneeType:'admin',assigneeId:'admin_example',category:'open'};
 for(const [action,states,expected] of [['assign',[{assigneeType:'bot',assigneeId:'bot_example',category:'automated'},human],{name:'tickets_assign',arguments:{ticketId,assigneeType:'admin',assigneeId:'admin_example'}}],['close',[human,{category:'closed'}],{name:'tickets_close',arguments:{ticketId,adminId:'admin_example'}}]]){
  const {fetcher,calls}=handoffMock(states);
  const prepared=await prepareDeskHandoff(ticketId,action,'admin_example',handoffEnv,fetcher);
  assert.equal((await invokeDeskHandoff(prepared)).status,'verified');
  assert.deepEqual(calls,['get',expected,'get']);
 }
});
test('another human or ambiguous assignment prevents close and takeover',async()=>{
 for(const action of ['assign','close']){
 const {fetcher,calls}=handoffMock([{assigneeType:'admin',assigneeId:'other',category:'open'}]);
 await assert.rejects(prepareDeskHandoff(ticketId,action,'admin_example',handoffEnv,fetcher),/not verified/);
 assert.deepEqual(calls,['get']);
 }
 assert.equal(deskTicketState({assigneeType:'admin',assigneeId:'a',assignee:{type:'bot',id:'b'}}).assignment,null);
});
test('unknown readback remains uncertain and never repeats mutation',async()=>{
 const {fetcher,calls}=handoffMock([{category:'triage'},{}]);
 const result=await invokeDeskHandoff(await prepareDeskHandoff(ticketId,'assign','admin_example',handoffEnv,fetcher));
 assert.equal(result.status,'unknown');assert.equal(calls.filter(c=>typeof c==='object').length,1);
});
