import {metaWebhookEvents} from '../oik/realtimeLeadRules.js';
import {confirmedSubscribe,appWebhookDiagnostic,pageWebhookDiagnostic} from '../oik/metaFormDiscoveryRules.js';
import { BaseConnector, BACKFILL_MAX_DAYS } from './base.js';
import { applyFieldMapping, safeKey } from '../services/mapping.js';
import { decryptSecret, verifyHmacSignature } from '../services/crypto.js';

const FULL_FIELDS =
  'created_time,id,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,field_data,platform,is_organic';
const BASIC_FIELDS = 'created_time,id,ad_id,form_id,field_data';

function graphVersion() {
  return process.env.META_GRAPH_VERSION || 'v25.0';
}

async function graphFetch(path, params = {}, options = {}) {
  const url = new URL(`https://graph.facebook.com/${graphVersion()}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  return fetch(url, { signal: AbortSignal.timeout(10_000), ...options });
}

export class MetaConnector extends BaseConnector {
  constructor() {
    super({
      provider: 'meta',
      displayName: 'Meta (Facebook & Instagram)',
      description:
        'OAuth connection for Facebook Pages, Instagram accounts, Lead Ads forms, and click-to-message conversations.',
      capabilities: {
        oauth: true,
        webhooks: true,
        polling: true,
        backfillDays: BACKFILL_MAX_DAYS,
        messaging: true,
      },
    });
  }

  oauthConfigured() {
    return Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.META_OAUTH_REDIRECT_URI);
  }

  getOAuthUrl({ state, redirectUri }) {
    const appId = process.env.META_APP_ID;
    const cb = redirectUri || process.env.META_OAUTH_REDIRECT_URI;
    if (!appId || !cb) throw new Error('META_APP_ID and META_OAUTH_REDIRECT_URI must be configured');
    const url = new URL(`https://www.facebook.com/${graphVersion()}/dialog/oauth`);
    url.searchParams.set('client_id', appId);
    url.searchParams.set('redirect_uri', cb);
    url.searchParams.set('state', state);
    url.searchParams.set(
      'scope',
      process.env.META_OAUTH_SCOPES || 'pages_show_list,pages_read_engagement,pages_manage_metadata,pages_manage_posts,leads_retrieval,pages_manage_ads,ads_management,instagram_basic,instagram_content_publish,instagram_manage_messages,pages_messaging,whatsapp_business_messaging,whatsapp_business_management',
    );
    return url.toString();
  }

  async exchangeOAuthCode({ code, redirectUri }) {
    const appId = process.env.META_APP_ID;
    const appSecret = process.env.META_APP_SECRET;
    const cb = redirectUri || process.env.META_OAUTH_REDIRECT_URI;
    if (!appId || !appSecret || !cb) {
      throw new Error('META_APP_ID, META_APP_SECRET, and META_OAUTH_REDIRECT_URI must be configured');
    }

    const tokenRes = await graphFetch('oauth/access_token', {
      client_id: appId,
      client_secret: appSecret,
      redirect_uri: cb,
      code,
    });
    const shortData = await tokenRes.json();
    if (!tokenRes.ok || !shortData.access_token) {
      throw new Error(shortData?.error?.message || 'Meta OAuth code exchange failed');
    }

    // Exchange for a long-lived user token (~60 days)
    const longRes = await graphFetch('oauth/access_token', {
      grant_type: 'fb_exchange_token',
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortData.access_token,
    });
    const longData = await longRes.json().catch(() => ({}));
    const accessToken = longData.access_token || shortData.access_token;
    const expiresIn = Number(longData.expires_in || shortData.expires_in || 60 * 24 * 3600);

    const meRes = await graphFetch('me', { fields: 'id,name', access_token: accessToken });
    const me = await meRes.json().catch(() => ({}));

    return {
      accountId: me.id ? String(me.id) : null,
      accountName: me.name || 'Meta Business Account',
      accessToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000),
      scopes: ['pages_show_list', 'leads_retrieval', 'pages_read_engagement', 'instagram_basic'],
    };
  }

  async discoverAssets({ accessToken, strictPageToken=false, strictLeadForms=false }) {
    const token = decryptSecret(accessToken);
    if (!token) throw new Error('Meta access token is missing');

    const pagesRes = await graphFetch('me/accounts', {
      fields: 'id,name,access_token,instagram_business_account{id,username}',
      limit: 100,
      access_token: token,
    });
    const pagesJson = await pagesRes.json();
    if (!pagesRes.ok) {
      throw new Error(pagesJson?.error?.message || `Failed to list Meta pages (${pagesRes.status})`);
    }

    if(strictLeadForms&&(!Array.isArray(pagesJson.data)||pagesJson.paging?.next))throw new Error('Meta page discovery incomplete');
    const pages = [];
    for (const p of pagesJson.data ?? []) {
      const pageToken = p.access_token || token;
      const formsRes = await graphFetch(`${encodeURIComponent(p.id)}/leadgen_forms`, {
        fields: 'id,name,status,questions,created_time',
        limit: 100,
        access_token: pageToken,
      });
      const formsJson = await formsRes.json().catch(() => ({ data: [] }));
      if(strictLeadForms&&(!formsRes.ok||!Array.isArray(formsJson.data)||formsJson.paging?.next))throw new Error('Meta lead form discovery incomplete');
      const hasIg = Boolean(p.instagram_business_account?.id);

      const forms = (formsJson.data ?? []).map((f) => ({
        formId: String(f.id),
        formName: f.name || `Form ${f.id}`,
        status: f.status || 'ACTIVE',
        placement: hasIg ? 'both' : 'facebook',
        enabled: true,
        questions: (f.questions ?? []).map((q) => ({
          key: safeKey(q.key || q.type || q.label),
          label: q.label || q.key || q.type || '',
          type: q.type || 'CUSTOM',
        })),
      }));

      pages.push({
        pageId: String(p.id),
        pageName: p.name || `Page ${p.id}`,
        pageAccessToken: strictPageToken ? (p.access_token || null) : pageToken,
        instagramAccountId: p.instagram_business_account?.id ? String(p.instagram_business_account.id) : null,
        instagramUsername: p.instagram_business_account?.username || null,
        enabled: true,
        subscribedWebhook: false,
        forms,
      });
    }
    return pages;
  }

  async subscribePageOrForm({ pageId, pageAccessToken, leadOnly=false }) {
    const token = decryptSecret(pageAccessToken);
    if (!token) return { subscribed: false, error: 'Missing page access token' };
    const res = await graphFetch(
      `${encodeURIComponent(pageId)}/subscribed_apps`,
      { subscribed_fields: leadOnly?'leadgen':'leadgen,messages,messaging_postbacks', access_token: token },
      { method: 'POST' },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !confirmedSubscribe(body)) {
      return { subscribed: false, error: body?.error?.message || `Webhook subscribe failed (${res.status})` };
    }
    return { subscribed: true };
  }

  // Use the authorized Page's forms edge, not a user-supplied name or account.
  // Pagination is bounded and partial results are surfaced, not treated as complete.
  async discoverPageLeadForms({page,formId=null,deadline=Date.now()+6000}){
    const token=decryptSecret(page.pageAccessToken);if(!token)throw Error('No access token');
    const forms=[];let after=null;
    for(let i=0;i<4&&Date.now()<deadline;i++){
      const response=await graphFetch(`${encodeURIComponent(page.pageId)}/leadgen_forms`,{fields:'id,name,status,questions',limit:100,...(after?{after}:{})},{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(Math.max(1,Math.min(4000,deadline-Date.now())))});
      if(!response.ok){const e=Error('Graph API '+response.status+': request failed');e.providerCode=Number((await response.json().catch(()=>({})))?.error?.code);throw e;}
      const body=await response.json();if(!Array.isArray(body.data))throw Error('Meta lead response incomplete');
      for(const raw of body.data){
       if(!raw?.id)continue;
       const id=String(raw.id);if(formId&&id!==formId)continue;
       forms.push({formId:id,formName:String(raw.name||'Form '+id).slice(0,200),status:raw.status||'ACTIVE',placement:page.instagramAccountId?'both':'facebook',questions:(Array.isArray(raw.questions)?raw.questions:[]).filter(q=>q&&(q.key||q.type||q.label)).map(q=>({key:safeKey(q.key||q.type||q.label),label:q.label||q.key||q.type||'',type:q.type||'CUSTOM'}))});
       if(formId)return {forms,complete:true};
      }
      if(!body.paging?.next)return {forms,complete:true};
      if(!body.paging?.cursors?.after)break;after=body.paging.cursors.after;
    }
    return {forms,complete:false};
  }

  async checkLeadWebhookApp(origins){
    const appId=process.env.META_APP_ID,secret=process.env.META_APP_SECRET;
    if(!appId||!secret||!process.env.META_VERIFY_TOKEN)return {state:'environment_missing',callback:null};
    try{const r=await graphFetch(encodeURIComponent(appId)+'/subscriptions',{},{headers:{Authorization:'Bearer '+appId+'|'+secret},signal:AbortSignal.timeout(6000)});return r.ok?appWebhookDiagnostic(await r.json(),origins):{state:'unavailable',callback:null};}catch{return {state:'unavailable',callback:null};}
  }
  async checkLeadWebhookPage(page){
    try{const token=decryptSecret(page.pageAccessToken),appId=process.env.META_APP_ID;if(!token||!appId)return 'unavailable';const r=await graphFetch(encodeURIComponent(page.pageId)+'/subscribed_apps',{limit:100},{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(6000)});return r.ok?pageWebhookDiagnostic(await r.json(),appId):'unavailable';}catch{return 'unavailable';}
  }

  verifyWebhook(req) {
    const secret = process.env.META_APP_SECRET;
    if (!secret) return false;
    return verifyHmacSignature(req.rawBody, req.get('x-hub-signature-256'), secret);
  }

  parseWebhookEvents(body) { return metaWebhookEvents(body); }

  async fetchLead({ externalId, connector, payload }) {
    let token = null;
    const pageId = payload?.page_id ? String(payload.page_id) : null;
    if (connector?.pages?.length && pageId) {
      const page = connector.pages.find((p) => p.pageId === pageId);
      if (page?.pageAccessToken) token = decryptSecret(page.pageAccessToken);
    }
    if (!token && connector?.accessToken) token = decryptSecret(connector.accessToken);
    if (!token) token = process.env.META_PAGE_ACCESS_TOKEN;

    if (!token) throw new Error('META_PAGE_ACCESS_TOKEN or connected Meta OAuth token must be set');

    const fields = process.env.META_LEAD_FIELDS || FULL_FIELDS;
    let res = await graphFetch(externalId, { fields, access_token: token });
    if (res.status === 400) {
      res = await graphFetch(externalId, { fields: BASIC_FIELDS, access_token: token });
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const error=new Error(`Graph API ${res.status}: request failed`);error.providerCode=Number(body?.error?.code);throw error;
    }
    return res.json();
  }

  extractAnswers(raw) {
    const answers = {};
    for (const f of raw?.field_data ?? []) {
      answers[safeKey(f.name)] = (f.values ?? []).join(', ');
    }
    return answers;
  }

  mapLead(raw, context = {}) {
    const hook = context.hook ?? {};
    const mapping = context.mapping ?? null;
    const rawAnswers = this.extractAnswers(raw);
    const mapped = applyFieldMapping(rawAnswers, mapping);

    const name =
      mapped.name ||
      rawAnswers.full_name ||
      [rawAnswers.first_name, rawAnswers.last_name].filter(Boolean).join(' ') ||
      'Meta lead';

    const platform = raw.platform === 'ig' ? 'instagram' : 'facebook';
    const pageName =
      mapped.page_name || hook.pageName || (hook.page_id ? String(hook.page_id) : null);

    return {
      name,
      email: mapped.email ?? rawAnswers.email?.toLowerCase() ?? null,
      phone: mapped.phone ?? rawAnswers.phone_number ?? null,
      company: mapped.company ?? rawAnswers.company_name ?? null,
      message: mapped.message ?? null,
      value: typeof mapped.value === 'number' ? mapped.value : null,
      notes: mapped.notes ?? null,
      consent_marketing: Boolean(mapped.consent_marketing),
      answers: mapped.answers,
      custom_fields: mapped.custom_fields,
      source: platform,
      platform,
      platform_lead_id: String(raw.id),
      page_id: hook.page_id ? String(hook.page_id) : hook.pageId ?? null,
      page_name: pageName,
      form_id: String(raw.form_id ?? hook.form_id ?? hook.formId ?? '') || null,
      form_name: mapped.form_name || hook.formName || String(raw.form_id ?? hook.form_id ?? '') || null,
      campaign_id: raw.campaign_id ?? null,
      campaign: mapped.campaign ?? raw.campaign_name ?? null,
      adset_id: raw.adset_id ?? hook.adgroup_id ?? null,
      ad_set: mapped.ad_set ?? raw.adset_name ?? null,
      ad_id: raw.ad_id ?? hook.ad_id ?? null,
      ad_name: mapped.ad_name ?? raw.ad_name ?? null,
      utm_source: mapped.utm_source ?? null,
      utm_medium: mapped.utm_medium ?? null,
      utm_campaign: mapped.utm_campaign ?? null,
      utm_content: mapped.utm_content ?? null,
      utm_term: mapped.utm_term ?? null,
      fbclid: mapped.fbclid ?? null,
      submission_time: raw.created_time ? new Date(raw.created_time) : null,
      source_meta: {
        provider: 'meta',
        pageId: hook.page_id ? String(hook.page_id) : hook.pageId ?? null,
        formId: raw.form_id ?? hook.form_id ?? hook.formId ?? null,
        campaignId: raw.campaign_id,
        campaignName: raw.campaign_name,
        adsetId: raw.adset_id ?? hook.adgroup_id,
        adId: raw.ad_id ?? hook.ad_id,
      },
    };
  }

  async pollLeads({ connector, page, form, since, strictComplete=false }) {
    const token = decryptSecret(page?.pageAccessToken || connector.accessToken) || process.env.META_PAGE_ACCESS_TOKEN;
    if (!token) throw new Error('No access token available to poll Meta form');

    const sinceEpoch = since ? Math.floor(new Date(since).getTime() / 1000) : null;
    const params = {
      fields: FULL_FIELDS,
      limit: 100,
      access_token: token,
    };
    if (sinceEpoch) {
      params.filtering = JSON.stringify([{ field: 'time_created', operator: 'GREATER_THAN', value: sinceEpoch - 1 }]);
    }

    const collected = [];
    let nextUrl = null;
    let pagesVisited = 0;

    do {
      const res = nextUrl
        ? await fetch(nextUrl, { signal: AbortSignal.timeout(10_000) })
        : await graphFetch(`${encodeURIComponent(form.formId)}/leads`, params);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        const error=new Error(`Graph poll ${res.status}: request failed`);
        error.providerCode=Number(body?.error?.code);throw error;
      }
      if(strictComplete&&!Array.isArray(body.data))throw new Error("Meta lead response incomplete");
      for (const item of body.data ?? []) {
        collected.push({
          externalId: String(item.id),
          formId: form.formId,
          pageId: page.pageId,
          raw: item,
          hook: {
            page_id: page.pageId,
            pageName: page.pageName,
            form_id: form.formId,
            formName: form.formName,
          },
        });
      }
      nextUrl = body?.paging?.next ?? null;
      pagesVisited += 1;
    } while (nextUrl && pagesVisited < 25);
    if(nextUrl&&strictComplete)throw new Error('Meta lead pagination limit reached; narrow the sync window');

    return collected;
  }

  async checkHealth({ connector }) {
    const base = await super.checkHealth({ connector });
    if (base.status === 'disconnected' || base.status === 'expired') return base;

    const token = decryptSecret(connector.accessToken);
    if (!token) return base;

    try {
      const meRes = await graphFetch('me', { fields: 'id,name', access_token: token });
      if (meRes.status === 401 || meRes.status === 400) {
        const err = await meRes.json().catch(() => ({}));
        const code = err?.error?.code;
        if (code === 190 || meRes.status === 401) {
          return {
            status: 'revoked',
            webhookStatus: 'error',
            error: err?.error?.message || 'Meta permissions were revoked or token is invalid',
          };
        }
      }
      let webhookStatus = connector.webhookStatus || 'inactive';
      const enabledPages = (connector.pages ?? []).filter((p) => p.enabled);
      if (enabledPages.length) {
        const first = enabledPages[0];
        const pToken = decryptSecret(first.pageAccessToken) || token;
        const subRes = await graphFetch(`${encodeURIComponent(first.pageId)}/subscribed_apps`, {
          access_token: pToken,
        });
        if (subRes.ok) {
          const subJson = await subRes.json().catch(() => ({}));
          webhookStatus = (subJson.data ?? []).length > 0 ? 'active' : 'inactive';
        }
      }
      return { ...base, webhookStatus };
    } catch (err) {
      return {
        status: base.status === 'expiring' ? 'expiring' : 'error',
        webhookStatus: 'error',
        error: `Health probe failed: ${err?.message ?? err}`,
      };
    }
  }
}

