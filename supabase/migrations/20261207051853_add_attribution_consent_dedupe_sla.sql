/*
# Spec v1.0 foundations: attribution, idempotency, consent, duplicates, SLA

Implements the Must-have foundations of the OIK Investment CRM spec (v1.0):
FR-SC-04/05 (attribution + idempotency), FR-LM-02/03 (duplicates + normalisation),
FR-LM-06 (first-response SLA), FR-CP-01/02 (consent capture per channel).

1. Modified Tables
- `leads` — new columns (all nullable / defaulted; no data changes):
  - `platform` (text) — ad platform: facebook, instagram, tiktok, linkedin, google, whatsapp, website, manual
  - `platform_lead_id` (text) — the ad platform's own lead ID (dedupe key with platform)
  - `page_name` (text) — Page / account the form belongs to
  - `form_name` (text) — lead form name
  - `ad_set` (text) — ad set name
  - `ad_name` (text) — ad name
  - `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` (text) — click identifiers
  - `utm_captured_at` (timestamptz) — when UTM parameters were captured
  - `submission_time` (timestamptz) — when the platform says the form was submitted
  - `consent_marketing` (boolean, default false) — overall marketing consent
  - `consent_email` (boolean, default false)
  - `consent_sms` (boolean, default false)
  - `consent_whatsapp` (boolean, default false)
  - `consent_phone` (boolean, default false)
  - `consent_text` (text) — exact consent wording shown
  - `consent_policy_url` (text) — privacy policy link shown
  - `consent_form_version` (text) — form version identifier
  - `consent_captured_at` (timestamptz) — when consent was given
  - `consent_source` (text) — where consent was captured (form, import, api)
  - `is_duplicate` (boolean, default false) — flagged by duplicate detection
  - `duplicate_of` (uuid, nullable) — the earlier lead this duplicates
  - `normalised_email` (text) — lowercase email for matching
  - `normalised_phone` (text) — E.164 phone for matching
  - `first_contacted_at` (timestamptz) — first response timestamp (SLA)
  - `sla_breached` (boolean, default false) — set when SLA passes without contact
  - `ingestion_status` (text, default 'succeeded') — pending | succeeded | failed (FR-SC-06)
  - `ingestion_error` (text) — last error detail
  - `raw_payload` (jsonb) — original webhook/form payload (FR-SC-06, TC-06)
- Unique index `leads_platform_lead_id_key` on (platform, platform_lead_id) — idempotent
  ingestion (FR-SC-05 / TC-08). NULL platform_lead_id rows are exempt.
- Indexes on normalised_email, normalised_phone (duplicate checks, TC-09) and
  first_contacted_at (SLA reporting).

2. Security
- No policy changes: existing RLS policies on `leads` cover the new columns.

3. Notes
- Additive only; no columns dropped or altered. Safe to re-run (IF NOT EXISTS / IF).
- The unique index is created via DO block so re-runs do not fail.
*/

ALTER TABLE leads ADD COLUMN IF NOT EXISTS platform text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS platform_lead_id text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS page_name text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS form_name text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS ad_set text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS ad_name text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_source text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_medium text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_campaign text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_content text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_term text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS utm_captured_at timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS submission_time timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consent_marketing boolean NOT NULL DEFAULT false;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consent_email boolean NOT NULL DEFAULT false;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consent_sms boolean NOT NULL DEFAULT false;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consent_whatsapp boolean NOT NULL DEFAULT false;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consent_phone boolean NOT NULL DEFAULT false;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consent_text text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consent_policy_url text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consent_form_version text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consent_captured_at timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS consent_source text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS is_duplicate boolean NOT NULL DEFAULT false;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS duplicate_of uuid REFERENCES leads(id);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS normalised_email text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS normalised_phone text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS first_contacted_at timestamptz;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS sla_breached boolean NOT NULL DEFAULT false;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS ingestion_status text NOT NULL DEFAULT 'succeeded';
ALTER TABLE leads ADD COLUMN IF NOT EXISTS ingestion_error text;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS raw_payload jsonb;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'leads_platform_lead_id_key'
  ) THEN
    CREATE UNIQUE INDEX leads_platform_lead_id_key
      ON leads (platform, platform_lead_id)
      WHERE platform_lead_id IS NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS leads_normalised_email_idx ON leads (normalised_email);
CREATE INDEX IF NOT EXISTS leads_normalised_phone_idx ON leads (normalised_phone);
CREATE INDEX IF NOT EXISTS leads_first_contacted_at_idx ON leads (first_contacted_at);
