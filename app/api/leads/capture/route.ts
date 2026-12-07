import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { normaliseEmail, normalisePhone, normaliseName } from '@/lib/validation';

const VALID_PLATFORMS = [
  'facebook',
  'instagram',
  'tiktok',
  'linkedin',
  'google',
  'whatsapp',
  'website',
  'manual',
] as const;
type Platform = (typeof VALID_PLATFORMS)[number];

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function tstamp(v: unknown): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const CONSENT_TEXT =
  'I agree to be contacted about products and services and I have read the Privacy Policy.';

// Webhook-style capture endpoint (FR-SC-04/05/08): one JSON POST per lead from
// Meta Lead Ads (via Zapier/Make), other platforms, or the site form. Idempotent
// on (platform, platform_lead_id); retries can never duplicate a lead.
export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const rawName = str(body.name);
  if (!rawName) {
    return NextResponse.json({ error: 'name is required' }, { status: 400 });
  }
  const name = normaliseName(rawName);
  if (!name.ok) {
    return NextResponse.json({ error: 'name is required' }, { status: 400 });
  }

  const rawEmail = str(body.email);
  const email = rawEmail ? normaliseEmail(rawEmail) : { ok: true, email: null };
  if (rawEmail && !email.ok) {
    return NextResponse.json(
      { error: 'email is not a valid email address' },
      { status: 400 }
    );
  }

  const rawPhone = str(body.phone);
  const country = body.country === 'US' ? 'US' : 'NG';
  const phone = rawPhone ? normalisePhone(rawPhone, country) : { ok: true, e164: null };
  if (rawPhone && !phone.ok) {
    return NextResponse.json(
      { error: 'phone is not a valid phone number (use international or local format)' },
      { status: 400 }
    );
  }

  const rawPlatform = str(body.platform) ?? str(body.source);
  const platform: Platform =
    rawPlatform && (VALID_PLATFORMS as readonly string[]).includes(rawPlatform)
      ? (rawPlatform as Platform)
      : 'website';

  const consentMarketing = body.consent === true || body.consent_marketing === true;
  const now = new Date().toISOString();

  const record = {
    name: name.name,
    email: email.email,
    phone: phone.e164,
    message: str(body.message),
    source: platform,
    campaign: str(body.campaign),
    platform,
    platform_lead_id: str(body.platform_lead_id) ?? str(body.lead_id),
    page_name: str(body.page_name) ?? str(body.page),
    form_name: str(body.form_name) ?? str(body.form),
    ad_set: str(body.ad_set),
    ad_name: str(body.ad_name),
    utm_source: str(body.utm_source),
    utm_medium: str(body.utm_medium),
    utm_campaign: str(body.utm_campaign),
    utm_content: str(body.utm_content),
    utm_term: str(body.utm_term),
    utm_captured_at: str(body.utm_source) ? now : null,
    submission_time: tstamp(body.submission_time) ?? tstamp(body.created_time),
    consent_marketing: consentMarketing,
    consent_email: consentMarketing,
    consent_sms: consentMarketing,
    consent_whatsapp: consentMarketing,
    consent_phone: consentMarketing,
    consent_text: consentMarketing ? (str(body.consent_text) ?? CONSENT_TEXT) : null,
    consent_policy_url: str(body.consent_policy_url),
    consent_form_version: str(body.consent_form_version),
    consent_captured_at: consentMarketing ? now : null,
    consent_source: 'api',
    normalised_email: email.email,
    normalised_phone: phone.e164,
    ingestion_status: 'succeeded',
    raw_payload: body,
  };

  // Idempotent write (FR-SC-05): a repeated platform lead ID is ignored, not duplicated.
  const { data: lead, error } = await supabase
    .from('leads')
    .insert(record)
    .select()
    .single();

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ ok: true, duplicate: true }, { status: 200 });
    }
    console.error('Lead capture insert failed:', error.message);
    return NextResponse.json({ error: 'Failed to save lead' }, { status: 500 });
  }

  // Duplicate detection (FR-LM-02): flag when this email or phone was seen before.
  const matchers: string[] = [];
  if (email.email) matchers.push(`normalised_email.eq.${email.email}`);
  if (phone.e164) matchers.push(`normalised_phone.eq.${phone.e164}`);
  if (matchers.length) {
    const { data: dupes } = await supabase
      .from('leads')
      .select('id')
      .or(matchers.join(','))
      .neq('id', lead.id)
      .limit(1);
    if (dupes && dupes.length > 0) {
      await supabase
        .from('leads')
        .update({ is_duplicate: true, duplicate_of: dupes[0].id })
        .eq('id', lead.id);
    }
  }

  return NextResponse.json({ ok: true, lead }, { status: 201 });
}
