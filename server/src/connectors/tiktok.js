import { BaseConnector, BACKFILL_MAX_DAYS } from './base.js';
import { decryptSecret, verifyHmacSignature } from '../services/crypto.js';
import { safeKey } from '../services/mapping.js';

export class TikTokConnector extends BaseConnector {
  constructor() {
    super({
      provider: 'tiktok',
      displayName: 'TikTok Instant Forms',
      description: 'OAuth integration for TikTok Lead Generation Instant Forms with ttclid attribution.',
      capabilities: {
        oauth: true,
        webhooks: true,
        polling: true,
        backfillDays: BACKFILL_MAX_DAYS,
        messaging: false,
      },
    });
  }

  oauthConfigured() {
    return Boolean(
      process.env.TIKTOK_APP_ID &&
        process.env.TIKTOK_APP_SECRET &&
        process.env.TIKTOK_REDIRECT_URI,
    );
  }

  getOAuthUrl({ state, redirectUri }) {
    const appId = process.env.TIKTOK_APP_ID;
    const cb = redirectUri || process.env.TIKTOK_REDIRECT_URI;
    if (!appId || !cb) {
      throw new Error('TIKTOK_APP_ID and TIKTOK_REDIRECT_URI must be configured');
    }
    const url = new URL('https://business-api.tiktok.com/portal/auth');
    url.searchParams.set('app_id', appId);
    url.searchParams.set('redirect_uri', cb);
    url.searchParams.set('state', state);
    return url.toString();
  }

  async exchangeOAuthCode({ code }) {
    const appId = process.env.TIKTOK_APP_ID;
    const secret = process.env.TIKTOK_APP_SECRET;
    if (!appId || !secret) {
      throw new Error('TIKTOK_APP_ID and TIKTOK_APP_SECRET must be configured');
    }

    const res = await fetch('https://business-api.tiktok.com/open_api/v1.3/oauth2/access_token/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app_id: appId, secret, auth_code: code }),
      signal: AbortSignal.timeout(10_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.code !== 0 || !json.data?.access_token) {
      throw new Error(json.message || 'TikTok OAuth exchange failed');
    }
    const advId = json.data.advertiser_ids?.[0] ? String(json.data.advertiser_ids[0]) : 'tiktok-ads';
    return {
      accountId: advId,
      accountName: `TikTok Advertiser ${advId}`,
      accessToken: json.data.access_token,
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000 * 30),
      scopes: ['lead_generation'],
      config: { advertiserIds: json.data.advertiser_ids ?? [] },
    };
  }

  async discoverAssets({ accessToken, connector }) {
    const token = decryptSecret(accessToken);
    if (!token) throw new Error('TikTok access token is missing');
    const advertiserIds = connector?.config?.advertiserIds ?? (connector?.accountId ? [connector.accountId] : []);
    const pages = [];

    for (const advId of advertiserIds) {
      const url = new URL('https://business-api.tiktok.com/open_api/v1.3/page/get/');
      url.searchParams.set('advertiser_id', String(advId));
      url.searchParams.set('page_size', '50');
      const res = await fetch(url, {
        headers: { 'Access-Token': token },
        signal: AbortSignal.timeout(10_000),
      });
      const json = await res.json().catch(() => ({}));
      const forms = (json.data?.list ?? []).map((p) => ({
        formId: String(p.page_id),
        formName: p.title || `Instant Form ${p.page_id}`,
        status: p.status || 'ACTIVE',
        placement: 'tiktok',
        enabled: true,
        questions: [],
      }));

      pages.push({
        pageId: String(advId),
        pageName: `Advertiser ${advId}`,
        enabled: true,
        subscribedWebhook: true,
        forms,
      });
    }
    return pages;
  }

  verifyWebhook(req) {
    const secret = process.env.TIKTOK_APP_SECRET;
    if (!secret) return false;
    const sig = req.get('x-tiktok-signature') || req.get('tiktok-signature');
    return verifyHmacSignature(req.rawBody, sig, secret, { prefix: '' });
  }

  parseWebhookEvents(body) {
    const entries = Array.isArray(body?.entry) ? body.entry : body?.lead_id ? [body] : [];
    return entries
      .map((item) => {
        const id = item.lead_id || item.id;
        if (!id) return null;
        return {
          externalId: String(id),
          formId: item.page_id ? String(item.page_id) : item.form_id ?? null,
          pageId: item.advertiser_id ? String(item.advertiser_id) : null,
          payload: item,
        };
      })
      .filter(Boolean);
  }

  extractAnswers(raw) {
    const out = {};
    const fields = raw?.field_data ?? raw?.lead_fields ?? raw?.fields ?? [];
    if (Array.isArray(fields)) {
      for (const f of fields) {
        const key = safeKey(f.field_name || f.name || f.key || 'question');
        out[key] = f.field_value ?? f.value ?? (Array.isArray(f.values) ? f.values.join(', ') : '');
      }
    } else if (fields && typeof fields === 'object') {
      Object.assign(out, fields);
    }
    return out;
  }

  mapLead(raw, context = {}) {
    const base = super.mapLead(
      {
        ...raw,
        id: raw.lead_id || raw.id || context.hook?.externalId,
        created_time: raw.create_time ? new Date(Number(raw.create_time) * 1000) : raw.created_time,
        form_id: raw.page_id ?? raw.form_id,
        adset_id: raw.adgroup_id ?? raw.adset_id,
        adset_name: raw.adgroup_name ?? raw.adset_name,
        ttclid: raw.ttclid ?? null,
      },
      context,
    );
    return {
      ...base,
      source: 'tiktok',
      platform: 'tiktok',
    };
  }

  async pollLeads({ connector, page, form, since }) {
    const token = decryptSecret(connector?.accessToken) || process.env.TIKTOK_ACCESS_TOKEN;
    if (!token) throw new Error('TikTok access token not configured');

    const res = await fetch('https://business-api.tiktok.com/open_api/v1.3/lead/task/get/', {
      method: 'POST',
      headers: { 'Access-Token': token, 'content-type': 'application/json' },
      body: JSON.stringify({
        advertiser_id: page.pageId,
        page_id: form.formId,
        start_time: since ? Math.floor(new Date(since).getTime() / 1000) : undefined,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || (json.code !== undefined && json.code !== 0)) {
      throw new Error(json.message || `TikTok poll ${res.status}`);
    }

    return (json.data?.list ?? []).map((item) => ({
      externalId: String(item.lead_id || item.id),
      formId: form.formId,
      pageId: page.pageId,
      raw: item,
      hook: { pageId: page.pageId, pageName: page.pageName, formId: form.formId, formName: form.formName },
    }));
  }
}
