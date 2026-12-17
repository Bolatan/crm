import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { LinkedInConnector, linkedinChallenge, linkedinScopes, linkedinWebhookUrl, parseLinkedInJson } from '../src/connectors/linkedin.js';
import { encryptSecret } from '../src/services/crypto.js';
import Connector from '../src/models/Connector.js';
import express from 'express';
import router from '../src/routes/connectorsWebhook.js';

process.env.LINKEDIN_CLIENT_SECRET = 'li-test-secret';
process.env.LINKEDIN_CLIENT_ID = 'li-client';
process.env.LINKEDIN_REDIRECT_URI = 'https://crm.example.test/backend/v1/connectors/linkedin/oauth/callback';
process.env.JWT_SECRET = 'x'.repeat(40);
delete process.env.LINKEDIN_WEBHOOK_URL;
delete process.env.LINKEDIN_WEBHOOK_APPLICATION_ID;

const page = { pageId: '123', pageName: 'Account', enabled: true };
const form = { formId: '6755260984438374400', formName: 'Demo', linkedinVersionId: '1', questions: [
  { key: 'FIRST_NAME', questionId: '1', type: 'FIRST_NAME' },
  { key: 'LAST_NAME', questionId: '2', type: 'LAST_NAME' },
  { key: 'WORK_EMAIL', questionId: '3', type: 'WORK_EMAIL' },
  { key: 'choice', questionId: '4', options: [{ id: '2', label: 'Interested' }] },
] };
const raw = {
  id: 'lead-1', owner: { sponsoredAccount: 'urn:li:sponsoredAccount:123' },
  versionedLeadGenFormUrn: 'urn:li:versionedLeadGenForm:(urn:li:leadGenForm:6755260984438374400,1)',
  leadType: 'SPONSORED', submittedAt: 1797400000000, testLead: true,
  leadMetadata: { sponsoredLeadMetadata: { campaign: 'urn:li:sponsoredCampaign:567' } },
  associatedEntity: { associatedCreative: 'urn:li:sponsoredCreative:890' },
  formResponse: { answers: [
    { questionId: 1, answerDetails: { textQuestionAnswer: { answer: 'Ada' } } },
    { questionId: 2, answerDetails: { textQuestionAnswer: { answer: 'Okafor' } } },
    { questionId: 3, answerDetails: { textQuestionAnswer: { answer: 'ADA@example.test' } } },
    { questionId: 4, answerDetails: { multipleChoiceAnswer: { options: [2] } } },
  ], consentResponses: [{ consentId: 7, accepted: false }] },
};
const notification = { leadGenFormResponse: 'urn:li:leadGenFormResponse:lead-1',
  owner: raw.owner, leadGenForm: raw.versionedLeadGenFormUrn, leadType: 'SPONSORED', leadAction: 'CREATED', occurredAt: 1797400000000 };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers });

test('modern OAuth scopes, callback derivation, exact long IDs', () => {
  process.env.LINKEDIN_OAUTH_SCOPES = 'r_ads r_ads_leadgen_automation';
  assert.deepEqual(linkedinScopes(), ['r_ads', 'r_marketing_leadgen_automation']);
  const adapter = new LinkedInConnector();
  assert.equal(new URL(adapter.getOAuthUrl({ state: 'state' })).searchParams.get('scope'), 'r_ads r_marketing_leadgen_automation');
  assert.equal(linkedinWebhookUrl(), 'https://crm.example.test/backend/webhooks/linkedin');
  assert.equal(parseLinkedInJson('{"id":6755260984438374400,"text":"number 6755260984438374400","time":1797400000000}').id, form.formId);
  delete process.env.LINKEDIN_OAUTH_SCOPES;
});

test('LinkedIn challenge and signed raw body are validated, legacy incorrect signature rejected', async () => {
  const adapter = new LinkedInConnector();
  const code = 'e7fdea02-e6ef-4dbf-9a05-c372089fc5c0';
  const challenge = linkedinChallenge(code);
  assert.equal(challenge.challengeResponse, createHmac('sha256', process.env.LINKEDIN_CLIENT_SECRET).update(code).digest('hex'));
  const body = Buffer.from(JSON.stringify(notification));
  const sig = createHmac('sha256', process.env.LINKEDIN_CLIENT_SECRET).update('hmacsha256=').update(body).digest('hex');
  assert.equal(adapter.verifyWebhook({ rawBody: body, get: () => sig }), true);
  assert.equal(adapter.verifyWebhook({ rawBody: Buffer.from('{}'), get: () => sig }), false);
  assert.equal(adapter.verifyWebhook({ rawBody: body, get: () => 'hmacsha256=' + sig }), false);
  const app = express(); app.use(express.json({ verify(req, _r, buf) { req.rawBody = buf; } })); app.use('/webhooks', router);
  const server = app.listen(0); await new Promise(r => server.once('listening', r));
  try {
    const url = `http://127.0.0.1:${server.address().port}/webhooks/linkedin`;
    const res = await fetch(url+'?challengeCode='+code);
    assert.equal(res.status, 200); assert.deepEqual(await res.json(), challenge);
    assert.equal((await fetch(url)).status, 400);
    assert.equal((await fetch(url+'?challengeCode=hmacsha256%3D%7B%7D')).status, 400);
    assert.equal((await fetch(url, { method:'POST',headers:{'content-type':'application/json'},body:'{}' })).status, 401);
  } finally { await new Promise(r => server.close(r)); }
});

test('discovery preserves long form IDs and question IDs; account is not marked subscribed', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('adAccounts')) {
      assert.match(url, /pageSize=100/);
      assert.doesNotMatch(url, /[?&]start=/);
      if (!url.includes('pageToken=')) return json({ elements: [{ id: 123, name: 'Account' }], metadata: { nextPageToken: 'opaque token' } });
      assert.match(url, /pageToken=opaque%20token/);
      return json({ elements: [] });
    }
    assert.match(url, /owner=\(sponsoredAccount:urn%3Ali%3AsponsoredAccount%3A123\)/);
    return new Response('{"elements":[{"id":6755260984438374400,"versionId":1,"name":"Demo","content":{"questions":[{"questionId":1,"predefinedField":"FIRST_NAME","question":{"localized":{"en_US":"First name"}}}]}}]}');
  });
  const pages = await new LinkedInConnector().discoverAssets({ accessToken: encryptSecret('token') });
  assert.equal(pages[0].subscribedWebhook, false);
  assert.equal(pages[0].forms[0].formId, form.formId);
  assert.equal(pages[0].forms[0].questions[0].questionId, '1');
  const record = new Connector({ name: 'test', provider: 'linkedin', pages });
  assert.equal(record.pages[0].forms[0].questions[0].questionId, '1');
  mock.mock.restore();
});

test('automatic registration is idempotent; active only after success; failure reported', async (t) => {
  const adapter = new LinkedInConnector();
  let posts = 0; let exists = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /leadNotifications/);
    assert.equal(options.headers.Authorization, 'Bearer token');
    if (options.method === 'GET') {
      assert.match(url, /owner=\(value:\(sponsoredAccount:urn%3Ali%3AsponsoredAccount%3A123\)\)/);
      return json({ elements: exists ? [{ id: 89, webhook: linkedinWebhookUrl(), owner: raw.owner, leadType: 'SPONSORED' }] : [] });
    }
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload, { webhook: linkedinWebhookUrl(), owner: raw.owner, leadType: 'SPONSORED' });
    posts++; exists = true; return new Response(null, { status: 201, headers: { 'x-restli-id': '89' } });
  });
  const ads = [{ ...page }, { pageId: '456', enabled: false }];
  assert.equal((await adapter.syncSubscriptions({ accessToken: encryptSecret('token'), pages: ads })).webhookStatus, 'active');
  assert.equal(ads[0].webhookSubscriptionId, '89'); assert.equal(posts, 1);
  await adapter.syncSubscriptions({ accessToken: encryptSecret('token'), pages: ads }); assert.equal(posts, 1);
});

test('registration failure is not reported as active', async t => {
  t.mock.method(globalThis, 'fetch', async () => json({ message: 'Lead Sync access required' }, 403));
  const ads = [{ ...page, subscribedWebhook: true }];
  const summary = await new LinkedInConnector().syncSubscriptions({ accessToken: encryptSecret('token'), pages: ads });
  assert.equal(summary.webhookStatus, 'error'); assert.equal(ads[0].subscribedWebhook, false);
  assert.match(summary.healthError, /403/);
});

test('notification parsing canonicalizes URNs, skips deletion and non-sponsored events', () => {
  const adapter = new LinkedInConnector();
  const [event] = adapter.parseWebhookEvents(notification);
  assert.equal(event.pageId, page.pageId); assert.equal(event.formId, form.formId);
  assert.equal(event.payload.linkedinResponseId, raw.id);
  assert.equal(event.externalId, 'lead-1@1797400000000');
  assert.deepEqual(adapter.parseWebhookEvents({ ...notification, leadAction: 'DELETED' }), []);
  assert.deepEqual(adapter.parseWebhookEvents({ ...notification, leadType: 'EVENT' }), []);
});
test('fetch lead and poll use canonical IDs, questions and sponsored metadata', async t => {
  const adapter = new LinkedInConnector();
  const connector = { accessToken: encryptSecret('token'), pages: [{ ...page, forms: [form] }] };
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/leadFormResponses/lead-1')) return json(raw);
    assert.match(url, /leadFormResponses\?q=owner/);
    assert.match(url, /submittedAtTimeRange=\(start:\d+,end:\d+\)/);
    return json({ elements: [raw, { ...raw, id:'other', versionedLeadGenFormUrn:'urn:li:versionedLeadGenForm:(urn:li:leadGenForm:999,1)' }] });
  });
  const [event] = adapter.parseWebhookEvents(notification);
  const lead = await adapter.fetchLead({ externalId: event.externalId, connector, payload: event.payload });
  const mapped = adapter.mapLead(lead, { hook: event.payload });
  assert.equal(mapped.platform_lead_id, 'lead-1');
  assert.equal(mapped.name, 'Ada Okafor');
  assert.equal(mapped.email, 'ada@example.test');
  assert.equal(mapped.custom_fields.choice, 'Interested');
  assert.equal(mapped.consent_marketing, false);
  assert.equal(mapped.campaign_id, '567'); assert.equal(mapped.ad_id, '890');
  assert.equal(mapped.source_meta.testLead, true);
  const items = await adapter.pollLeads({ connector, page, form, since: new Date(1797300000000) });
  assert.equal(items.length, 1); assert.equal(items[0].externalId, mapped.platform_lead_id);
});
