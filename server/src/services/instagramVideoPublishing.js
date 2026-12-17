// Meta container status must be FINISHED before publishing a video.
// Reuse the same container, never create a second container on continuation.
const validId=id=>typeof id==='string'&&/^\d{1,40}$/.test(id);
export async function instagramVideo({graphVersion,accountId,token,mediaUrl,caption,containerId},fetcher=fetch){
 if(!validId(accountId)||!token||!/^v\d+\.\d+$/.test(graphVersion))throw Error('Invalid Instagram destination');
 const base='https://graph.facebook.com/'+graphVersion+'/';
 const request=async(path,body)=>{
  const res=await fetcher(base+path,{...(body?{method:'POST',body:new URLSearchParams(body)}:{}),headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(10000)});
  const result=await res.json();if(!res.ok)throw Error('Instagram request not confirmed');return result;
 };
 if(!containerId){
  const result=await request(accountId+'/media',{video_url:mediaUrl,media_type:'REELS',caption});
  if(!validId(result.id))throw Error('Container creation not confirmed');
  return {containerId:result.id,status:'processing'};
 }
 if(!validId(containerId))throw Error('Invalid Instagram container');
 const result=await request(containerId+'?fields=status_code');
 if(result.status_code==='IN_PROGRESS')return {containerId,status:'processing'};
 if(result.status_code==='PUBLISHED')return {containerId,status:'published'};
 if(['ERROR','EXPIRED'].includes(result.status_code))return {containerId,status:'failed',providerStatus:result.status_code};
 if(result.status_code!=='FINISHED')throw Error('Unknown container status');
 const published=await request(accountId+'/media_publish',{creation_id:containerId});
 if(!validId(published.id))throw Error('Instagram publication not confirmed');
 return {containerId,id:published.id,status:'published'};
}
export function instagramContinuation(status,channel,mediaType,result,completedAt,now=Date.now()){
 if(status!=='processing'||channel!=='instagram'||mediaType!=='video'||!validId(result?.containerId))return 'Only an Instagram video awaiting processing can be completed';
 const checked=Date.parse(completedAt);
 if(!Number.isFinite(checked)||now-checked<60000)return 'Wait at least one minute before checking Instagram again';
 return null;
}
