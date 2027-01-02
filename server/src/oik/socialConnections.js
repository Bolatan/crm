import {Router} from 'express';
import {randomBytes} from 'node:crypto';
import {z} from 'zod';
import Connector from '../models/Connector.js';
import WebhookEvent from '../models/WebhookEvent.js';
import {getConnectorAdapter} from '../connectors/registry.js';
import {encryptSecret,decryptSecret} from '../services/crypto.js';
import {runInTransaction} from '../services/tx.js';
import {OikConfig,audit} from './models.js';
import {hardRole,fail,idValid} from './access.js';
import {LEAD_PROVIDERS,usableConnection,selectedLeadForm,providerId,needsMetaInterestRecovery,recoveryFailureReason} from './socialLeadRules.js';
import {syncLeadForm,retrySocialLeadQueue,releaseDiscoveredLeadReceipts,syncNewlyDiscoveredForms} from './socialLeadIntake.js';
import {PROVIDERS,REDIRECT_ENV,CALLBACK_PAGE,stateKey,oauthStateFilter,validCallback,publicConnector,mergeDiscoveredPages,SOCIAL_PLATFORMS,channelSettings} from './socialConnectionRules.js';

const router=Router();
const atomic=async fn=>{let value;await runInTransaction(async session=>{value=await fn(session);});return value;};
const adapterFor=provider=>getConnectorAdapter(provider);
const configReady=provider=>provider==='tiktok-content'?!!(process.env.TIKTOK_CONTENT_CLIENT_KEY&&process.env.TIKTOK_CONTENT_CLIENT_SECRET&&process.env.TIKTOK_CONTENT_REDIRECT_URI):!!adapterFor(provider)?.oauthConfigured();
const encrypt=value=>{
 if((process.env.CONNECTOR_ENCRYPTION_KEY||process.env.JWT_SECRET||'').length<16)fail(503,'Server connector encryption key is not configured');
 const encrypted=encryptSecret(value);if(value&&!encrypted?.startsWith('enc:'))fail(503,'Server connector encryption unavailable');return encrypted;
};
const callbackUri=provider=>process.env[REDIRECT_ENV[provider]];
const admin=req=>{hardRole(req,'admin');if(!req.user.sid)fail(403,'MFA session required');};
const statusLink=(res,status,provider)=>res.redirect(CALLBACK_PAGE+'?'+new URLSearchParams({status,provider}).toString());
const getConnector=async id=>{
 if(!idValid(id))fail(400,'Invalid connector reference');
 const c=await Connector.findOne({_id:id,provider:{$in:PROVIDERS}});
 if(!c)fail(404,'Social connector not found');
 return c;
};
const lockProvider=async(provider,session)=>OikConfig.updateOne({key:'social-connector-lock:'+provider},{$inc:{'value.revision':1}},{upsert:true,session});
async function tikTokToken(params){
 const response=await fetch('https://open.tiktokapis.com/v2/oauth/token/',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_key:process.env.TIKTOK_CONTENT_CLIENT_KEY,client_secret:process.env.TIKTOK_CONTENT_CLIENT_SECRET,...params}),signal:AbortSignal.timeout(10000)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||!data.access_token||!data.open_id||!Number.isFinite(Number(data.expires_in))||Number(data.expires_in)<=0)fail(502,'TikTok token request failed');
 const scopes=String(data.scope||'').split(',').map(x=>x.trim()).filter(Boolean);
 if(!scopes.includes('video.publish'))fail(422,'TikTok did not grant video.publish permission');
 return {accountId:String(data.open_id),accountName:'TikTok Content account '+String(data.open_id).slice(-8),accessToken:data.access_token,refreshToken:data.refresh_token||null,expiresAt:new Date(Date.now()+Number(data.expires_in)*1000),scopes,config:{refreshExpiresAt:data.refresh_expires_in?new Date(Date.now()+Number(data.refresh_expires_in)*1000).toISOString():null}};
}
function authUrl(provider,state,redirectUri){
 if(provider!=='tiktok-content')return adapterFor(provider).getOAuthUrl({state,redirectUri});
 const url=new URL('https://www.tiktok.com/v2/auth/authorize/');
 url.search=new URLSearchParams({client_key:process.env.TIKTOK_CONTENT_CLIENT_KEY,response_type:'code',scope:'user.info.basic,video.publish',state,redirect_uri:redirectUri}).toString();return url.toString();
}
router.use((req,_res,next)=>{admin(req);next();});
async function registerLeadSubscriptions(c,req){
 if(!usableConnection(c))fail(422,'Reconnect the lead advertising account first');
 const results=[];const started=Date.now();
 const pages=c.pages.filter(p=>p.enabled&&(p.forms.some(f=>f.enabled)||c.provider==='meta'&&p.pageAccessToken&&p.autoImportNewLeadForms!==false)).sort((a,b)=>Number(a.subscribedWebhook)-Number(b.subscribedWebhook));
 for(const page of pages){if(results.length>=6||Date.now()-started>12000)break;
  let result;try{result=await adapterFor(c.provider).subscribePageOrForm({pageId:page.pageId,pageAccessToken:page.pageAccessToken,accessToken:c.accessToken,connector:c,leadOnly:true});}catch{result={subscribed:false};}
  results.push({pageId:page.pageId,subscribed:result.subscribed===true,subscriptionId:result.subscriptionId||null});
 }
 await atomic(async session=>{
  await lockProvider(c.provider,session);
  const current=await Connector.findOne({_id:c.id,accessToken:c.accessToken,status:{$in:['connected','expiring']}}).session(session);if(!current)fail(409,'Connection changed; reload account');
  for(const result of results){const page=current.pages.find(p=>p.pageId===result.pageId);if(!page)continue;page.subscribedWebhook=result.subscribed;page.webhookSubscriptionId=result.subscriptionId;page.webhookError=result.subscribed?null:'Provider did not confirm subscription; check permissions and webhook settings';}
  const eligible=current.pages.filter(p=>p.enabled&&(p.forms.some(f=>f.enabled)||current.provider==='meta'&&p.pageAccessToken&&p.autoImportNewLeadForms!==false));current.webhookStatus=eligible.length&&eligible.every(p=>p.subscribedWebhook)?'active':results.some(r=>!r.subscribed)?'error':'pending';await current.save({session});
  await audit(req,'social_lead_webhook_registration','social_connections',current.id,{after:{provider:c.provider,subscribed:results.filter(r=>r.subscribed).length,failed:results.filter(r=>!r.subscribed).length}},session);
 });
 return {subscribed:results.filter(r=>r.subscribed).length,failed:results.filter(r=>!r.subscribed).length,remaining:Math.max(0,pages.length-results.length)};
}
router.post('/:id/lead-discover',async(req,res)=>{
 const c=await getConnector(req.params.id);if(!usableConnection(c))fail(422,'Reconnect the lead advertising account first');
 let pages;try{pages=await adapterFor(c.provider).discoverAssets({accessToken:c.accessToken,strictPageToken:true,strictLeadForms:true,connector:c});}catch{fail(502,'Provider asset discovery failed; verify lead-access permissions');}
 await atomic(async session=>{
  await lockProvider(c.provider,session);
  const current=await Connector.findOne({_id:c.id,accessToken:c.accessToken,status:{$in:['connected','expiring']}}).session(session);if(!current)fail(409,'Connection changed; reload account');
  current.pages=mergeDiscoveredPages(current.pages.map(p=>p.toObject()),pages,encrypt,{meta:c.provider==='meta'});await current.save({session});
  await audit(req,'social_lead_discovery','social_connections',c.id,{after:{pages:pages.length}},session);
 });
 const current=await getConnector(c.id);const released=await releaseDiscoveredLeadReceipts(current);
 const sync=current.provider==='meta'?await syncNewlyDiscoveredForms([current],new Date(),{limit:6}):null;
 res.json({ok:true,released,sync});
});
router.patch('/:id/lead-form',async(req,res)=>{
 const c=await getConnector(req.params.id);const {pageId,formId,enabled}=z.object({pageId:z.string(),formId:z.string(),enabled:z.boolean()}).strict().parse(req.body);
 if(!LEAD_PROVIDERS.includes(c.provider)||!providerId(pageId)||!providerId(formId))fail(422,'Unknown lead form');
 await atomic(async session=>{
  await lockProvider(c.provider,session);
  const current=await Connector.findById(c.id).session(session),form=current?.pages.find(p=>p.pageId===pageId)?.forms.find(f=>f.formId===formId);if(!form)fail(404,'Form not discovered');
  form.enabled=enabled;await current.save({session});await audit(req,'social_lead_form_settings','social_connections',c.id,{after:{pageId,formId,enabled}},session);
 });if(enabled)await releaseDiscoveredLeadReceipts(await getConnector(c.id));res.json({ok:true});
});
router.post('/:id/lead-register',async(req,res)=>res.json(await registerLeadSubscriptions(await getConnector(req.params.id),req)));
router.get('/:id/lead-webhook-check',async(req,res)=>{
 const c=await getConnector(req.params.id);
 if(c.provider!=='meta'||!usableConnection(c))fail(422,'Select an active Meta connection');
 const origins=[];
 for(const raw of ['https://'+req.get('host'),process.env.META_OAUTH_REDIRECT_URI]){
  try{const url=new URL(raw);if(url.protocol==='https:'&&!url.username&&!url.password)origins.push(url.origin);}catch{}
 }
 const adapter=adapterFor('meta'),pages=c.pages.filter(p=>p.enabled&&p.pageAccessToken);
 const [app,checked]=await Promise.all([adapter.checkLeadWebhookApp(origins),Promise.all(pages.slice(0,6).map(async p=>({pageId:p.pageId,state:await adapter.checkLeadWebhookPage(p)})))]);
 res.json({app,pages:checked,remaining:Math.max(0,pages.length-checked.length),expectedCallback:origins[0]?origins[0]+'/backend/webhooks/meta':null});
});
router.post('/:id/lead-sync',async(req,res)=>{
 const c=await getConnector(req.params.id);const {pageId,formId,days,today,recoveryOnly}=z.object({pageId:z.string(),formId:z.string(),days:z.number().int().min(0).max(90).default(0),today:z.boolean().default(false),recoveryOnly:z.boolean().default(false)}).strict().parse(req.body);
 if(today&&(days||recoveryOnly))fail(422,'Today recovery cannot be combined with historical backfill');
 const binding=selectedLeadForm(c,pageId,formId);if(!binding)fail(422,'Select an enabled discovered form on an active connection');
 if(recoveryOnly&&(days!==90||!needsMetaInterestRecovery(c,binding.form)))return res.json({skipped:true});
 let result;try{result=await syncLeadForm(c,pageId,formId,{days,today,manual:true});}catch(error){fail(502,c.provider==='meta'?recoveryFailureReason(error):'Provider lead retrieval failed; verify account permissions');}
 await audit(req,'social_lead_sync','social_connections',c.id,{after:{pageId,formId,days,today,...result}});res.json(result);
});
router.post('/:id/lead-retry',async(req,res)=>{
 const c=await getConnector(req.params.id);if(!usableConnection(c))fail(422,'Reconnect the lead advertising account first');
 const result=await retrySocialLeadQueue(c);await audit(req,'social_lead_queue_retry','social_connections',c.id,{after:result});res.json(result);
});
export async function getSocialChannelSettings(session=null){const config=await OikConfig.findOne({key:'social-channel-settings'}).session(session).lean();return channelSettings(config?.value);}
router.get('/',async(req,res)=>{
 const rows=await Connector.find({provider:{$in:PROVIDERS}}).sort({updatedAt:-1});
 const now=new Date(),retryable={$and:[{$ne:['$awaitingFormDiscovery',true]},{$ne:['$deadLetter',true]},{$lt:[{$ifNull:['$attempts',0]},6]}]},due={$and:[retryable,{$or:[{$eq:[{$ifNull:['$nextRetryAt',null]},null]},{$lte:['$nextRetryAt',now]}]},{$or:[{$eq:[{$ifNull:['$processingUntil',null]},null]},{$lte:['$processingUntil',now]}]}]};
 const queue=await WebhookEvent.aggregate([{$match:{connectorId:{$in:rows.map(c=>c._id)},externalId:/^oik:/,status:{$in:['received','failed']}}},{$group:{_id:'$connectorId',pending:{$sum:{$cond:[retryable,1,0]}},due:{$sum:{$cond:[due,1,0]}},held:{$sum:{$cond:[{$eq:['$awaitingFormDiscovery',true]},1,0]}},failed:{$sum:{$cond:[{$eq:['$status','failed']},1,0]}},deadLetter:{$sum:{$cond:[{$or:[{$eq:['$deadLetter',true]},{$gte:[{$ifNull:['$attempts',0]},6]}]},1,0]}},nextRetryAt:{$min:{$cond:[{$and:[retryable,{$gt:['$nextRetryAt',now]}]},'$nextRetryAt',null]}}}}]);
 const queueByConnector=new Map(queue.map(q=>[String(q._id),{pending:q.pending,due:q.due,held:q.held,failed:q.failed,deadLetter:q.deadLetter,nextRetryAt:q.nextRetryAt}]));
 res.json({channels:await getSocialChannelSettings(),connectors:rows.map(c=>({...publicConnector(c),leadQueue:queueByConnector.get(String(c._id))||{pending:0,due:0,held:0,failed:0,deadLetter:0,nextRetryAt:null}})),providers:PROVIDERS.map(provider=>({
  provider,configured:configReady(provider),callbackValid:validCallback(callbackUri(provider),provider,req.get('host')),redirectUri:validCallback(callbackUri(provider),provider,req.get('host'))?callbackUri(provider):null,redirectEnv:REDIRECT_ENV[provider]
 })),environment:{tiktokContentToken:!!process.env.TIKTOK_CONTENT_ACCESS_TOKEN,whatsappToken:!!process.env.WHATSAPP_ACCESS_TOKEN,whatsappPhone:process.env.WHATSAPP_PHONE_NUMBER_ID||null,whatsappBusinessAccountId:process.env.WHATSAPP_BUSINESS_ACCOUNT_ID||null,linkedinAuthor:process.env.LINKEDIN_AUTHOR_URN||null}});
});
router.patch('/channels/:channel',async(req,res)=>{
 const channel=req.params.channel;if(!SOCIAL_PLATFORMS.includes(channel))fail(400,'Unknown social publishing channel');
 const {enabled}=z.object({enabled:z.boolean()}).strict().parse(req.body);
 const channels=await atomic(async session=>{
  await lockProvider('channel-settings',session);
  const before=await getSocialChannelSettings(session);
  const after={...before,[channel]:enabled};
  await OikConfig.updateOne({key:'social-channel-settings'},{$set:{value:after}},{upsert:true,session});
  await audit(req,'social_channel_settings','social_connections',null,{before:{channel,enabled:before[channel]},after:{channel,enabled}},session);
  return after;
 });
 res.json({channels});
});
router.post('/:provider/oauth/start',async(req,res)=>{
 const provider=req.params.provider;
 if(!PROVIDERS.includes(provider)||!configReady(provider))fail(422,'Provider OAuth app settings are not configured');
 const redirectUri=callbackUri(provider);
 if(!validCallback(redirectUri,provider,req.get('host')))fail(422,'Configure an HTTPS callback on this CRM host, using the supported callback path');
 const {connectorId}=z.object({connectorId:z.string().optional()}).strict().parse(req.body||{});
 if(connectorId){const c=await getConnector(connectorId);if(c.provider!==provider)fail(422,'Connector provider mismatch');}
 encrypt('encryption-check');
 const state=randomBytes(32).toString('base64url'),expiresAt=new Date(Date.now()+10*60*1000).toISOString();
 const url=authUrl(provider,state,redirectUri);
 await OikConfig.deleteMany({key:/^social-oauth:/,'value.expiresAt':{$lt:new Date().toISOString()}});
 await atomic(async session=>{
  await OikConfig.create([{key:stateKey(state),value:{provider,userId:req.user.id,sid:req.user.sid,connectorId:connectorId||null,redirectUri,expiresAt}}],{session});
  await audit(req,'social_oauth_start','social_connections',connectorId||null,{after:{provider}},session);
 });
 res.json({url});
});
export async function controlledOAuthCallback(req,res){
 admin(req);res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
 const provider=req.params.provider,state=req.query.state;
 if(!PROVIDERS.includes(provider)||typeof state!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(state))fail(401,'Invalid OAuth state; restart from Social Connections');
 // One-time state belongs to the same provider, live MFA session and administrator.
 const ticket=await OikConfig.findOneAndDelete(oauthStateFilter(state,provider,req.user));
 if(!ticket)fail(401,'Expired, used or mismatched OAuth state; restart from Social Connections');
 const v=ticket.value;
 const code=req.query.code||(provider==='tiktok'?req.query.auth_code:undefined);
 if(req.query.error||typeof code!=='string'||!code){await audit(req,'social_oauth_denied','social_connections',v.connectorId,{result:'blocked',reason:'Provider authorization cancelled or denied'});return statusLink(res,'denied',provider);}
 try{
  if(v.redirectUri!==callbackUri(provider)||!validCallback(v.redirectUri,provider,req.get('host')))fail(409,'OAuth callback configuration changed');
  const exchange=provider==='tiktok-content'?await tikTokToken({grant_type:'authorization_code',code,redirect_uri:v.redirectUri}):await adapterFor(provider).exchangeOAuthCode({code,redirectUri:v.redirectUri});
  if(!exchange.accountId||!exchange.accessToken)fail(422,'Provider did not return an identifiable account');
  const token=encrypt(exchange.accessToken);
  let pages=null;
  if(provider!=='tiktok-content'){
   try{pages=await adapterFor(provider).discoverAssets({accessToken:token,strictPageToken:true,connector:{accountId:exchange.accountId,config:exchange.config}});}catch{if(provider!=='linkedin')fail(502,'Unable to discover authorized assets');}
  }
  let connectedId;
  await atomic(async session=>{
   await lockProvider(provider,session);
   let old=v.connectorId?await Connector.findOne({_id:v.connectorId,provider}).session(session):await Connector.findOne({provider,accountId:exchange.accountId}).sort({updatedAt:-1}).session(session);
   if(v.connectorId&&(!old||String(old.accountId)!==String(exchange.accountId)))fail(409,'Reconnect must authorize the same account; use Connect for a different account');
   // LinkedIn adapter identifies an ads connection generically; require overlapping
   // verified sponsored accounts when reconnecting an existing account with assets.
   if(provider==='linkedin'&&old?.pages?.length&&(!pages||!pages.some(p=>old.pages.some(prior=>prior.pageId===p.pageId))))fail(409,'Could not confirm the existing LinkedIn advertiser account');
   if(!old)old=new Connector({provider,createdBy:req.user.id});
   old.name=exchange.accountName||provider;old.accountName=exchange.accountName||provider;old.accountId=exchange.accountId;
   old.accessToken=token;old.refreshToken=exchange.refreshToken?encrypt(exchange.refreshToken):null;old.tokenExpiresAt=exchange.expiresAt||null;
   old.scopes=exchange.scopes||[];old.status='connected';
   old.config={...(old.config||{}),...(exchange.config||{})};old.markModified('config');
   if(pages)old.pages=mergeDiscoveredPages((old.pages||[]).map(p=>p.toObject()),pages,encrypt,{meta:old.provider==='meta'});
   if(old.isNew)old.webhookStatus='pending';
   await old.save({session});connectedId=old.id;
   await audit(req,'social_oauth_connected','social_connections',old.id,{after:{provider,accountId:old.accountId,assets:old.pages.length}},session);
  });
  if(LEAD_PROVIDERS.includes(provider)&&connectedId){try{await registerLeadSubscriptions(await getConnector(connectedId),req);}catch{/* OAuth remains connected; registration can be retried in Social Connections. */}}
  return statusLink(res,'connected',provider);
 }catch(e){
  await audit(req,'social_oauth_failed','social_connections',v.connectorId,{result:'blocked',reason:e.status&&e.status<500?'Account or configuration verification failed':'Provider exchange or asset discovery failed'});
  return statusLink(res,'failed',provider);
 }
}
router.get('/:provider/oauth/callback',controlledOAuthCallback);
router.patch('/:id/settings',async(req,res)=>{
 const p=z.object({authorUrn:z.string().regex(/^urn:li:(person|organization):[A-Za-z0-9_-]+$/).or(z.literal('')).optional(),phoneNumberId:z.string().regex(/^\d{1,64}$/).or(z.literal('')).optional(),whatsappBusinessAccountId:z.string().regex(/^\d{1,64}$/).or(z.literal('')).optional(),pageId:z.string().optional(),enabled:z.boolean().optional(),autoImportNewLeadForms:z.boolean().optional()}).strict().parse(req.body);
 const row=await getConnector(req.params.id);
 const updated=await atomic(async session=>{
  await lockProvider(row.provider,session);
  const c=await Connector.findById(row.id).session(session);if(!c)fail(404,'Connector not found');
  if(p.authorUrn!==undefined){if(c.provider!=='linkedin')fail(422,'LinkedIn settings only');c.config={...(c.config||{}),marketing:{...(c.config?.marketing||{}),authorUrn:p.authorUrn}};}
  if(p.phoneNumberId!==undefined){if(c.provider!=='meta')fail(422,'Meta settings only');c.config={...(c.config||{}),phoneNumberId:p.phoneNumberId};}
  if(p.pageId!==undefined||p.enabled!==undefined||p.autoImportNewLeadForms!==undefined){if(c.provider!=='meta'||p.pageId===undefined||(p.enabled===undefined&&p.autoImportNewLeadForms===undefined))fail(422,'Select a discovered Meta Page');const page=c.pages.find(x=>x.pageId===p.pageId);if(!page)fail(404,'Page was not discovered');if(p.enabled!==undefined)page.enabled=p.enabled;if(p.autoImportNewLeadForms!==undefined)page.autoImportNewLeadForms=p.autoImportNewLeadForms;}
  if(p.whatsappBusinessAccountId!==undefined){if(c.provider!=='meta')fail(422,'Meta settings only');c.config={...(c.config||{}),whatsappBusinessAccountId:p.whatsappBusinessAccountId};}
  c.markModified('config');await c.save({session});await audit(req,'social_connector_settings','social_connections',c.id,{after:{provider:c.provider,...p}},session);return c;
 });
 if(p.enabled===true)await releaseDiscoveredLeadReceipts(updated);
 res.json({connector:publicConnector(updated)});
});
router.post('/:id/disconnect',async(req,res)=>{
 const row=await getConnector(req.params.id);
 await atomic(async session=>{
  await lockProvider(row.provider,session);
  const c=await Connector.findById(row.id).session(session);if(!c)fail(404,'Connector not found');c.status='disconnected';c.accessToken=null;c.refreshToken=null;c.tokenExpiresAt=null;for(const p of c.pages)p.pageAccessToken=null;await c.save({session});
  await audit(req,'social_connector_disconnect','social_connections',c.id,{after:{provider:c.provider,status:'disconnected'}},session);
 });
 res.json({ok:true});
});
router.post('/:id/refresh',async(req,res)=>{
 const c=await getConnector(req.params.id);
 if(c.provider!=='tiktok-content'||!c.refreshToken||c.status==='disconnected'||!configReady(c.provider))fail(422,'Reconnect this account using OAuth');
 const updated=await tikTokToken({grant_type:'refresh_token',refresh_token:decryptSecret(c.refreshToken)});
 if(updated.accountId!==c.accountId)fail(409,'Refreshed account does not match');
 const next=await atomic(async session=>{
  await lockProvider(c.provider,session);
  const row=await Connector.findOne({_id:c.id,refreshToken:c.refreshToken,status:{$ne:'disconnected'}}).session(session);
  if(!row)fail(409,'Connector changed during refresh; reconnect if necessary');
  row.accessToken=encrypt(updated.accessToken);row.refreshToken=updated.refreshToken?encrypt(updated.refreshToken):c.refreshToken;row.tokenExpiresAt=updated.expiresAt;row.scopes=updated.scopes;row.status='connected';row.config={...row.config,...updated.config};row.markModified('config');await row.save({session});
  await audit(req,'social_token_refresh','social_connections',row.id,{after:{provider:row.provider}},session);return row;
 });
 res.json({connector:publicConnector(next)});
});
export default router;

