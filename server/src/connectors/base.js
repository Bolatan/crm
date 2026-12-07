import { applyFieldMapping } from '../services/mapping.js';

export const BACKFILL_MAX_DAYS = 90;

/**
 * Base contract for all social & ad platform connectors (FR-SC-09, FR-SC-12).
 * Subclasses implement platform-specific OAuth, asset discovery, webhook parsing,
 * lead fetching/polling/backfill, and health checks while inheriting unified
 * field-mapping and attribution normalization.
 */
export class BaseConnector {
  constructor({ provider, displayName, description = '', capabilities = {} }) {
    this.provider = provider;
    this.displayName = displayName;
    this.description = description;
    this.capabilities = {
      oauth: false,
      webhooks: false,
      polling: false,
      backfillDays: 0,
      messaging: false,
      ...capabilities,
    };
  }

  oauthConfigured() {
    return false;
  }

  getOAuthUrl() {
    throw new Error(`${this.provider} does not support OAuth`);
  }

  async exchangeOAuthCode() {
    throw new Error(`${this.provider} does not support OAuth code exchange`);
  }

  async refreshAccessToken() {
    throw new Error(`${this.provider} does not support token refresh`);
  }

  async discoverAssets() {
    return [];
  }

  async subscribePageOrForm() {
    return { subscribed: false };
  }

  verifyWebhook() {
    return true;
  }

  parseWebhookEvents() {
    return [];
  }

  async fetchLead({ externalId, payload }) {
    return payload ?? { id: externalId };
  }

  extractAnswers(raw) {
    if (raw && typeof raw.answers === 'object' && !Array.isArray(raw.answers)) {
      return raw.answers;
    }
    return {};
  }

  /**
   * Maps a raw platform lead payload into the CRM Lead schema using an optional
   * saved FieldMapping (FR-SC-03) and full source/attribution details (FR-SC-04).
   */
  mapLead(raw, context = {}) {
    const { hook = {}, mapping = null } = context;
    const rawAnswers = this.extractAnswers(raw);
    const mapped = applyFieldMapping(rawAnswers, mapping);

    const name =
      mapped.name ||
      raw.full_name ||
      raw.name ||
      [raw.first_name, raw.last_name].filter(Boolean).join(' ') ||
      `${this.displayName} lead`;

    return {
      name: String(name).trim().slice(0, 200),
      email: mapped.email ?? (raw.email ? String(raw.email).trim().toLowerCase() : null),
      phone: mapped.phone ?? (raw.phone ? String(raw.phone).trim() : null),
      company: mapped.company ?? (raw.company ? String(raw.company).trim() : null),
      message: mapped.message ?? null,
      value: typeof mapped.value === 'number' ? mapped.value : null,
      notes: mapped.notes ?? null,
      consent_marketing: Boolean(mapped.consent_marketing),
      answers: mapped.answers,
      custom_fields: mapped.custom_fields,
      source: this.provider,
      platform: this.provider,
      platform_lead_id: String(raw.id ?? hook.externalId ?? ''),
      page_id: hook.pageId ?? null,
      page_name: mapped.page_name ?? hook.pageName ?? null,
      form_id: hook.formId ?? raw.form_id ?? null,
      form_name: mapped.form_name ?? hook.formName ?? raw.form_name ?? null,
      campaign_id: raw.campaign_id ?? hook.campaignId ?? null,
      campaign: mapped.campaign ?? raw.campaign_name ?? hook.campaignName ?? null,
      adset_id: raw.adset_id ?? hook.adsetId ?? null,
      ad_set: mapped.ad_set ?? raw.adset_name ?? hook.adsetName ?? null,
      ad_id: raw.ad_id ?? hook.adId ?? null,
      ad_name: mapped.ad_name ?? raw.ad_name ?? hook.adName ?? null,
      utm_source: mapped.utm_source ?? raw.utm_source ?? null,
      utm_medium: mapped.utm_medium ?? raw.utm_medium ?? null,
      utm_campaign: mapped.utm_campaign ?? raw.utm_campaign ?? null,
      utm_content: mapped.utm_content ?? raw.utm_content ?? null,
      utm_term: mapped.utm_term ?? raw.utm_term ?? null,
      fbclid: mapped.fbclid ?? raw.fbclid ?? null,
      gclid: mapped.gclid ?? raw.gclid ?? null,
      ttclid: mapped.ttclid ?? raw.ttclid ?? null,
      li_fat_id: mapped.li_fat_id ?? raw.li_fat_id ?? null,
      click_id: mapped.click_id ?? raw.click_id ?? null,
      submission_time: raw.created_time ? new Date(raw.created_time) : new Date(),
      source_meta: {
        provider: this.provider,
        pageId: hook.pageId ?? null,
        formId: hook.formId ?? raw.form_id ?? null,
        campaignId: raw.campaign_id ?? null,
        campaignName: raw.campaign_name ?? null,
        adsetId: raw.adset_id ?? null,
        adId: raw.ad_id ?? null,
      },
    };
  }

  async pollLeads() {
    return [];
  }

  async backfillLeads(opts) {
    return this.pollLeads(opts);
  }

  async checkHealth({ connector }) {
    const now = Date.now();
    const expiresAt = connector.tokenExpiresAt ? new Date(connector.tokenExpiresAt).getTime() : null;
    if (!connector.accessToken && connector.status === 'disconnected') {
      return { status: 'disconnected', webhookStatus: connector.webhookStatus || 'inactive', error: 'Not connected' };
    }
    if (expiresAt && expiresAt <= now) {
      return { status: 'expired', webhookStatus: connector.webhookStatus || 'inactive', error: 'Access token has expired' };
    }
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    if (expiresAt && expiresAt - now <= sevenDays) {
      return {
        status: 'expiring',
        webhookStatus: connector.webhookStatus || 'active',
        error: `Access token expires in ${Math.max(1, Math.ceil((expiresAt - now) / (24 * 60 * 60 * 1000)))} day(s)`,
      };
    }
    return { status: 'connected', webhookStatus: connector.webhookStatus || 'active', error: null };
  }
}
