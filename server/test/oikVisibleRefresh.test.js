import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createVisibleRefresh,OIK_REFRESH_MS} from '../../lib/oik-visible-refresh.mjs';

function harness({visible=true,initial=true}={}){
 let next=0,requests=[],states=[],pending=new Map(),resolvers=[];
 const scheduler=createVisibleRefresh({
  intervalMs:OIK_REFRESH_MS.leads,initial,isVisible:()=>visible,
  schedule:(fn,delay)=>{const id=++next;pending.set(id,{fn,delay});return id;},
  cancel:id=>pending.delete(id),
  load:(manual,isCurrent)=>new Promise(resolve=>{requests.push({manual,isCurrent});resolvers.push(resolve);}),
  onRefreshing:value=>states.push(value),
 });
 return {scheduler,requests,states,pending,visible(value){visible=value;scheduler.visibilityChanged();},
  fire(){const [id,task]=pending.entries().next().value;pending.delete(id);task.fn();},
  async finish(){resolvers.shift()();await Promise.resolve();},
 };
}
test('recommended intervals: leads 60 seconds, dashboard and diagnostics 5 minutes',()=>{
 assert.deepEqual(OIK_REFRESH_MS,{leads:60000,dashboard:300000,social:300000});
});
test('manual and scheduled refresh share one in-flight request and reset the next interval',async()=>{
 const h=harness({initial:false});assert.equal(h.requests.length,0);assert.equal([...h.pending.values()][0].delay,60000);
 h.scheduler.refreshNow();h.scheduler.refreshNow();assert.equal(h.requests.length,1);assert.equal(h.requests[0].manual,true);assert.equal(h.pending.size,0);
 await h.finish();assert.deepEqual(h.states,[true,false]);assert.equal(h.pending.size,1);
 h.fire();assert.equal(h.requests.length,2);assert.equal(h.requests[1].manual,false);
 h.scheduler.refreshNow();assert.equal(h.requests.length,2);
 await h.finish();assert.equal(h.pending.size,1);h.scheduler.stop();assert.equal(h.pending.size,0);
});
test('hidden tabs do not poll, visibility resumes immediately, and stopping invalidates stale responses',async()=>{
 const h=harness({visible:false});assert.equal(h.requests.length,0);assert.equal(h.pending.size,0);
 h.scheduler.refreshNow();assert.equal(h.requests.length,0);
 h.visible(true);assert.equal(h.requests.length,1);h.visible(false);await h.finish();assert.equal(h.pending.size,0);
 h.visible(true);assert.equal(h.requests.length,2);assert.equal(h.requests[1].isCurrent(),true);h.scheduler.stop();assert.equal(h.requests[1].isCurrent(),false);
 await h.finish();assert.equal(h.pending.size,0);h.scheduler.refreshNow();assert.equal(h.requests.length,2);
});
