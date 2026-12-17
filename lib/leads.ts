export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'nurturing' | 'disqualified' | 'converted' | 'won' | 'lost';

export type LeadSource =
  | 'facebook'
  | 'instagram'
  | 'tiktok'
  | 'google'
  | 'website'
  | 'manual'
  | 'linkedin'
  | 'whatsapp'
  | 'messenger'
  | 'x'
  | 'snapchat'
  | 'pinterest'
  | 'generic';

export interface Lead {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company?: string | null;
  country?: string;
  language?: string | null;
  territory?: string | null;
  owner?: { id: string; name: string; email: string } | string | null;
  assigned_at?: string | null;
  assignment_method?: string | null;
  tags?: string[];
  score?: number;
  score_breakdown?: Record<string, number>;
  disqualified_reason?: string | null;
  converted_at?: string | null;
  sla_due_at?: string | null;
  first_response_at?: string | null;
  validation_flags?: string[];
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
  page_id?: string | null;
  page_name: string | null;
  form_id?: string | null;
  form_name: string | null;
  campaign_id?: string | null;
  adset_id?: string | null;
  ad_set: string | null;
  ad_id?: string | null;
  ad_name: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  fbclid?: string | null;
  gclid?: string | null;
  ttclid?: string | null;
  li_fat_id?: string | null;
  click_id?: string | null;
  submission_time: string | null;
  answers?: Record<string, unknown>;
  custom_fields?: Record<string, unknown>;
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
  duplicate_resolution?: 'pending' | 'linked' | 'dismissed' | null;
  duplicate_of: string | null;
  normalised_email: string | null;
  normalised_phone: string | null;
  first_contacted_at: string | null;
  sla_breached: boolean;
  ingestion_status: string;
  ingestion_error: string | null;
  primary_conversation_id?: string | null;
  conversation_ids?: string[];
}

export interface ConnectorForm {
  formId: string;
  formName: string;
  status: string;
  placement: 'facebook' | 'instagram' | 'both' | 'linkedin' | 'tiktok' | 'other';
  enabled: boolean;
  mappingId: string | null;
  questions: { key: string; label: string; type: string }[];
  lastSyncedAt: string | null;
  lastBackfillAt: string | null;
}

export interface ConnectorPage {
  pageId: string;
  pageName: string;
  instagramAccountId: string | null;
  instagramUsername: string | null;
  enabled: boolean;
  subscribedWebhook: boolean;
  webhookSubscriptionId?: string | null;
  webhookError?: string | null;
  hasPageToken?: boolean;
  forms: ConnectorForm[];
}

export interface ConnectorRecord {
  id: string;
  provider: string;
  name: string;
  status: 'connected' | 'expiring' | 'expired' | 'revoked' | 'error' | 'disconnected';
  accountId: string | null;
  accountName: string | null;
  tokenExpiresAt: string | null;
  scopes: string[];
  webhookStatus: 'active' | 'pending' | 'error' | 'inactive';
  webhookKey: string | null;
  hasAccessToken?: boolean;
  hasWebhookSecret?: boolean;
  pollIntervalMinutes: number;
  lastPollAt: string | null;
  lastHealthCheckAt: string | null;
  healthError: string | null;
  pages: ConnectorPage[];
  defaultMappingId: string | null;
}

export interface ConnectorAdapterInfo {
  provider: string;
  displayName: string;
  description: string;
  oauthConfigured: boolean;
  capabilities: {
    oauth: boolean;
    webhooks: boolean;
    polling: boolean;
    backfillDays: number;
    messaging: boolean;
  };
}

export interface FieldMappingRule {
  sourceKey: string;
  sourceLabel?: string;
  targetField: string;
  transform: 'none' | 'trim' | 'lowercase' | 'number' | 'boolean' | 'date';
}

export interface FieldMappingRecord {
  id: string;
  name: string;
  provider: string;
  formId: string | null;
  formName: string | null;
  isTemplate: boolean;
  rules: FieldMappingRule[];
  updatedAt: string;
}

export interface IngestionEventRecord {
  id: string;
  provider: string;
  externalId: string;
  eventType: string;
  formId: string | null;
  status: 'received' | 'processed' | 'failed';
  attempts: number;
  error?: string | null;
  nextRetryAt: string | null;
  deadLetter: boolean;
  leadId?: string | null;
  payload?: unknown;
  logs?: { at: string; status: string; attempt: number; error: string | null }[];
  updatedAt: string;
}

export interface AlertRecord {
  id: string;
  type: string;
  severity: 'info' | 'warning' | 'critical';
  provider: string | null;
  connectorId: string | null;
  eventId: string | null;
  title: string;
  message: string;
  actionUrl: string | null;
  acknowledged: boolean;
  createdAt: string;
}

export interface ConversationRecord {
  id: string;
  channel: 'messenger' | 'instagram_dm' | 'whatsapp';
  externalThreadId: string;
  externalSenderId: string;
  senderName: string | null;
  senderPhone: string | null;
  senderHandle: string | null;
  adId: string | null;
  referral: Record<string, unknown> | null;
  messages: {
    externalMessageId: string;
    direction: 'inbound' | 'outbound';
    text: string;
    timestamp: string;
  }[];
  lastMessageAt: string;
}

export const LEAD_STATUSES: { value: LeadStatus; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'qualified', label: 'Qualified' },
  { value: 'nurturing', label: 'Nurturing' },
  { value: 'disqualified', label: 'Disqualified' },
  { value: 'converted', label: 'Converted' },
  { value: 'won', label: 'Won' },
  { value: 'lost', label: 'Lost' },
];

export const LEAD_SOURCES: { value: LeadSource; label: string }[] = [
  { value: 'facebook', label: 'Facebook' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'messenger', label: 'Messenger' },
  { value: 'google', label: 'Google Ads' },
  { value: 'website', label: 'Website' },
  { value: 'x', label: 'X' },
  { value: 'snapchat', label: 'Snapchat' },
  { value: 'pinterest', label: 'Pinterest' },
  { value: 'generic', label: 'Generic Webhook' },
  { value: 'manual', label: 'Manual' },
];
