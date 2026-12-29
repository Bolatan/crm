// UTC+01:00 is constant for Africa/Lagos. This window is independent of the host timezone.
export function watDayStart(now=new Date()){
 const ms=+now+3600000;
 return new Date(Math.floor(ms/86400000)*86400000-3600000);
}
export function leadSyncSince(form,{days=0,today=false,now=new Date()}={}){
 return today?watDayStart(now):days?new Date(+now-days*86400000):form.lastSyncedAt?new Date(+new Date(form.lastSyncedAt)-5*60000):form.autoDiscoveredAt&&form.initialSyncFrom?new Date(form.initialSyncFrom):new Date(+now-86400000);
}
// A soft start deadline: await every started task, never detach work from a
// serverless invocation. Unstarted events have already been durably stored.
export async function processLeadBatch(events,process,{deadline=Date.now()+10000,concurrency=3,clock=Date.now}={}){
 const counts={created:0,duplicate:0,failed:0,queued:0};
 let cursor=0;
 const worker=async()=>{
  while(cursor<events.length&&clock()<deadline){
   const event=events[cursor++];
   try{
    const outcome=await process(event);
    counts[['created','duplicate','failed'].includes(outcome)?outcome:'queued']++;
   }catch{counts.queued++;}
  }
 };
 await Promise.all(Array.from({length:Math.min(Math.max(1,concurrency),events.length)},()=>worker()));
 counts.queued+=events.length-cursor;
 return counts;
}
export function metaWebhookEvents(body){
 return (Array.isArray(body?.entry)?body.entry:[]).flatMap(entry=>(Array.isArray(entry?.changes)?entry.changes:[]).filter(change=>change?.field==='leadgen'&&change.value?.leadgen_id).map(change=>{
  const value=change.value;
  // The signed entry identifies the page even when the value omits page_id.
  const pageId=value.page_id?String(value.page_id):entry.id?String(entry.id):null;
  if(entry.id&&value.page_id&&String(entry.id)!==String(value.page_id))return null;
  return {externalId:String(value.leadgen_id),formId:value.form_id?String(value.form_id):null,pageId,payload:value};
 }).filter(Boolean));
}
