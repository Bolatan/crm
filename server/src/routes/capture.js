import { Router } from 'express';
import { connectDB } from '../db.js';
import Lead, { LEAD_SOURCES } from '../models/Lead.js';
import FieldMapping from '../models/FieldMapping.js';
import { applyFieldMapping } from '../services/mapping.js';
import { findDuplicate } from '../services/duplicates.js';
import { normaliseEmail, normalisePhone } from '../services/normalize.js';

const router = Router();
const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const date = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

router.post('/', async (req, res) => {
  const b = req.body || {};
  await connectDB();

  let mapping = null;
  if (clean(b.mapping_id) && /^[a-f\d]{24}$/i.test(b.mapping_id)) {
    mapping = await FieldMapping.findById(b.mapping_id);
  }
  const mapped = mapping ? applyFieldMapping(b, mapping) : null;

  const name = clean(mapped?.name ?? b.name);
  if (!name) return res.status(400).json({ error: 'name is required' });

  const platform = clean(b.platform) || clean(b.source) || 'website';
  const source = LEAD_SOURCES.includes(platform) ? platform : 'website';
  const email = clean(mapped?.email ?? b.email)?.toLowerCase() ?? null;
  const phone = clean(mapped?.phone ?? b.phone);
  const external = clean(mapped?.platform_lead_id ?? b.platform_lead_id) || clean(b.lead_id);

  if (external) {
    const old = await Lead.findOne({ platform, platform_lead_id: external });
    if (old) return res.json({ ok: true, duplicate: true, idempotent: true, lead: old });
  }

  const consents = {
    marketing: b.consent_marketing === true || mapped?.consent_marketing === true,
    email: b.consent_email === true || mapped?.consent_email === true,
    sms: b.consent_sms === true || mapped?.consent_sms === true,
    whatsapp: b.consent_whatsapp === true || mapped?.consent_whatsapp === true,
    phone: b.consent_phone === true || mapped?.consent_phone === true,
  };
  const hasConsent = b.consent === true || Object.values(consents).some(Boolean);
  const normalised_email = normaliseEmail(email);
  const normalised_phone = normalisePhone(phone);

  let lead;
  try {
    lead = await Lead.create({
      name,
      email,
      phone,
      company: clean(mapped?.company ?? b.company),
      message: clean(mapped?.message ?? b.message),
      value: typeof mapped?.value === 'number' ? mapped.value : null,
      notes: clean(mapped?.notes ?? b.notes),
      answers: mapped?.answers ?? (b.answers && typeof b.answers === 'object' ? b.answers : undefined),
      custom_fields: mapped?.custom_fields ?? (b.custom_fields && typeof b.custom_fields === 'object' ? b.custom_fields : undefined),
      source,
      platform,
      platform_lead_id: external,
      campaign: clean(mapped?.campaign ?? b.campaign) || clean(b.utm_campaign),
      page_id: clean(b.page_id),
      page_name: clean(b.page_name) || clean(b.page),
      form_id: clean(b.form_id),
      form_name: clean(b.form_name) || clean(b.form),
      campaign_id: clean(b.campaign_id),
      adset_id: clean(b.adset_id),
      ad_set: clean(b.ad_set),
      ad_id: clean(b.ad_id),
      ad_name: clean(b.ad_name),
      utm_source: clean(b.utm_source),
      utm_medium: clean(b.utm_medium),
      utm_campaign: clean(b.utm_campaign),
      utm_content: clean(b.utm_content),
      utm_term: clean(b.utm_term),
      fbclid: clean(b.fbclid),
      gclid: clean(b.gclid),
      ttclid: clean(b.ttclid),
      li_fat_id: clean(b.li_fat_id),
      click_id: clean(b.click_id) || clean(b.fbclid) || clean(b.gclid) || clean(b.ttclid) || clean(b.li_fat_id),
      submission_time: date(b.submission_time) || date(b.created_time) || new Date(),
      consent_marketing: consent,
      consent_email: b.consent_email === true || mapped?.consent_email === true,
      consent_sms: b.consent_sms === true || mapped?.consent_sms === true,
      consent_whatsapp: b.consent_whatsapp === true || mapped?.consent_whatsapp === true,
      consent_phone: b.consent_phone === true || mapped?.consent_phone === true,
      consent_text: consent ? clean(b.consent_text) : null,
      consent_policy_url: clean(b.consent_policy_url),
      consent_form_version: clean(b.consent_form_version),
      consent_captured_at: consent ? new Date() : null,
      consent_source: clean(b.consent_source) || 'api',
      normalised_email,
      normalised_phone,
      raw_payload: b,
    });
  } catch (err) {
    if (err?.code === 11000 && external) {
      const old = await Lead.findOne({ platform, platform_lead_id: external });
      if (old) return res.json({ ok: true, duplicate: true, idempotent: true, lead: old });
    }
    throw err;
  }

  if (normalised_email || normalised_phone) {
    const duplicate = await findDuplicate({
      email: normalised_email,
      phone: normalised_phone,
      excludeId: lead._id,
    });
    if (duplicate) {
      lead.is_duplicate = true;
      lead.duplicate_of = duplicate._id;
      await lead.save();
    }
  }

  res.status(201).json({ ok: true, lead });
});

export default router;
