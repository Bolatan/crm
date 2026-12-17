// Resolve the explicit dispatch choice without sending anything to a provider.
export function dispatchPlan(status,existingSchedule,mode,newSchedule,now=new Date()){
 const time=+now;
 const parse=v=>typeof v==='string'&&v.length?Date.parse(v):NaN;
 if(mode==='due'){
  if(status!=='scheduled')return {error:'Post is no longer scheduled'};
  if(!Number.isFinite(parse(existingSchedule))||parse(existingSchedule)>time)return {error:'Post is not due yet'};
  return {status:'publishing',scheduledAt:existingSchedule,action:'social_claim'};
 }
 if(mode==='legacy'){
  if(status!=='approved')return {error:'A current compliance approval is required'};
  if(Number.isFinite(parse(existingSchedule))&&parse(existingSchedule)>time)return {status:'scheduled',scheduledAt:new Date(parse(existingSchedule)).toISOString(),action:'social_schedule'};
  return {status:'publishing',scheduledAt:existingSchedule||null,action:'social_claim'};
 }
 if(!['approved','scheduled'].includes(status))return {error:'A current compliance approval is required'};
 if(mode==='now')return {status:'publishing',scheduledAt:null,action:'social_claim'};
 if(mode==='schedule'){
  const date=parse(newSchedule);
  if(!Number.isFinite(date)||date<=time)return {error:'Choose a future scheduled date and time'};
  return {status:'scheduled',scheduledAt:new Date(date).toISOString(),action:status==='scheduled'?'social_reschedule':'social_schedule'};
 }
 return {error:'Unknown publishing action'};
}
// A stale worker must not block an independently rescheduled or cancelled post.
export function scheduledSnapshotFilter(row){
 return {_id:row._id,kind:'marketing_item',status:'scheduled',updatedAt:row.updatedAt,'details.socialPublication.scheduledAt':row.details.socialPublication.scheduledAt,'details.socialPublication.publisherId':row.details.socialPublication.publisherId};
}
