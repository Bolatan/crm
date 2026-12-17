import { createHash, timingSafeEqual } from 'node:crypto';
import { DomainError } from './domainError.js';
export const hash=value=>createHash('sha256').update(value).digest('hex');
export function bridgeAuthorized(value, expected=process.env.BOTPRESS_BRIDGE_SECRET){
  if(!expected||expected.length<32||typeof value!=='string')return false;
  const a=Buffer.from(value),b=Buffer.from(expected);
  return a.length===b.length&&timingSafeEqual(a,b);
}
export function visitorId(token){
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token))throw new DomainError(401,'Invalid visitor session');
  return hash(token);
}
export function messageText(payload){
  if(typeof payload?.text==='string')return payload.text.slice(0,16000);
  return '['+String(payload?.type||'message').slice(0,60)+']';
}

export function chatProvider(env=process.env){
  return env.BOTPRESS_CHAT_PROVIDER==='chat-api'?'chat-api':'viber';
}
export function historyParams(cursor,env=process.env,integration=env.BOTPRESS_HISTORY_INTEGRATION||'webchat'){
  return {integrationName:integration,sortField:'updatedAt',sortDirection:'desc',...(cursor?{nextToken:cursor}:{})};
}
export function nativeSyncEnabled(env=process.env){
  return chatProvider(env)==='viber'&&env.BOTPRESS_NATIVE_SYNC_ENABLED==='true'&&Boolean(env.BOTPRESS_API_TOKEN&&env.BOTPRESS_BOT_ID);
}
