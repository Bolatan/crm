import {Router} from 'express';
import {unsubscribePage,unsubscribePost,emailBounce} from './emailMarketingPublic.js';
import {createHash} from 'node:crypto';
import Lead from '../models/Lead.js';
import {connectDB} from '../db.js';
import {normaliseEmail,normalisePhone} from '../services/normalize.js';
import {OikConfig,audit} from './models.js';
import {enabled} from './policy.js';
import {publicMedia} from './socialMediaStorage.js';
const router=Router();
router.get('/email-unsubscribe/:token',unsubscribePage);
router.post('/email-unsubscribe/:token',unsubscribePost);
router.post('/email-bounce',emailBounce);
router.get('/social-media/:file',publicMedia);
const notice=()=>{try{const url=new URL(process.env.OIK_PRIVACY_NOTICE_URL||'');return url.protocol==='https:'?url.toString():null;}catch{return null;}};
router.get('/notice',(req,res)=>{const url=notice();res.set('Cache-Control','no-store');if(!enabled()||!url)return res.status(503).json({error:'Enquiry form is not configured'});res.json({privacyNotice:url});});
router.post('/enquiry',async(req,res)=>{
 const url=notice();if(!enabled()||!url)return res.status(503).json({error:'Enquiry form is not configured'});
 const {name,email,phone,interest,consent}=req.body||{},em=normaliseEmail(email),ph=normalisePhone(phone);
 if(typeof name!=='string'||!name.trim()||name.length>200||(!em&&!ph)||typeof interest!=='string'||!interest.trim()||interest.length>1000||consent!==true)return res.status(422).json({error:'Provide contact details, interest and privacy consent'});
 await connectDB();const window=Math.floor(Date.now()/3600000);const ip=createHash('sha256').update(String(req.ip)).digest('hex');
 // Atomic shared per-hour counter. No raw IP address is stored in the rate-limit key.
 const counter=await OikConfig.findOneAndUpdate({key:'capture:'+window+':'+ip},{$inc:{value:1}},{upsert:true,new:true});
 if(counter.value>10)return res.status(429).json({error:'Too many requests. Please try again later.'});
 const doc=new Lead({name:name.trim(),email:em,phone:ph,normalised_email:em,normalised_phone:ph,source:'website',status:'new',consent_basis:'consent',consent_date:new Date(),consent_policy_url:url,consent_text:'Visitor affirmatively accepted enquiry privacy notice',custom_fields:{interest:interest.trim()}});
 doc.$locals.skipAutomation=true;await doc.save();await audit(req,'public_enquiry','lead',doc.id,{after:{source:'website',consentBasis:'consent'}});
 res.status(201).json({ok:true});
});
export default router;
