import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

process.env.API_KEY = 'test-key';
process.env.META_APP_SECRET = 'app-secret';
process.env.META_VERIFY_TOKEN = 'verify-me';
delete process.env.MONGODB_URI;

const { default: app } = await import('../src/app.js');
const { mapMetaLead } = await import('../src/services/metaLeads.js');
const { validSignature } = await import('../src/routes/metaWebhook.js');

let server;
let base;
before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const sign = (body) => 'sha256=' + createHmac('sha256', 'app-secret').update(body).digest('hex');

test('health check needs no database', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
});

test('lead routes require the API key', async () => {
  assert.equal((await fetch(`${base}/v1/leads`)).status, 401);
  const wrong = await fetch(`${base}/v1/leads`, { headers: { 'x-api-key': 'nope' } });
  assert.equal(wrong.status, 401);
});

test('creating a lead validates input before touching the database', async () => {
  const headers = { 'x-api-key': 'test-key', 'content-type': 'application/json' };
  const bad = await fetch(`${base}/v1/leads`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: 'not-an-email' }),
  });
  assert.equal(bad.status, 400);
  const empty = await fetch(`${base}/v1/leads`, { method: 'POST', headers, body: '{}' });
  assert.equal(empty.status, 400);
  const badJson = await fetch(`${base}/v1/leads`, { method: 'POST', headers, body: '{oops' });
  assert.equal(badJson.status, 400);
  const badId = await fetch(`${base}/v1/leads/123`, { headers });
  assert.equal(badId.status, 400);
});

test('Meta webhook handshake', async () => {
  const ok = await fetch(
    `${base}/webhooks/meta?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`,
  );
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '12345');
  const bad = await fetch(
    `${base}/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`,
  );
  assert.equal(bad.status, 403);
});

test('Meta webhook rejects unsigned or wrongly signed posts', async () => {
  const body = JSON.stringify({ entry: [] });
  const headers = { 'content-type': 'application/json' };
  assert.equal((await fetch(`${base}/webhooks/meta`, { method: 'POST', headers, body })).status, 401);
  const wrong = await fetch(`${base}/webhooks/meta`, {
    method: 'POST',
    headers: { ...headers, 'x-hub-signature-256': 'sha256=deadbeef' },
    body,
  });
  assert.equal(wrong.status, 401);
});

test('Meta webhook accepts a correctly signed post', async () => {
  const body = JSON.stringify({ entry: [{ changes: [{ field: 'feed', value: {} }] }] });
  const res = await fetch(`${base}/webhooks/meta`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(body) },
    body,
  });
  assert.equal(res.status, 200);
});

test('validSignature compares the exact bytes', () => {
  const raw = Buffer.from('{"a":1}');
  assert.equal(validSignature(raw, sign(raw), 'app-secret'), true);
  assert.equal(validSignature(Buffer.from('{"a":2}'), sign(raw), 'app-secret'), false);
  assert.equal(validSignature(undefined, sign(raw), 'app-secret'), false);
});

test('mapMetaLead keeps answers and ad attribution', () => {
  const lead = mapMetaLead(
    {
      id: '555',
      created_time: '2026-12-01T10:00:00+0000',
      platform: 'ig',
      campaign_id: 'c1',
      campaign_name: 'Campaign',
      adset_id: 'as1',
      ad_id: 'a1',
      form_id: 'f1',
      field_data: [
        { name: 'full_name', values: ['Ada Obi'] },
        { name: 'email', values: ['ADA@Example.com'] },
        { name: 'phone_number', values: ['+2348012345678'] },
        { name: 'budget.range', values: ['1m', '2m'] },
      ],
    },
    { page_id: '999' },
  );
  assert.equal(lead.name, 'Ada Obi');
  assert.equal(lead.email, 'ada@example.com');
  assert.equal(lead.phone, '+2348012345678');
  assert.equal(lead.answers.budget_range, '1m, 2m');
  assert.deepEqual(
    [lead.source.provider, lead.source.platform, lead.source.platformLeadId, lead.source.pageId],
    ['meta', 'instagram', '555', '999'],
  );
  assert.equal(lead.source.adId, 'a1');
});
