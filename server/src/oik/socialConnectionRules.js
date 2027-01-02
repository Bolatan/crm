import {createHash} from 'node:crypto';
import {providerCreatedAt} from './leadCpuRules.js';
import {recoveryStatus} from './socialLeadRules.js';
export const SOCIAL_PLATFORMS=['facebook','instagram','linkedin','tiktok','whatsapp'];
export const channelSettings=(value={})=>Object.fromEntries(SOCIAL_PLATFORMS.map(name=>[name,value?.[name]!==false]));
export const enabledDestinations=(choices,settings)=>choices.filter(d=>channelSettings(settings)[d.platform]===true);
export const PROVIDERS=['meta','linkedin','tiktok','tiktok-content'];
export const REDIRECT_ENV={meta:'META_OAUTH_REDIRECT_URI',linkedin:'LINKEDIN_REDIRECT_URI',tiktok:'TIKTOK_REDIRECT_URI','tiktok-content':'TIKTOK_CONTENT_REDIRECT_URI'};
export const CALLBACK_PAGE='/oik/social-connections';
export const stateKey=state=>'social-oauth:'+createHash('sha256').update(state).digest('hex');
export function oauthStateFilter(state,provider,user,now=new Date()){
 return {key:stateKey(state),'value.provider':provider,'value.userId':user.id,'value.sid':user.sid,'value.expiresAt':{$gt:now.toISOString()}};
}
export function validCallback(value,provider,host){
 try{
  const url=new URL(value);
  return url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&url.host===host&&
   ['/backend/v1/connectors/','/backend/v1/oik/social-connections/','/v1/connectors/'].some(base=>url.pathname===base+provider+'/oauth/callback');
 }catch{return false;}
}
export function publicConnector(c,now=Date.now()){
 const expires=c.tokenExpiresAt?new Date(c.tokenExpiresAt):null;
 const status=expires&&+expires<=now&&['connected','expiring'].includes(c.status)?'expired':c.status;
 return {id:String(c._id),provider:c.provider,name:c.accountName||c.name,accountId:c.accountId,status,tokenExpiresAt:expires,scopes:c.scopes||[],
  hasRefreshToken:!!c.refreshToken,hasAccessToken:!!c.accessToken,webhookStatus:c.webhookStatus,lastPollAt:c.lastPollAt,lastWebhookAt:c.lastWebhookAt||null,lastUnmatchedWebhookAt:c.lastUnmatchedWebhookAt||null,
  authorUrn:c.provider==='linkedin'?c.config?.marketing?.authorUrn||'':'',
  phoneNumberId:c.provider==='meta'?c.config?.phoneNumberId||'':'',whatsappBusinessAccountId:c.provider==='meta'?c.config?.whatsappBusinessAccountId||'':'',
  pages:(c.pages||[]).map(p=>({id:p.pageId,name:p.pageName,enabled:p.enabled,instagramAccountId:p.instagramAccountId,instagramUsername:p.instagramUsername,hasPageToken:!!p.pageAccessToken,subscribedWebhook:p.subscribedWebhook,autoImportNewLeadForms:p.autoImportNewLeadForms!==false,lastFormDiscoveryAt:p.lastFormDiscoveryAt||null,lastFormDiscoveryError:p.lastFormDiscoveryError||null,webhookError:p.webhookError?true:false,forms:(p.forms||[]).map(f=>({id:f.formId,name:f.formName,enabled:f.enabled,autoDiscoveredAt:f.autoDiscoveredAt||null,lastSyncedAt:f.lastSyncedAt,lastAttemptAt:f.lastAttemptAt||null,lastSyncError:f.lastSyncError||null,lastBackfillAt:f.lastBackfillAt,...(c.provider==='meta'?{...recoveryStatus(c,p,f,new Date(now)),recoveryBackfillAttemptAt:f.recoveryBackfillAttemptAt,recoveryBackfillAt:f.recoveryBackfillAt,recoveryCursorAt:f.recoveryCursorAt||null,recoveryRangeEnd:f.recoveryRangeEnd||null,recoveryInterestsRestored:f.recoveryInterestsRestored||0}:{})}))}))};
}
export function mergeDiscoveredPages(previous=[],discovered=[],encrypt,{meta=false,now=new Date()}={}){
 const old=new Map(previous.map(p=>[String(p.pageId),p]));
 return discovered.map(p=>{
  const prior=old.get(String(p.pageId));const oldForms=new Map((prior?.forms||[]).map(f=>[String(f.formId),f]));
  return {...p,enabled:prior?.enabled??p.enabled??true,pageAccessToken:p.pageAccessToken?encrypt(p.pageAccessToken):null,
   subscribedWebhook:prior?.subscribedWebhook??false,autoImportNewLeadForms:prior?.autoImportNewLeadForms??true,lastFormDiscoveryAt:prior?.lastFormDiscoveryAt??null,lastFormDiscoveryError:prior?.lastFormDiscoveryError??null,discoveryLeaseToken:prior?.discoveryLeaseToken??null,discoveryLeaseUntil:prior?.discoveryLeaseUntil??null,webhookSubscriptionId:prior?.webhookSubscriptionId??null,webhookError:prior?.webhookError??null,
   forms:[...(p.forms||[]).map(f=>{const prev=oldForms.get(String(f.formId));const allowNew=!meta||((!f.status||f.status==='ACTIVE')&&prior?.autoImportNewLeadForms!==false&&f.enabled!==false);const added=meta&&Boolean(prior)&&!prev&&prior.enabled!==false&&allowNew;return {...f,enabled:prev?.enabled??(allowNew&&(f.enabled??true)),mappingId:prev?.mappingId??null,autoDiscoveredAt:prev?.autoDiscoveredAt??(added?now:null),initialSyncFrom:prev?.initialSyncFrom??(added?new Date(+now-72*3600000):null),providerCreatedAt:providerCreatedAt(f.providerCreatedAt,now)||prev?.providerCreatedAt||null,syncLeaseToken:prev?.syncLeaseToken??null,syncLeaseUntil:prev?.syncLeaseUntil??null,incrementalWindowMs:prev?.incrementalWindowMs??null,recoveryCursorAt:prev?.recoveryCursorAt??null,recoveryRangeEnd:prev?.recoveryRangeEnd??null,recoveryWindowMs:prev?.recoveryWindowMs??null,lastSyncedAt:prev?.lastSyncedAt??null,lastAttemptAt:prev?.lastAttemptAt??null,lastSyncError:prev?.lastSyncError??null,lastBackfillAt:prev?.lastBackfillAt??null,recoveryBackfillVersion:prev?.recoveryBackfillVersion??0,recoveryBackfillAttemptAt:prev?.recoveryBackfillAttemptAt??null,recoveryAttemptCount:prev?.recoveryAttemptCount??0,recoveryAttemptState:prev?.recoveryAttemptState??null,recoveryLastError:prev?.recoveryLastError??null,recoveryBackfillAt:prev?.recoveryBackfillAt??null,recoveryInterestsRestored:prev?.recoveryInterestsRestored??0};}),...(prior?.forms||[]).filter(f=>f.enabled===false&&!(p.forms||[]).some(found=>String(found.formId)===String(f.formId)))]};
 });
}

