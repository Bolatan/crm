import { createHmac, timingSafeEqual } from 'node:crypto';
import { BaseConnector, BACKFILL_MAX_DAYS } from './base.js';
import { decryptSecret } from '../services/crypto.js';
import { safeKey } from '../services/mapping.js';

const DEFAULT_SCOPES = 'r_ads r_marketing_leadgen_automation';
const API_ROOT = 'https://api.linkedin.com/rest/';
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const SPONSORED = '(leadType:SPONSORED)';

export function linkedinScopes() {
  const requested = (process.env.LINKEDIN_OAUTH_SCOPES || DEFAULT_SCOPES).split(/[\s,]+/).filter(Boolean)
    .map((scope) => scope === 'r_ads_leadgen_automation' ? 'r_marketing_leadgen_automation' : scope);
  if (!requested.includes('r_marketing_leadgen_automation')) requested.push('r_marketing_leadgen_automation');
  if (!requested.includes('r_ads') && !requested.includes('rw_ads')) requested.push('r_ads');
  return [...new Set(requested)];
}

export function linkedinWebhookUrl() {
  const configured = process.env.LINKEDIN_WEBHOOK_URL;
  const url = configured ? new URL(configured) : new URL('/backend/webhooks/linkedin', process.env.LINKEDIN_REDIRECT_URI);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    throw new Error('LinkedIn webhook requires a public HTTPS URL');
  }
  return url.toString();
}

// LinkedIn returns numeric Long IDs. Preserve all large integers before JSON.parse can round them.
export function parseLinkedInJson(text) {
  if (!text) return {};
  return JSON.parse(text.replace(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, (token) =>
    /^-?\d{16,}$/.test(token) && !Number.isSafeInteger(Number(token)) ? JSON.stringify(token) : token));
}
const accountUrn = (id) => `urn:li:sponsoredAccount:${id}`;
const ownerQuery = (id) => `(sponsoredAccount:${encodeURIComponent(accountUrn(id))})`;
const tail = (value, prefix) => typeof value === 'string' && value.startsWith(prefix) ? value.slice(prefix.length) : value;
export const linkedinResponseId = (value) => value == null ? null : String(tail(String(value), 'urn:li:leadGenFormResponse:'));
export function linkedinAccountId(value) {
  const urn = typeof value === 'object' && value !== null ? value.sponsoredAccount : value;
  if (urn == null) return null;
  const id = String(tail(String(urn), 'urn:li:sponsoredAccount:'));
  return /^\d+$/.test(id) ? id : null;
}
export function linkedinFormId(value) {
  if (value == null) return null;
  const str = String(value);
  const versioned = /^urn:li:versionedLeadGenForm:\(urn:li:leadGenForm:([^,]+),\s*\d+\)$/.exec(str);
  return versioned ? versioned[1] : String(tail(str, 'urn:li:leadGenForm:'));
}
function versionId(value) {
  return /^urn:li:versionedLeadGenForm:\(urn:li:leadGenForm:[^,]+,\s*(\d+)\)$/.exec(String(value ?? ''))?.[1] ?? null;
}
function formUrn(raw) {
  return raw?.versionedLeadGenFormUrn ?? raw?.leadGenForm ?? raw?.leadForm ?? raw?.formId ?? raw?.form_id ?? null;
}
function localeText(value) {
  if (typeof value === 'string') return value;
  const values = value?.localized;
  return values?.en_US ?? (values ? Object.values(values)[0] : null);
}
function questionsFor(form) {
  return (form.content?.questions ?? []).map(q => ({
    key: safeKey(q.predefinedField || q.questionId || q.name || 'question'),
    questionId: q.questionId == null ? null : String(q.questionId),
    label: localeText(q.question) || localeText(q.name) || q.label || q.predefinedField || String(q.questionId ?? ''),
    type: q.predefinedField || 'CUSTOM',
    options: (q.questionDetails?.multipleChoiceQuestionDetails?.options ?? []).map(o => ({
      id: String(o.id), label: localeText(o.text) || o.label || String(o.id),
    })),
  }));
}
function apiUrl(path, query = '') {
  return API_ROOT + path + (query ? '?' + query : '');
}
async function request(token, path, { query = '', method = 'GET', body } = {}) {
  if (!token) throw new Error('LinkedIn access token not configured');
  const response = await fetch(apiUrl(path, query), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'LinkedIn-Version': process.env.LINKEDIN_API_VERSION || '202611',
      'X-Restli-Protocol-Version': '2.0.0',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  let data;
  try { data = parseLinkedInJson(text); } catch {
    if (response.ok) throw new Error(`Invalid JSON from LinkedIn ${path}`);
    data = {};
  }
  if (!response.ok) {
    const error = new Error(`LinkedIn ${path} (${response.status}): ${data.message || 'request failed'}`);
    error.status = response.status;
    throw error;
  }
  return { data, response };
}
async function list(token, path, query) {
  const results = [];
  for (let page = 0, start = 0; page < MAX_PAGES; page++) {
    const suffix = `${query}&count=${PAGE_SIZE}&start=${start}`;
    const { data } = await request(token, path, { query: suffix });
    if (!Array.isArray(data.elements)) throw new Error(`LinkedIn ${path} did not return elements`);
    const elements = data.elements;
    results.push(...elements);
    const next = data.paging?.links?.some(link => link.rel === 'next');
    const count = Number(data.paging?.count) || PAGE_SIZE;
    const total = data.paging?.total;
    if (!elements.length || (!next && (total != null ? start + elements.length >= Number(total) : elements.length < count))) return results;
    start += count;
  }
  throw new Error(`LinkedIn ${path} exceeded pagination limit; narrow the sync window`);
}

async function listAdAccounts(token) {
  const results = [];
  let next = null;
  const seen = new Set();
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = `q=search&pageSize=${PAGE_SIZE}` + (next ? `&pageToken=${encodeURIComponent(next)}` : '');
    const { data } = await request(token, 'adAccounts', { query });
    if (!Array.isArray(data.elements)) throw new Error('LinkedIn adAccounts did not return elements');
    results.push(...data.elements);
    next = data.metadata?.nextPageToken;
    if (!next) return results;
    if (seen.has(next)) throw new Error('LinkedIn adAccounts repeated pagination cursor');
    seen.add(next);
  }
  throw new Error('LinkedIn ad account discovery exceeded pagination limit');
}

export function linkedinChallenge(challengeCode, applicationId) {
  const secret = process.env.LINKEDIN_CLIENT_SECRET;
  if (!secret || typeof challengeCode !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(challengeCode) ||
    (applicationId && process.env.LINKEDIN_WEBHOOK_APPLICATION_ID && applicationId !== process.env.LINKEDIN_WEBHOOK_APPLICATION_ID)) return null;
  return { challengeCode, challengeResponse: createHmac('sha256', secret).update(challengeCode).digest('hex') };
}

export function summarizeLinkedInWebhooks(pages) {
  const enabled = (pages ?? []).filter(p => p.enabled);
  const errors = enabled.filter(p => p.webhookError).map(p => `${p.pageName || p.pageId}: ${p.webhookError}`);
  return {
    webhookStatus: errors.length ? 'error' : enabled.length && enabled.every(p => p.subscribedWebhook) ? 'active' : enabled.length ? 'pending' : 'inactive',
    healthError: errors.length ? errors.join('; ').slice(0, 1000) : null,
  };
}

export class LinkedInConnector extends BaseConnector {
  constructor() {
    super({
      provider: 'linkedin', displayName: 'LinkedIn Lead Gen Forms',
      description: 'OAuth integration for LinkedIn Sponsored Lead Gen Forms.',
      capabilities: { oauth: true, webhooks: true, polling: true, backfillDays: BACKFILL_MAX_DAYS, messaging: false },
    });
  }

  oauthConfigured() {
    return Boolean(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET && process.env.LINKEDIN_REDIRECT_URI);
  }

  getOAuthUrl({ state, redirectUri }) {
    const clientId = process.env.LINKEDIN_CLIENT_ID;
    const cb = redirectUri || process.env.LINKEDIN_REDIRECT_URI;
    if (!clientId || !cb) throw new Error('LINKEDIN_CLIENT_ID and LINKEDIN_REDIRECT_URI must be configured');
    const url = new URL('https://www.linkedin.com/oauth/v2/authorization');
    url.search = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: cb, state, scope: linkedinScopes().join(' ') }).toString();
    return url.toString();
  }

  async exchangeOAuthCode({ code, redirectUri }) {
    const clientId = process.env.LINKEDIN_CLIENT_ID;
    const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
    const cb = redirectUri || process.env.LINKEDIN_REDIRECT_URI;
    if (!clientId || !clientSecret || !cb) throw new Error('LinkedIn OAuth credentials and redirect URI must be configured');
    const res = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: cb, client_id: clientId, client_secret: clientSecret }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error(data.error_description || 'LinkedIn OAuth exchange failed');
    const scopes = typeof data.scope === 'string' ? data.scope.split(/[\s,]+/).filter(Boolean) : linkedinScopes();
    return {
      accountId: 'linkedin-ads', accountName: 'LinkedIn Campaign Manager', accessToken: data.access_token,
      refreshToken: data.refresh_token || null, expiresAt: new Date(Date.now() + Number(data.expires_in || 60 * 86400) * 1000), scopes,
    };
  }

  async discoverAssets({ accessToken }) {
    const token = decryptSecret(accessToken);
    const accounts = await listAdAccounts(token);
    const pages = [];
    for (const acc of accounts) {
      const id = linkedinAccountId(acc.id);
      if (!id) continue;
      const forms = await list(token, 'leadForms', `q=owner&owner=${ownerQuery(id)}`);
      pages.push({
        pageId: id, pageName: acc.name || `Ad Account ${id}`, enabled: true, subscribedWebhook: false,
        forms: forms.filter(f => f.id != null).map(f => ({
          formId: String(f.id), formName: f.name || `LinkedIn Form ${f.id}`,
          status: f.state || 'ACTIVE', placement: 'linkedin', enabled: true,
          linkedinVersionId: f.versionId == null ? null : String(f.versionId), questions: questionsFor(f),
        })),
      });
    }
    return pages;
  }

  async findSubscription({ pageId, token, webhook }) {
    const entries = await list(token, 'leadNotifications', `q=criteria&owner=(value:${ownerQuery(pageId)})&leadType=${SPONSORED}`);
    return entries.find(s => s.webhook === webhook && linkedinAccountId(s.owner) === String(pageId) &&
      s.leadType === 'SPONSORED' && !s.versionedForm && !s.versionedFormUrn && !s.associatedEntity) ?? null;
  }

  async subscribePageOrForm({ pageId, accessToken, connector }) {
    try {
      if (!linkedinAccountId(pageId)) throw new Error('Invalid LinkedIn sponsored account ID');
      const token = decryptSecret(accessToken || connector?.accessToken);
      const webhook = linkedinWebhookUrl();
      let existing = await this.findSubscription({ pageId, token, webhook });
      if (existing) return { subscribed: true, subscriptionId: existing.id == null ? null : String(existing.id) };
      try {
        const { data, response } = await request(token, 'leadNotifications', { method: 'POST',
          body: { webhook, owner: { sponsoredAccount: accountUrn(pageId) }, leadType: 'SPONSORED' } });
        const id = response.headers.get('x-restli-id') || data.id;
        return { subscribed: true, subscriptionId: id == null ? null : String(id) };
      } catch (error) {
        if (error.status !== 409) throw error;
        existing = await this.findSubscription({ pageId, token, webhook });
        if (!existing) throw error;
        return { subscribed: true, subscriptionId: existing.id == null ? null : String(existing.id) };
      }
    } catch (error) {
      return { subscribed: false, error: String(error.message || error).slice(0, 500) };
    }
  }

  async syncSubscriptions({ accessToken, pages }) {
    for (const page of pages ?? []) {
      if (!page.enabled) {
        page.subscribedWebhook = false;
        page.webhookError = null;
        continue;
      }
      const result = await this.subscribePageOrForm({ pageId: page.pageId, accessToken });
      page.subscribedWebhook = result.subscribed;
      page.webhookSubscriptionId = result.subscriptionId ?? null;
      page.webhookError = result.error ?? null;
    }
    return summarizeLinkedInWebhooks(pages);
  }

  async checkHealth({ connector }) {
    const base = await super.checkHealth({ connector });
    if (['disconnected', 'expired'].includes(base.status)) return base;
    const token = decryptSecret(connector.accessToken);
    if (!token) return { status: 'disconnected', webhookStatus: 'inactive', error: 'LinkedIn access token is missing' };
    if (!connector.pages?.length) return { status: base.status, webhookStatus: 'error', error: 'No LinkedIn advertising accounts found. Verify permissions and use Discover.' };
    let unauthorized = false;
    for (const page of connector.pages ?? []) {
      if (!page.enabled) continue;
      try {
        const existing = await this.findSubscription({ pageId: page.pageId, token, webhook: linkedinWebhookUrl() });
        page.subscribedWebhook = Boolean(existing);
        page.webhookSubscriptionId = existing?.id == null ? null : String(existing.id);
        page.webhookError = existing ? null : 'Webhook subscription missing. Use Register Webhooks.';
      } catch (error) {
        unauthorized ||= error.status === 401;
        page.subscribedWebhook = false;
        page.webhookError = String(error.message || error).slice(0, 500);
      }
    }
    const summary = summarizeLinkedInWebhooks(connector.pages);
    return { status: unauthorized ? 'revoked' : base.status, webhookStatus: summary.webhookStatus,
      error: summary.healthError || base.error };
  }

  verifyWebhook(req) {
    const secret = process.env.LINKEDIN_CLIENT_SECRET;
    const given = req.get('x-li-signature');
    if (!secret || !req.rawBody || typeof given !== 'string' || !/^[0-9a-f]{64}$/.test(given)) return false;
    const expected = createHmac('sha256', secret).update('hmacsha256=').update(req.rawBody).digest('hex');
    return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  }

  parseWebhookEvents(body) {
    const items = Array.isArray(body) ? body : Array.isArray(body?.events) ? body.events : [body];
    return items.flatMap(item => {
      if (!item || item.leadType && item.leadType !== 'SPONSORED' || item.leadAction && item.leadAction !== 'CREATED') return [];
      const responseId = linkedinResponseId(item.leadGenFormResponse || item.id || item.responseId);
      const pageId = linkedinAccountId(item.owner ?? item.accountId);
      const formId = linkedinFormId(formUrn(item));
      if (!responseId || !pageId || !formId) return [];
      // Include occurredAt for distinct notification actions; the CRM Lead uses the bare response ID.
      const externalId = item.occurredAt != null ? `${responseId}@${item.occurredAt}` : responseId;
      return [{ externalId, formId, pageId, payload: { ...item, linkedinResponseId: responseId, pageId, formId } }];
    });
  }

  async enrichLead(raw, token, form, cache = new Map()) {
    const urn = formUrn(raw);
    const id = linkedinFormId(urn) ?? form?.formId;
    const version = versionId(urn);
    if (raw.linkedinQuestions) return raw;
    let questions = form?.questions;
    let name = form?.formName;
    if (id && (!questions?.length || !questions.every(q => q.questionId != null) ||
      (version != null && String(form?.linkedinVersionId) !== version))) {
      const key = `${id}:${version || ''}`;
      if (!cache.has(key)) cache.set(key, request(token, `leadForms/${encodeURIComponent(id)}`).then(({ data }) => data));
      const definition = await cache.get(key);
      // Do not guess mappings using a different version of a lead form.
      questions = version != null && definition.versionId != null && String(definition.versionId) !== version ? [] : questionsFor(definition);
      name = definition.name ?? name;
    }
    return { ...raw, linkedinQuestions: questions ?? [], form_name: name ?? raw.form_name };
  }

  async fetchLead({ externalId, connector, payload }) {
    const token = decryptSecret(connector?.accessToken) || process.env.LINKEDIN_ACCESS_TOKEN;
    const id = linkedinResponseId(payload?.linkedinResponseId || payload?.leadGenFormResponse || payload?.id || externalId);
    if (!id) throw new Error('Missing LinkedIn lead response ID');
    const raw = payload?.formResponse || payload?.answers ? payload :
      (await request(token, `leadFormResponses/${encodeURIComponent(id)}`)).data;
    const pageId = linkedinAccountId(raw.owner) ?? payload?.pageId;
    const formId = linkedinFormId(formUrn(raw)) ?? payload?.formId;
    if (payload?.pageId && pageId !== payload.pageId || payload?.formId && formId !== payload.formId) {
      throw new Error('LinkedIn lead response does not match the webhook account/form');
    }
    if (raw.leadType && raw.leadType !== 'SPONSORED') throw new Error('Unsupported LinkedIn lead type');
    const form = connector?.pages?.find(p => String(p.pageId) === String(pageId))?.forms?.find(f => String(f.formId) === String(formId));
    return this.enrichLead({ ...raw, id: linkedinResponseId(raw.id || id) }, token, form);
  }

  extractAnswers(raw) {
    const answers = raw?.formResponse?.answers ?? raw?.answers ?? [];
    if (!Array.isArray(answers)) return answers && typeof answers === 'object' ? answers : {};
    const defs = new Map((raw.linkedinQuestions ?? []).filter(q => q.questionId != null).map(q => [String(q.questionId), q]));
    const out = Object.create(null);
    for (const answer of answers) {
      const q = defs.get(String(answer.questionId));
      const key = safeKey(q?.key || answer.fieldName || answer.name || answer.questionId || 'question');
      const choices = answer.answerDetails?.multipleChoiceAnswer?.options;
      const val = answer.answerDetails?.textQuestionAnswer?.answer ??
        (Array.isArray(choices) ? choices.map(id => q?.options?.find(o => String(o.id) === String(id))?.label ?? String(id)) : undefined) ??
        answer.answerDetails?.singleSelectQuestionAnswer?.selectedOption ?? answer.value ?? answer.answer;
      if (val !== undefined && val !== null) out[key] = Array.isArray(val) ? val.join(', ') : val;
    }
    for (const consent of raw?.formResponse?.consentResponses ?? []) {
      if (consent.consentId != null && typeof consent.accepted === 'boolean') out[safeKey(`consent_${consent.consentId}`)] = consent.accepted;
    }
    return out;
  }

  mapLead(raw, context = {}) {
    const hook = context.hook ?? {};
    const pageId = linkedinAccountId(raw.owner) ?? hook.pageId ?? null;
    const formId = linkedinFormId(formUrn(raw)) ?? hook.formId ?? null;
    const campaign = raw.leadMetadataInfo?.sponsoredLeadMetadataInfo?.campaign;
    const creative = raw.associatedEntityInfo?.associatedCreative;
    const campaignUrn = raw.leadMetadata?.sponsoredLeadMetadata?.campaign ?? campaign?.id;
    const creativeUrn = raw.associatedEntity?.associatedCreative ?? creative?.id;
    const base = super.mapLead({
      ...raw, id: linkedinResponseId(raw.id || hook.linkedinResponseId || hook.externalId),
      created_time: raw.submittedAt != null ? new Date(Number(raw.submittedAt)) : raw.created_time,
      form_id: formId, campaign_id: tail(campaignUrn, 'urn:li:sponsoredCampaign:') ?? raw.campaign_id,
      campaign_name: campaign?.name ?? raw.campaignName ?? raw.campaign,
      adset_name: raw.campaignGroupName ?? raw.adset_name,
      ad_id: tail(creativeUrn, 'urn:li:sponsoredCreative:') ?? raw.ad_id,
      ad_name: creative?.name ?? raw.creativeName ?? raw.ad_name,
      li_fat_id: raw.li_fat_id ?? raw.clickId ?? null,
    }, { ...context, hook: { ...hook, pageId, formId, pageName: raw.ownerInfo?.sponsoredAccountInfo?.name ?? hook.pageName } });
    return { ...base, source: 'linkedin', platform: 'linkedin',
      source_meta: { ...base.source_meta, testLead: raw.testLead === true, versionedFormUrn: formUrn(raw) } };
  }

  async pollLeads({ connector, page, form, since, pollCache = new Map() }) {
    const token = decryptSecret(connector?.accessToken) || process.env.LINKEDIN_ACCESS_TOKEN;
    const start = since ? new Date(since).getTime() : Date.now() - 10 * 60 * 1000;
    if (!Number.isFinite(start)) throw new Error('Invalid LinkedIn sync start time');
    // Owner finder deliberately includes all versions. Filter the form ID locally.
    const cacheKey = `linkedin:${page.pageId}:${start}`;
    if (!pollCache.has(cacheKey)) pollCache.set(cacheKey, list(token, 'leadFormResponses',
      `q=owner&owner=${ownerQuery(page.pageId)}&leadType=${SPONSORED}&submittedAtTimeRange=(start:${start},end:${Date.now()})&limitedToTestLeads=false`));
    const items = await pollCache.get(cacheKey);
    const cache = new Map();
    const result = [];
    for (const item of items) {
      if (!item.id || linkedinFormId(formUrn(item)) !== String(form.formId) ||
        (item.owner && linkedinAccountId(item.owner) !== String(page.pageId))) continue;
      const raw = await this.enrichLead({ ...item, id: linkedinResponseId(item.id) }, token, form, cache);
      result.push({ externalId: raw.id, formId: form.formId, pageId: page.pageId, raw,
        hook: { pageId: page.pageId, pageName: page.pageName, formId: form.formId, formName: form.formName } });
    }
    return result;
  }
}
