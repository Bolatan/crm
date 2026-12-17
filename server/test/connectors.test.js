import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'x'.repeat(40);
process.env.META_APP_SECRET = 'app-secret';
process.env.META_APP_ID = 'meta-app-1';
process.env.META_OAUTH_REDIRECT_URI = 'https://crm.example.com/backend/v1/connectors/meta/oauth/callback';
process.env.META_VERIFY_TOKEN = 'verify-me';
process.env.META_GRAPH_VERSION = 'v25.0';
process.env.LINKEDIN_CLIENT_SECRET = 'li-secret';
process.env.TIKTOK_APP_SECRET = 'tt-secret';
process.env.CRON_SECRET = 'cron-secret-value';
delete process.env.MONGODB_URI;

const { default: app } = await import('../src/app.js');
const { BaseConnector, BACKFILL_MAX_DAYS } = await import('../src/connectors/base.js');
const { MetaConnector } = await import('../src/connectors/meta.js');
const { LinkedInConnector } = await import('../src/connectors/linkedin.js');
const { TikTokConnector } = await import('../src/connectors/tiktok.js');
const { registerConnector, getConnectorAdapter, listConnectorAdapters } = await import('../src/connectors/registry.js');
const { applyFieldMapping } = await import('../src/services/mapping.js');
const { parseCsv } = await import('../src/services/csvImport.js');
const { computeBackoffMs } = await import('../src/services/ingestion.js');
const { extractMessagingEvents } = await import('../src/services/conversations.js');
const { createOAuthState, verifyOAuthState, encryptSecret, decryptSecret } = await import('../src/services/crypto.js');
const { default: Connector } = await import('../src/models/Connector.js');

const adminSession = () =>
  `crm_session=${jwt.sign({ role: 'admin' }, process.env.JWT_SECRET, { subject: '64b000000000000000000001' })}`;
const repSession = () =>
  `crm_session=${jwt.sign({ role: 'rep' }, process.env.JWT_SECRET, { subject: '64b000000000000000000002' })}`;

let server;
let base;
before(
  () =>
    new Promise((resolve) => {
      server = app.listen(0, () => {
        base = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    }),
);
after(() => server.close());

// ---------- FR-SC-01: Meta OAuth, state signing, asset discovery
test('Meta OAuth URL & signed state roundtrip and tamper protection', () => {
  const state = createOAuthState({ provider: 'meta', userId: 'u1' });
  const decoded = verifyOAuthState(state, 'meta');
  assert.equal(decoded.userId, 'u1');
  assert.equal(decoded.provider, 'meta');
  assert.throws(() => verifyOAuthState(state, 'linkedin'));
  assert.throws(() => verifyOAuthState(`${state}tamper`, 'meta'));

  const meta = new MetaConnector();
  const url = new URL(meta.getOAuthUrl({ state }));
  assert.equal(url.origin, 'https://www.facebook.com');
  assert.equal(url.searchParams.get('client_id'), 'meta-app-1');
  assert.match(url.searchParams.get('scope'), /leads_retrieval/);
  assert.match(url.searchParams.get('scope'), /instagram_basic/);
});

test('Meta discoverAssets fetches Pages, IG accounts, and Lead Forms', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/me/accounts')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'p1',
              name: 'OIK Page',
              access_token: 'page-tok',
              instagram_business_account: { id: 'ig1', username: 'oik_ig' },
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (u.pathname.endsWith('/p1/leadgen_forms')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'f1',
              name: 'Lekki Villas',
              status: 'ACTIVE',
              questions: [
                { key: 'full_name', label: 'Full Name', type: 'FULL_NAME' },
                { key: 'budget_tier', label: 'Budget Tier', type: 'CUSTOM' },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  };
  try {
    const meta = new MetaConnector();
    const pages = await meta.discoverAssets({ accessToken: encryptSecret('user-tok') });
    assert.equal(pages.length, 1);
    assert.equal(pages[0].instagramUsername, 'oik_ig');
    assert.equal(pages[0].forms[0].placement, 'both');
    assert.equal(pages[0].forms[0].questions[1].key, 'budget_tier');
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---------- FR-SC-02 & FR-SC-11: Polling & 90-day backfill
test('Meta pollLeads paginates and respects since filter', async () => {
  const realFetch = globalThis.fetch;
  const seenUrls = [];
  globalThis.fetch = async (url) => {
    seenUrls.push(new URL(url));
    return new Response(
      JSON.stringify({
        data: [{ id: 'lead-100', created_time: '2026-12-01T10:00:00+0000', field_data: [] }],
      }),
      { status: 200 },
    );
  };
  try {
    const meta = new MetaConnector();
    assert.equal(BACKFILL_MAX_DAYS, 90);
    const items = await meta.pollLeads({
      connector: { accessToken: encryptSecret('tok') },
      page: { pageId: 'p1', pageName: 'OIK Page' },
      form: { formId: 'f1', formName: 'Form 1' },
      since: new Date('2026-09-10T00:00:00Z'),
    });
    assert.equal(items.length, 1);
    assert.equal(items[0].externalId, 'lead-100');
    assert.match(seenUrls[0].searchParams.get('filtering'), /GREATER_THAN/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---------- FR-SC-03 & FR-SC-04: Field mapping + attribution
test('applyFieldMapping maps standard and custom form questions with transforms', () => {
  const mapping = {
    rules: [
      { sourceKey: 'contact_email', targetField: 'email', transform: 'lowercase' },
      { sourceKey: 'preferred_budget', targetField: 'value', transform: 'number' },
      { sourceKey: 'opt_in', targetField: 'consent_marketing', transform: 'boolean' },
      { sourceKey: 'location_interest', targetField: 'custom_fields.preferred_location', transform: 'trim' },
    ],
  };
  const out = applyFieldMapping(
    {
      first_name: 'Chidi',
      last_name: 'Nwosu',
      contact_email: ' CHIDI@EXAMPLE.COM ',
      preferred_budget: 'NGN 75,000,000',
      opt_in: 'yes',
      location_interest: 'Ikoyi',
    },
    mapping,
  );
  assert.equal(out.name, 'Chidi Nwosu');
  assert.equal(out.email, 'chidi@example.com');
  assert.equal(out.value, 75000000);
  assert.equal(out.consent_marketing, true);
  assert.equal(out.custom_fields.preferred_location, 'Ikoyi');
});

// ---------- FR-SC-06 & FR-SC-07: Backoff, secret encryption & health checks
test('computeBackoffMs doubles exponentially and caps at 1 hour', () => {
  assert.equal(computeBackoffMs(1), 60_000);
  assert.equal(computeBackoffMs(2), 120_000);
  assert.equal(computeBackoffMs(3), 240_000);
  assert.equal(computeBackoffMs(20), 3_600_000);
});

test('encryptSecret/decryptSecret roundtrip and Connector toJSON strips secrets', () => {
  const cipher = encryptSecret('super-secret-token');
  assert.ok(cipher.startsWith('enc:'));
  assert.equal(decryptSecret(cipher), 'super-secret-token');

  const doc = new Connector({
    provider: 'meta',
    name: 'Meta',
    accessToken: cipher,
    webhookSecret: encryptSecret('hook-sec'),
    pages: [{ pageId: '1', pageName: 'P1', pageAccessToken: cipher, forms: [] }],
  });
  const json = doc.toJSON();
  assert.equal(json.accessToken, undefined);
  assert.equal(json.webhookSecret, undefined);
  assert.equal(json.hasAccessToken, true);
  assert.equal(json.pages[0].pageAccessToken, undefined);
  assert.equal(json.pages[0].hasPageToken, true);
});

test('Connector health detects expiring, expired, and revoked tokens', async () => {
  const baseAdapter = new BaseConnector({ provider: 'test', displayName: 'Test' });
  const expiring = await baseAdapter.checkHealth({
    connector: { accessToken: 'tok', tokenExpiresAt: new Date(Date.now() + 2 * 86400_000), webhookStatus: 'active' },
  });
  assert.equal(expiring.status, 'expiring');

  const expired = await baseAdapter.checkHealth({
    connector: { accessToken: 'tok', tokenExpiresAt: new Date(Date.now() - 1000), webhookStatus: 'active' },
  });
  assert.equal(expired.status, 'expired');

  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { code: 190, message: 'Token revoked' } }), { status: 400 });
  try {
    const meta = new MetaConnector();
    const revoked = await meta.checkHealth({
      connector: { accessToken: encryptSecret('bad-tok'), tokenExpiresAt: new Date(Date.now() + 30 * 86400_000), pages: [] },
    });
    assert.equal(revoked.status, 'revoked');
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---------- FR-SC-08: CSV parsing & embeddable form script
test('parseCsv handles BOM, quoted commas, and escaped quotes', () => {
  const csv = '\uFEFFname,email,notes\r\n"Obi, Ada",ada@x.com,"Likes ""Ikoyi"" villas"\nTunde,t@x.com,Clean\n';
  const { headers, records } = parseCsv(csv);
  assert.deepEqual(headers, ['name', 'email', 'notes']);
  assert.equal(records.length, 2);
  assert.equal(records[0].name, 'Obi, Ada');
  assert.equal(records[0].notes, 'Likes "Ikoyi" villas');
});

test('embed form.js serves cross-origin script capturing UTM and click IDs', async () => {
  const res = await fetch(`${base}/backend/embed/form.js`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
  const body = await res.text();
  assert.match(body, /fbclid/);
  assert.match(body, /gclid/);
  assert.match(body, /ttclid/);
  assert.match(body, /li_fat_id/);
  assert.match(body, /\/backend\/v1\/leads\/capture/);
});

// ---------- FR-SC-09: LinkedIn & TikTok adapters
test('LinkedIn connector verifies HMAC signature and maps lead with attribution', () => {
  const li = new LinkedInConnector();
  const payload = JSON.stringify({ leadGenFormResponse: 'resp-1', formId: 'lf-1' });
  const sig = crypto.createHmac('sha256', 'li-secret').update('hmacsha256=').update(payload).digest('hex');
  const fakeReq = { rawBody: Buffer.from(payload), get: (h) => (h.toLowerCase() === 'x-li-signature' ? sig : undefined) };
  assert.equal(li.verifyWebhook(fakeReq), true);

  const mapped = li.mapLead({
    id: 'resp-1',
    submittedAt: 1796600000000,
    campaignName: 'Exec Homes',
    li_fat_id: 'li-click-99',
    formResponse: {
      answers: [
        { questionId: 'first_name', answerDetails: { textQuestionAnswer: { answer: 'Bola' } } },
        { questionId: 'last_name', answerDetails: { textQuestionAnswer: { answer: 'Ahmed' } } },
        { questionId: 'email', answerDetails: { textQuestionAnswer: { answer: 'bola@corp.ng' } } },
      ],
    },
  });
  assert.equal(mapped.source, 'linkedin');
  assert.equal(mapped.name, 'Bola Ahmed');
  assert.equal(mapped.li_fat_id, 'li-click-99');
});

test('TikTok connector verifies signature and maps lead with ttclid', () => {
  const tt = new TikTokConnector();
  const payload = JSON.stringify({ lead_id: 'tt-9', page_id: 'pg-2' });
  const sig = crypto.createHmac('sha256', 'tt-secret').update(payload).digest('hex');
  const fakeReq = { rawBody: Buffer.from(payload), get: (h) => (h.toLowerCase() === 'x-tiktok-signature' ? sig : undefined) };
  assert.equal(tt.verifyWebhook(fakeReq), true);

  const mapped = tt.mapLead({
    lead_id: 'tt-9',
    create_time: 1796600000,
    campaign_name: 'TikTok Launch',
    adgroup_name: 'Lagos 25-45',
    ttclid: 'tt-click-123',
    field_data: [
      { field_name: 'full_name', field_value: 'Kemi Adebayo' },
      { field_name: 'email', field_value: 'kemi@example.com' },
    ],
  });
  assert.equal(mapped.source, 'tiktok');
  assert.equal(mapped.ad_set, 'Lagos 25-45');
  assert.equal(mapped.ttclid, 'tt-click-123');
});

// ---------- FR-SC-10: Messenger, Instagram DM & WhatsApp conversation extraction
test('extractMessagingEvents parses Messenger, Instagram DM, and WhatsApp click-to-message referrals', () => {
  const messenger = extractMessagingEvents({
    object: 'page',
    entry: [
      {
        id: 'page-1',
        messaging: [
          {
            sender: { id: 'psid-1' },
            timestamp: 1796600000000,
            message: { mid: 'm1', text: 'Interested in Banana Island' },
            referral: { source: 'ADS', ad_id: 'ad-77' },
          },
        ],
      },
    ],
  });
  assert.equal(messenger.length, 1);
  assert.equal(messenger[0].channel, 'messenger');
  assert.equal(messenger[0].leadSource, 'facebook');
  assert.equal(messenger[0].referral.ad_id, 'ad-77');

  const ig = extractMessagingEvents({
    object: 'instagram',
    entry: [{ id: 'ig-1', messaging: [{ sender: { id: 'igsid-2' }, timestamp: 1796600000000, message: { mid: 'm2', text: 'Price?' } }] }],
  });
  assert.equal(ig[0].channel, 'instagram_dm');
  assert.equal(ig[0].leadSource, 'instagram');

  const wa = extractMessagingEvents({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: 'pn-1' },
              contacts: [{ wa_id: '2348031234567', profile: { name: 'Seyi' } }],
              messages: [
                {
                  id: 'wamid-1',
                  from: '2348031234567',
                  timestamp: '1796600000',
                  type: 'text',
                  text: { body: 'Send brochure' },
                  referral: { ad_id: 'wa-ad-1', ctwa_clid: 'ctwa-xyz' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(wa[0].channel, 'whatsapp');
  assert.equal(wa[0].senderPhone, '+2348031234567');
  assert.equal(wa[0].referral.ctwa_clid, 'ctwa-xyz');
});

// ---------- FR-SC-12 & HTTP RBAC checks
test('Connector framework allows registering new adapters and enforces auth/RBAC on new API routes', async () => {
  class PinterestConnector extends BaseConnector {
    constructor() {
      super({ provider: 'pinterest', displayName: 'Pinterest Lead Ads', capabilities: { webhooks: true } });
    }
  }
  registerConnector(new PinterestConnector());
  assert.ok(getConnectorAdapter('pinterest'));
  assert.ok(listConnectorAdapters().some((a) => a.provider === 'pinterest'));

  // Anonymous access blocked
  for (const path of ['/backend/v1/connectors', '/backend/v1/mappings', '/backend/v1/ingestion/events', '/backend/v1/conversations']) {
    assert.equal((await fetch(base + path)).status, 401, path);
  }

  // Rep cannot mutate connectors or mappings
  assert.equal(
    (
      await fetch(`${base}/backend/v1/connectors`, {
        method: 'POST',
        headers: { cookie: repSession(), 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'generic', name: 'Test' }),
      })
    ).status,
    403,
  );

  // Admin can list adapters
  const adaptersRes = await fetch(`${base}/backend/v1/connectors/adapters`, {
    headers: { cookie: adminSession() },
  });
  assert.equal(adaptersRes.status, 200);
  const adaptersJson = await adaptersRes.json();
  assert.ok(adaptersJson.adapters.some((a) => a.provider === 'meta'));
  assert.ok(adaptersJson.adapters.some((a) => a.provider === 'linkedin'));
  assert.ok(adaptersJson.adapters.some((a) => a.provider === 'tiktok'));
  assert.ok(adaptersJson.adapters.some((a) => a.provider === 'pinterest'));

  // Cron endpoints require CRON_SECRET
  assert.equal((await fetch(`${base}/backend/jobs/poll-connectors`)).status, 401);
  assert.equal((await fetch(`${base}/backend/jobs/check-health`)).status, 401);

  // Unknown provider webhook returns 404; wrongly signed LinkedIn webhook returns 401
  assert.equal((await fetch(`${base}/backend/webhooks/unknown-provider`, { method: 'POST', body: '{}' })).status, 404);
  assert.equal((await fetch(`${base}/backend/webhooks/linkedin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
});
