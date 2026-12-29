import {timingSafeEqual} from 'node:crypto';
import Lead from '../models/Lead.js';
import Connector from '../models/Connector.js';
import {connectDB} from '../db.js';
import {decryptSecret} from '../services/crypto.js';
import {normaliseEmail,normalisePhone} from '../services/normalize.js';
import {findDuplicate} from '../services/duplicates.js';
import {enabled} from './policy.js';
import {audit} from './models.js';
import {runInTransaction} from '../services/tx.js';
import {websiteLeadFields} from './websiteLeadFields.js';
import {secretList} from './webhookSecrets.js';
import {assignCapturedLeads} from './leadAutomation.js';

const matches = (given, expected) => {
  if (!given || !expected) return false;
  const a=Buffer.from(given), b=Buffer.from(expected);
  return a.length===b.length && timingSafeEqual(a,b);
};

export async function websiteLeadIntake(req,res) {
  res.set('Cache-Control','no-store');
  const given=req.get('x-webhook-secret');
  if (!given) return res.status(401).json({error:'Webhook authentication required'});
  const mapped=websiteLeadFields(req.body);
  if (!mapped) return res.status(422).json({error:'Invalid website lead submission'});
  // New endpoint uses a dedicated secret. The old generic URL can retain its
  // existing connector secret; never allow the generic adapter's open mode.
  const legacyGeneric=/\/webhooks\/generic(?:\/|$)/.test(req.path);
  let expected=secretList(process.env.CRM_LEAD_WEBHOOK_SECRET?.trim() || process.env.GENERIC_WEBHOOK_SECRET?.trim(),process.env.CRM_LEAD_WEBHOOK_SECRETS_EXTRA);
  if (legacyGeneric) {
    await connectDB();
    const connector=req.params.webhookKey
      ? await Connector.findOne({provider:'generic',webhookKey:req.params.webhookKey})
      : await Connector.findOne({provider:'generic'}).sort({createdAt:1});
    if(req.params.webhookKey && !connector) return res.status(404).json({error:'Unknown webhook'});
    if(connector?.webhookSecret) expected=[decryptSecret(connector.webhookSecret)];
  }
  if (!expected.length) return res.status(503).json({error:'Website lead webhook secret is not configured'});
  if (!expected.some(s=>matches(given,s))) return res.status(401).json({error:'Invalid webhook authentication'});
  await connectDB();
  const filter={platform:'website',platform_lead_id:mapped.platform_lead_id};
  const existing=await Lead.findOne(filter).select('_id');
  if(existing) return res.json({ok:true,idempotent:true,leadId:String(existing._id)});
  const normalised_email=normaliseEmail(mapped.email), normalised_phone=normalisePhone(mapped.phone);
  const duplicate=await findDuplicate({email:normalised_email,phone:normalised_phone});
  const document={...mapped,phone:normalised_phone||mapped.phone,normalised_email,normalised_phone,
    validation_flags:[...(!normalised_email?['invalid_email']:[]),...(!normalised_phone?['invalid_phone']:[])],
    is_duplicate:Boolean(duplicate),duplicate_of:duplicate?._id??null,duplicate_resolution:duplicate?'pending':null,
    status:'new',raw_payload:mapped.answers};
  let lead;
  // An enquiry is not marketing consent or authority to act on the lead.
  // Suppress legacy automation; use only explicitly configured OiK round-robin.
  const controlled=enabled();
  const create=async(session)=>{
    lead=new Lead(document);
    lead.$locals.skipAutomation=controlled;
    await lead.save(session ? {session} : {});
    if(controlled) await audit(req,'website_enquiry','lead',lead.id,{after:{source:'website',formId:mapped.form_id}},session);
  };
  try { if(controlled) await runInTransaction(create); else await create(null); }
  catch(err) {
    if(err?.code!==11000) throw err;
    const old=await Lead.findOne(filter).select('_id');
    if(!old) throw err;
    return res.json({ok:true,idempotent:true,leadId:String(old._id)});
  }
  if(controlled)await assignCapturedLeads([lead.id]);
  return res.status(201).json({ok:true,leadId:lead.id});
}
