import {createHash,timingSafeEqual} from 'node:crypto';
import {EmailDelivery} from './emailMarketingModels.js';
import {verifyUnsubscribeToken} from './emailMarketingRules.js';
import {signingKey} from './emailMarketingWorker.js';
import {enabled} from './policy.js';
import {connectDB} from '../db.js';
import {runInTransaction} from '../services/tx.js';
import {blockAddress,finishCampaign} from './emailMarketingService.js';
import {audit} from './models.js';
const page=(res,title,body)=>res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}).type('html').send('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title><main><h1>'+title+'</h1>'+body+'</main></html>');
export async function unsubscribePage(req,res){
 if(!enabled())return res.sendStatus(404);
 const id=verifyUnsubscribeToken(req.params.token,signingKey());if(!id)return res.sendStatus(404);
 // GET is read-only so email security scanners do not unsubscribe recipients.
 return page(res,'Unsubscribe from promotional emails','<p>This stops promotional email, not receipts or important account notifications.</p><form method="post"><button type="submit">Confirm unsubscribe</button></form>');
}
export async function unsubscribePost(req,res){
 if(!enabled())return res.sendStatus(404);
 const id=verifyUnsubscribeToken(req.params.token,signingKey());if(!id)return res.sendStatus(404);
 await connectDB();let found=false;
 await runInTransaction(async session=>{
  const delivery=await EmailDelivery.findById(id).session(session);if(!delivery)return;
  found=true;const now=new Date();
  await blockAddress(delivery.email,'unsubscribe',session,now);
  await EmailDelivery.updateOne({_id:id},{$set:{unsubscribedAt:now}},{session});
  await audit({},'email_unsubscribe','email_marketing',String(delivery.campaign),{},session);
 });
 if(!found)return res.sendStatus(404);
 return page(res,'You are unsubscribed','<p>Promotional emails to this address have been disabled.</p>');
}
const hash=s=>createHash('sha256').update(s).digest();
export async function emailBounce(req,res){
 if(!enabled())return res.sendStatus(404);
 const secret=process.env.OIK_EMAIL_BOUNCE_WEBHOOK_SECRET||'';
 const header=req.get('x-email-bounce-secret')||'';
 if(secret.length<32||!timingSafeEqual(hash(secret),hash(header)))return res.sendStatus(401);
 const {messageId,kind}=req.body||{};
 if(typeof messageId!=='string'||messageId.length>250||!['hard','soft'].includes(kind))return res.status(422).json({error:'Provide messageId and hard or soft bounce kind'});
 await connectDB();let campaign;
 await runInTransaction(async session=>{
  const job=await EmailDelivery.findOneAndUpdate({messageId,$or:[{status:{$in:['sent','sending','failed']}},...(kind==='hard'?[{status:'bounced',lastError:'SOFT_BOUNCE'}]:[])]},{$set:{status:'bounced',bouncedAt:new Date(),lastError:kind==='hard'?'HARD_BOUNCE':'SOFT_BOUNCE'}},{new:true,session});
  if(!job)return;campaign=job.campaign;
  if(kind==='hard')await blockAddress(job.email,'hard_bounce',session);
  await audit({},'email_bounce','email_marketing',String(job.campaign),{after:{kind}},session);
 });
 if(campaign)await finishCampaign(campaign);
 return res.json({ok:true});
}
