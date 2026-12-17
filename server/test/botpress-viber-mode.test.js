import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chatProvider,historyParams,nativeSyncEnabled} from '../src/services/botpressChatUtils.js';
test('Viber is default and Chat API requires explicit selection',()=>{
 assert.equal(chatProvider({}),'viber');
 assert.equal(chatProvider({BOTPRESS_CHAT_WEBHOOK_ID:'old'}),'viber');
 assert.equal(chatProvider({BOTPRESS_CHAT_PROVIDER:'chat-api'}),'chat-api');
});
test('native sync is opt-in and requires Runtime credentials',()=>{
 const env={BOTPRESS_BOT_ID:'bot',BOTPRESS_API_TOKEN:'pat',BOTPRESS_NATIVE_SYNC_ENABLED:'true'};
 assert.equal(nativeSyncEnabled(env),true);
 assert.equal(nativeSyncEnabled({...env,BOTPRESS_CHAT_PROVIDER:'chat-api'}),false);
 assert.equal(nativeSyncEnabled({...env,BOTPRESS_API_TOKEN:''}),false);
 assert.equal(nativeSyncEnabled({...env,BOTPRESS_NATIVE_SYNC_ENABLED:'false'}),false);
});
test('only documented Runtime list filters and pagination',()=>{
 assert.deepEqual(historyParams(undefined,{}),{integrationName:'webchat',sortField:'updatedAt',sortDirection:'desc'});
 assert.deepEqual(historyParams('next',{BOTPRESS_HISTORY_INTEGRATION:'verified'}),{integrationName:'verified',sortField:'updatedAt',sortDirection:'desc',nextToken:'next'});
});
