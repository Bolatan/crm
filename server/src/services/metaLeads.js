import Lead from '../models/Lead.js';
import { findDuplicate } from './duplicates.js';

export const MAX_ATTEMPTS = 5;

const PLATFORMS = { fb: 'facebook', ig: 'instagram' };

// Mongo field names cannot contain "." or start with "$".
const safeKey = (name) => String(name).replace(/\./g, '_').replace(/^\$/, '_');

export async function fetchMetaLead(leadgenId) {
  const token = process.env.META_PAGE_ACCESS_TOKEN;
  const version = process.env.META_GRAPH_VERSION;
  if (!token || !version) {
    throw new Error('META_PAGE_ACCESS_TOKEN and META_GRAPH_VERSION must be set');
  }

  const url = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(leadgenId)}`);
  url.searchParams.set('access_token', token);

  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(`Graph API ${res.status}: ${body?.error?.message ?? 'request failed'}`);
  }
  return res.json();
}

// Turns a Graph API lead (plus the webhook values) into the CRM lead shape.
export function mapMetaLead(raw, hook = {}) {
  const answers = {};
  for (const field of raw.field_data ?? []) {
    answers[safeKey(field.name)] = (field.values ?? []).join(', ');
  }

  const name =
    answers.full_name || [answers.first_name, answers.last_name].filter(Boolean).join(' ') || undefined;

  return {
    name,
    email: answers.email ? answers.email.toLowerCase() : undefined,
    phone: answers.phone_number || undefined,
    company: answers.company_name || undefined,
    answers,
    source: {
      provider: 'meta',
      platform: PLATFORMS[raw.platform] ?? 'meta',
      platformLeadId: String(raw.id),
      pageId: hook.page_id ? String(hook.page_id) : undefined,
      formId: String(raw.form_id ?? hook.form_id ?? '') || undefined,
      campaignId: raw.campaign_id,
      campaignName: raw.campaign_name,
      adsetId: raw.adset_id ?? (hook.adgroup_id ? String(hook.adgroup_id) : undefined),
      adsetName: raw.adset_name,
      adId: raw.ad_id ?? (hook.ad_id ? String(hook.ad_id) : undefined),
      adName: raw.ad_name,
      submittedAt: raw.created_time ? new Date(raw.created_time) : undefined,
    },
  };
}

// Never throws: the outcome is written to the event so it can be retried later.
export async function processMetaEvent(event) {
  try {
    const raw = await fetchMetaLead(event.externalId);
    const mapped = mapMetaLead(raw, event.payload);
    const filter = {
      'source.provider': 'meta',
      'source.platformLeadId': mapped.source.platformLeadId,
    };

    let lead = await Lead.findOne(filter).select('_id');
    if (!lead) {
      const duplicate = await findDuplicate(mapped);
      try {
        lead = await Lead.create({ ...mapped, duplicateOf: duplicate?._id });
      } catch (err) {
        if (err?.code !== 11000) throw err; // a parallel delivery created it first
        lead = await Lead.findOne(filter).select('_id');
      }
    }

    event.status = 'processed';
    event.leadId = lead._id;
    event.error = undefined;
    event.processedAt = new Date();
  } catch (err) {
    event.status = 'failed';
    event.error = String(err?.message ?? err).slice(0, 500);
  }

  event.attempts += 1;
  await event.save();
  return event;
}
