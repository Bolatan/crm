import { BaseConnector, BACKFILL_MAX_DAYS } from './base.js';
import { decryptSecret, verifyHmacSignature } from '../services/crypto.js';
import { safeKey } from '../services/mapping.js';

export class LinkedInConnector extends BaseConnector {
  constructor() {
    super({
      provider: 'linkedin',
      displayName: 'LinkedIn Lead Gen Forms',
      description: 'OAuth integration for LinkedIn Sponsored Content & Message Ad Lead Gen Forms.',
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
      process.env.LINKEDIN_CLIENT_ID &&
        process.env.LINKEDIN_CLIENT_SECRET &&
        process.env.LINKEDIN_REDIRECT_URI,
    );
  }

  getOAuthUrl({ state, redirectUri }) {
    const clientId = process.env.LINKEDIN_CLIENT_ID;
    const cb = redirectUri || process.env.LINKEDIN_REDIRECT_URI;
    if (!clientId || !cb) {
      throw new Error('LINKEDIN_CLIENT_ID and LINKEDIN_REDIRECT_URI must be configured');
    }
    const url = new URL('https://www.linkedin.com/oauth/v2/authorization');
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', cb);
    url.searchParams.set('state', state);
    url.searchParams.set('scope', process.env.LINKEDIN_OAUTH_SCOPES || 'r_ads r_ads_leadgen_automation rw_conversions w_member_social w_organization_social');
    return url.toString();
  }

  async exchangeOAuthCode({ code, redirectUri }) {
    const clientId = process.env.LINKEDIN_CLIENT_ID;
    const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
    const cb = redirectUri || process.env.LINKEDIN_REDIRECT_URI;
    if (!clientId || !clientSecret || !cb) {
      throw new Error('LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, and LINKEDIN_REDIRECT_URI must be configured');
    }

    const res = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: cb,
        client_id: clientId,
        client_secret: clientSecret,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || 'LinkedIn OAuth exchange failed');
    }
    return {
      accountId: 'linkedin-ads',
      accountName: 'LinkedIn Campaign Manager',
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      expiresAt: new Date(Date.now() + Number(data.expires_in || 60 * 24 * 3600) * 1000),
      scopes: (process.env.LINKEDIN_OAUTH_SCOPES || 'r_ads r_ads_leadgen_automation rw_conversions w_member_social w_organization_social').split(/\\s+/),
    };
  }

  async discoverAssets({ accessToken }) {
    const token = decryptSecret(accessToken);
    if (!token) throw new Error('LinkedIn access token is missing');
    const headers = {
      Authorization: `Bearer ${token}`,
      'LinkedIn-Version': process.env.LINKEDIN_API_VERSION || '202501',
      'X-Restli-Protocol-Version': '2.0.0',
    };

    const accRes = await fetch('https://api.linkedin.com/rest/adAccounts?q=search', {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    const accJson = await accRes.json().catch(() => ({}));
    if (!accRes.ok) {
      throw new Error(accJson.message || `LinkedIn adAccounts failed (${accRes.status})`);
    }

    const pages = [];
    for (const acc of accJson.elements ?? []) {
      const accountUrn = `urn:li:sponsoredAccount:${acc.id}`;
      const formUrl = new URL('https://api.linkedin.com/rest/leadForms');
      formUrl.searchParams.set('q', 'owner');
      formUrl.searchParams.set('owner', `(sponsoredAccount:${accountUrn})`);
      const formRes = await fetch(formUrl, { headers, signal: AbortSignal.timeout(10_000) });
      const formJson = await formRes.json().catch(() => ({ elements: [] }));

      const forms = (formJson.elements ?? []).map((f) => ({
        formId: String(f.id),
        formName: f.name || `LinkedIn Form ${f.id}`,
        status: f.state || 'ACTIVE',
        placement: 'linkedin',
        enabled: true,
        questions: (f.content?.questions ?? []).map((q) => ({
          key: safeKey(q.predefinedField || q.questionId || q.name?.localized?.en_US || 'question'),
          label: q.name?.localized?.en_US || q.predefinedField || String(q.questionId || ''),
          type: q.predefinedField || 'CUSTOM',
        })),
      }));

      pages.push({
        pageId: String(acc.id),
        pageName: acc.name || `Ad Account ${acc.id}`,
        enabled: true,
        subscribedWebhook: true,
        forms,
      });
    }
    return pages;
  }

  verifyWebhook(req) {
    const secret = process.env.LINKEDIN_CLIENT_SECRET;
    if (!secret) return false;
    return verifyHmacSignature(req.rawBody, req.get('x-li-signature'), secret, { prefix: 'hmacsha256=' });
  }

  parseWebhookEvents(body) {
    const items = Array.isArray(body?.events) ? body.events : body?.leadGenFormResponse ? [body] : body?.id ? [body] : [];
    return items
      .map((item) => {
        const id = item.leadGenFormResponse || item.id || item.responseId;
        if (!id) return null;
        return {
          externalId: String(id),
          formId: item.leadForm ? String(item.leadForm).split(':').pop() : item.formId ?? null,
          pageId: item.owner ? String(item.owner).split(':').pop() : item.accountId ?? null,
          payload: item,
        };
      })
      .filter(Boolean);
  }

  async fetchLead({ externalId, connector, payload }) {
    if (payload?.formResponse || payload?.answers) return payload;
    const token = decryptSecret(connector?.accessToken) || process.env.LINKEDIN_ACCESS_TOKEN;
    if (!token) throw new Error('LinkedIn access token not configured');

    const res = await fetch(
      `https://api.linkedin.com/rest/leadFormResponses/${encodeURIComponent(externalId)}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          'LinkedIn-Version': process.env.LINKEDIN_API_VERSION || '202501',
          'X-Restli-Protocol-Version': '2.0.0',
        },
        signal: AbortSignal.timeout(10_000),
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || `LinkedIn API ${res.status}`);
    return body;
  }

  extractAnswers(raw) {
    const out = {};
    const answers = raw?.formResponse?.answers ?? raw?.answers ?? [];
    if (Array.isArray(answers)) {
      for (const a of answers) {
        const key = safeKey(a.questionId || a.fieldName || a.name || 'question');
        const val =
          a.answerDetails?.textQuestionAnswer?.answer ??
          a.answerDetails?.singleSelectQuestionAnswer?.selectedOption ??
          a.value ??
          a.answer ??
          '';
        out[key] = Array.isArray(val) ? val.join(', ') : val;
      }
    } else if (answers && typeof answers === 'object') {
      Object.assign(out, answers);
    }
    return out;
  }

  mapLead(raw, context = {}) {
    const base = super.mapLead(
      {
        ...raw,
        id: raw.id || context.hook?.externalId,
        created_time: raw.submittedAt ? new Date(raw.submittedAt) : raw.created_time,
        form_id: raw.leadForm ? String(raw.leadForm).split(':').pop() : raw.form_id,
        campaign_name: raw.campaignName ?? raw.campaign,
        adset_name: raw.campaignGroupName ?? raw.adset_name,
        ad_name: raw.creativeName ?? raw.ad_name,
        li_fat_id: raw.li_fat_id ?? raw.clickId ?? null,
      },
      context,
    );
    return {
      ...base,
      source: 'linkedin',
      platform: 'linkedin',
    };
  }

  async pollLeads({ connector, page, form, since }) {
    const token = decryptSecret(connector?.accessToken) || process.env.LINKEDIN_ACCESS_TOKEN;
    if (!token) throw new Error('LinkedIn access token not configured');

    const startMs = since ? new Date(since).getTime() : Date.now() - 10 * 60 * 1000;
    const url = new URL('https://api.linkedin.com/rest/leadFormResponses');
    url.searchParams.set('q', 'owner');
    url.searchParams.set('owner', `(sponsoredAccount:urn:li:sponsoredAccount:${page.pageId})`);
    url.searchParams.set('leadType', '(leadType:SPONSORED)');
    url.searchParams.set('submittedAtTimeRange', `(start:${startMs})`);

    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        'LinkedIn-Version': process.env.LINKEDIN_API_VERSION || '202501',
        'X-Restli-Protocol-Version': '2.0.0',
      },
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || `LinkedIn poll ${res.status}`);

    return (body.elements ?? [])
      .filter((el) => !form?.formId || String(el.leadForm || '').endsWith(`:${form.formId}`))
      .map((el) => ({
        externalId: String(el.id),
        formId: form.formId,
        pageId: page.pageId,
        raw: el,
        hook: { pageId: page.pageId, pageName: page.pageName, formId: form.formId, formName: form.formName },
      }));
  }
}
