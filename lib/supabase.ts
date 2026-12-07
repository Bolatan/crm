import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  throw new Error('Missing Supabase environment variables');
}

export const supabase = createClient(url, anonKey);

export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'won' | 'lost';

export type LeadSource =
  | 'facebook'
  | 'instagram'
  | 'tiktok'
  | 'google'
  | 'website'
  | 'manual';

export interface Lead {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  message: string | null;
  source: LeadSource;
  campaign: string | null;
  status: LeadStatus;
  value: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  platform: string | null;
  platform_lead_id: string | null;
  page_name: string | null;
  form_name: string | null;
  ad_set: string | null;
  ad_name: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  submission_time: string | null;
  consent_marketing: boolean;
  consent_email: boolean;
  consent_sms: boolean;
  consent_whatsapp: boolean;
  consent_phone: boolean;
  consent_text: string | null;
  consent_policy_url: string | null;
  consent_form_version: string | null;
  consent_captured_at: string | null;
  consent_source: string | null;
  is_duplicate: boolean;
  duplicate_of: string | null;
  normalised_email: string | null;
  normalised_phone: string | null;
  first_contacted_at: string | null;
  sla_breached: boolean;
  ingestion_status: string;
  ingestion_error: string | null;
}

export const LEAD_STATUSES: { value: LeadStatus; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'qualified', label: 'Qualified' },
  { value: 'won', label: 'Won' },
  { value: 'lost', label: 'Lost' },
];

export const LEAD_SOURCES: { value: LeadSource; label: string }[] = [
  { value: 'facebook', label: 'Facebook' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'google', label: 'Google Ads' },
  { value: 'website', label: 'Website' },
  { value: 'manual', label: 'Manual' },
];
