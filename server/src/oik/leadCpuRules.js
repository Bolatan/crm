// Durable processing claims prevent duplicate provider requests across fluid instances.
// A timed-out invocation can be reclaimed; an old owner cannot commit afterward.
export const MAX_LEAD_ATTEMPTS=6,LEASE_MS=120000,DAY_MS=86400000;
export const freeLease=(now=new Date())=>({$or:[{processingUntil:null},{processingUntil:{$lte:now}}]});
export function dueLeadReceipts(now=new Date(),{manual=false}={}){
 return {status:{$in:['received','failed']},awaitingFormDiscovery:{$ne:true},$and:[freeLease(now),...(manual?[]:[{deadLetter:{$ne:true},attempts:{$lt:MAX_LEAD_ATTEMPTS},$or:[{nextRetryAt:null},{nextRetryAt:{$lte:now}}]}])]};
}
export function claimLeadReceipt(event,token,now=new Date(),{manual=false}={}){
 return {filter:{_id:event._id,connectorId:event.connectorId,provider:event.provider,externalId:event.externalId,'payload.pageId':event.payload?.pageId,'payload.formId':event.payload?.formId,...dueLeadReceipts(now,{manual})},update:{$set:{processingToken:token,processingUntil:new Date(+now+LEASE_MS),lastAttemptAt:now},$inc:{attempts:1}}};
}
export function leadRetryAt(attempts,code,now=new Date()){
 const base=/rate limit|permission denied|token rejected|not enabled/i.test(code)?30:5;
 return new Date(+now+Math.min(12*60,base*Math.pow(2,Math.max(0,attempts-1)))*60000);
}
export const receiptFailure=(attempts,code,now=new Date())=>({status:'failed',error:code,lastAttemptAt:now,deadLetter:attempts>=MAX_LEAD_ATTEMPTS,nextRetryAt:attempts>=MAX_LEAD_ATTEMPTS?null:leadRetryAt(attempts,code,now)});
export const pageDiscoveryDue=(page,now=new Date())=>!page.lastFormDiscoveryAt||+now-+new Date(page.lastFormDiscoveryAt)>=20*3600000;
export function providerCreatedAt(value,now=new Date()){
 const ts=typeof value==='string'||value instanceof Date?+new Date(value):NaN;
 return Number.isFinite(ts)&&ts>0&&ts<=+now?new Date(ts):null;
}
export function initialScanCoversForm(form,from,until){
 const created=providerCreatedAt(form.providerCreatedAt,until);
 return Boolean(form.autoDiscoveredAt&&created&&+created>=+from&&+created<+until);
}
// Stable oldest-first historical time windows (Meta supports GREATER_THAN/LESS_THAN).
// Store timestamps, never opaque provider paging cursors or credential-bearing URLs.
export function historicalWindow(form,now=new Date()){
 const end=form.recoveryRangeEnd?new Date(form.recoveryRangeEnd):new Date(Math.floor(+now/1000)*1000);
 const start=form.recoveryCursorAt?new Date(form.recoveryCursorAt):new Date(+end-90*DAY_MS);
 const span=Math.max(3600000,Math.min(30*DAY_MS,form.recoveryWindowMs||30*DAY_MS));
 return {since:start,until:new Date(Math.min(+start+span,+end)),end,span};
}
export function reduceWindow(span){return Math.max(3600000,Math.floor(span/2/1000)*1000);}
export function historyProgress(window,version,now=new Date()){
 const finished=+window.until>=+window.end;
 return {recoveryCursorAt:window.until,recoveryRangeEnd:window.end,recoveryWindowMs:window.span,recoveryAttemptState:finished?'complete':'pending',recoveryLastError:null,...(finished?{recoveryBackfillVersion:version,recoveryBackfillAt:now}:{})};
}
export function incrementalWindow(since,now,span=3*DAY_MS){
 const end=new Date(Math.floor(+now/1000)*1000);
 return {since,until:new Date(Math.min(+end,+since+Math.max(3600000,Math.min(3*DAY_MS,span||3*DAY_MS))))};
}
export function metaTimeFilters(since,until){
 const filters=[];
 if(since&&Number.isFinite(+new Date(since)))filters.push({field:'time_created',operator:'GREATER_THAN',value:Math.floor(+new Date(since)/1000)-1});
 if(until&&Number.isFinite(+new Date(until)))filters.push({field:'time_created',operator:'LESS_THAN',value:Math.floor(+new Date(until)/1000)});
 return filters;
}
export function narrowMetaFieldError(status,body){
 const error=body?.error;
 return status===400&&Number(error?.code)===100&&/non.?existing field|unknown field|invalid field|field .*does not exist|cannot query field|unsupported field|field .*not supported/i.test(String(error?.message||''));
}
