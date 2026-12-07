/*
# Create leads table for CRM

1. New Tables
- `leads`
  - `id` (uuid, primary key, auto-generated)
  - `name` (text, not null) — the person's full name
  - `email` (text, nullable)
  - `phone` (text, nullable)
  - `message` (text, nullable) — free-form note from the lead
  - `source` (text, not null, default 'manual') — where the lead came from: facebook, instagram, tiktok, google, website, manual
  - `campaign` (text, nullable) — campaign or ad set name
  - `status` (text, not null, default 'new') — pipeline stage: new, contacted, qualified, won, lost
  - `value` (numeric, nullable) — estimated deal value
  - `notes` (text, nullable) — internal sales notes
  - `created_at` (timestamptz, default now)
  - `updated_at` (timestamptz, default now)

2. Security
- Enable RLS on `leads`.
- This CRM is single-tenant with no sign-in in the MVP: capture form must be public
  (anyone can submit a lead) and the dashboard reads/updates all leads.
- Grant SELECT/INSERT/UPDATE/DELETE to anon + authenticated.
- Four separate policies for SELECT / INSERT / UPDATE / DELETE, scoped TO anon, authenticated.

3. Notes
- Indexes on status, source and created_at for dashboard queries.
- No destructive operations; safe to re-run (IF NOT EXISTS / DROP POLICY IF EXISTS).
*/

CREATE TABLE IF NOT EXISTS leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text,
  phone text,
  message text,
  source text NOT NULL DEFAULT 'manual',
  campaign text,
  status text NOT NULL DEFAULT 'new',
  value numeric,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS leads_status_idx ON leads (status);
CREATE INDEX IF NOT EXISTS leads_source_idx ON leads (source);
CREATE INDEX IF NOT EXISTS leads_created_at_idx ON leads (created_at DESC);

ALTER TABLE leads ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON leads TO anon, authenticated;

DROP POLICY IF EXISTS "leads_select" ON leads;
CREATE POLICY "leads_select" ON leads
FOR SELECT
TO anon, authenticated
USING (true);

DROP POLICY IF EXISTS "leads_insert" ON leads;
CREATE POLICY "leads_insert" ON leads
FOR INSERT
TO anon, authenticated
WITH CHECK (true);

DROP POLICY IF EXISTS "leads_update" ON leads;
CREATE POLICY "leads_update" ON leads
FOR UPDATE
TO anon, authenticated
USING (true)
WITH CHECK (true);

DROP POLICY IF EXISTS "leads_delete" ON leads;
CREATE POLICY "leads_delete" ON leads
FOR DELETE
TO anon, authenticated
USING (true);
