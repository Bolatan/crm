import {pageDiscoveryDue,providerCreatedAt} from './leadCpuRules.js';
import {usableConnection,providerId} from './socialLeadRules.js';
// Enabled, authorized Meta Pages opt in by default; an explicit opt-out wins.
// Existing disabled forms are never re-enabled by automatic discovery.
export function autoFormPage(connector,pageId,now=new Date()){
 if(connector?.provider!=='meta'||!usableConnection(connector,now))return null;
 return connector.pages?.find(p=>p.pageId===pageId&&p.enabled===true&&p.pageAccessToken&&p.autoImportNewLeadForms!==false)||null;
}
export function newMetaForms(connector,pageId,forms,now=new Date()){
 const page=autoFormPage(connector,pageId,now);
 if(!page)return [];
 const known=new Set((page.forms||[]).map(f=>String(f.formId)));
 const additions=[];for(const f of forms||[]){if(!f||!providerId(f.formId)||known.has(f.formId)||f.status&&f.status!=='ACTIVE')continue;known.add(f.formId);additions.push({...f,enabled:true,autoDiscoveredAt:now,providerCreatedAt:providerCreatedAt(f.providerCreatedAt,now),initialSyncFrom:new Date(+now-72*3600000)});}return additions;
}
export const pendingInitialSync=f=>Boolean(f?.autoDiscoveredAt&&!f.lastSyncedAt);
export function discoveryPages(connectors,now=new Date()){
 return connectors.flatMap(c=>(c.pages||[]).filter(p=>autoFormPage(c,p.pageId,now)&&pageDiscoveryDue(p,now)).map(p=>({c,p}))).sort((a,b)=>+new Date(a.p.lastFormDiscoveryAt||0)-+new Date(b.p.lastFormDiscoveryAt||0));
}
const fieldNames=fields=>Array.isArray(fields)?fields.map(f=>typeof f==='string'?f:f?.name).filter(x=>typeof x==='string'):[];
export const confirmedSubscribe=body=>body?.success===true||body?.success==='true';
export function appWebhookDiagnostic(body,origins=[]){
 if(!Array.isArray(body?.data))return {state:'unavailable',callback:null};
 const page=body.data.find(s=>s?.object==='page');
 if(!page)return {state:'missing_page_subscription',callback:null};
 let callback=null,valid=false,matchingOrigin=false;
 try{const u=new URL(page.callback_url);if(['https:','http:'].includes(u.protocol)){callback=u.origin+u.pathname;valid=u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&u.pathname.replace(/\/$/,'')==='/backend/webhooks/meta';matchingOrigin=origins.includes(u.origin);}}catch{}
 if(!fieldNames(page.fields).includes('leadgen'))return {state:'missing_leadgen_field',callback};
 if(page.active!==true)return {state:'inactive_subscription',callback};
 if(!valid)return {state:'incorrect_callback',callback};
 return {state:matchingOrigin?'configured':'different_callback_host',callback};
}
export function pageWebhookDiagnostic(body,appId){
 if(!Array.isArray(body?.data))return 'unavailable';
 const app=body.data.find(a=>String(a?.id)===String(appId));
 if(!app)return body.paging?.next?'unavailable':'not_subscribed';
 return fieldNames(app.subscribed_fields).includes('leadgen')?'confirmed':Array.isArray(app.subscribed_fields)?'missing_leadgen_field':'unavailable';
}
