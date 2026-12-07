import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'x'.repeat(40);
process.env.META_APP_SECRET = 'app-secret';
process.env.META_VERIFY_TOKEN = 'verify-me';
process.env.META_GRAPH_VERSION = 'v25.0';
process.env.META_PAGE_ACCESS_TOKEN = 'page-token';
delete process.env.MONGODB_URI; // nothing here may need a database

const { restoreBackendUrl } = await import('../src/middleware/vercelPath.js');
const { requireAuth, requireRole, COOKIE_NAME } = await import('../src/middleware/session.js');
const { normalisePhone, normaliseEmail } = await import('../src/services/normalize.js');
const { mapMetaLead, fetchMetaLead } = await import('../src/services/metaLeads.js');
const { default: app } = await import('../src/app.js');

// ---------- helpers
const fakeRes = () => {
  const r = { code: 200, body: null };
  r.status = (c) => ((r.code = c), r);
  r.json = (b) => ((r.body = b), r);
  return r;
};
const fakeReq = ({ method = 'GET', cookie, origin, host = 'crm.example.com' } = {}) => ({
  method,
  get: (h) => ({ cookie, origin, host }[h.toLowerCase()]),
});
const token = (opts = {}) => jwt.sign({ role: 'rep' }, process.env.JWT_SECRET, { subject: 'u1', ...opts });

// ---------- Vercel rewrite keeps query parameters
test('rewrite restores the path and keeps limit/status/search', () => {
  const req = { url: '/api/index?path=/backend/v1/leads&limit=1000&status=new&search=ade%20o' };
  restoreBackendUrl(req, null, () => {});
  const u = new URL(req.url, 'http://x');
  assert.equal(u.pathname, '/backend/v1/leads');
  assert.equal(u.searchParams.get('limit'), '1000');
  assert.equal(u.searchParams.get('status'), 'new');
  assert.equal(u.searchParams.get('search'), 'ade o');
  assert.equal(u.searchParams.has('path'), false);
});

test('rewrite with no extra params, and non-rewritten URLs, are untouched or clean', () => {
  const a = { url: '/api/index?path=/backend/v1/leads/abc' };
  restoreBackendUrl(a, null, () => {});
  assert.equal(a.url, '/backend/v1/leads/abc');
  const b = { url: '/health' };
  restoreBackendUrl(b, null, () => {});
  assert.equal(b.url, '/health');
  const c = { url: '/x?path=/etc/passwd' }; // not a /backend/ path: ignored
  restoreBackendUrl(c, null, () => {});
  assert.equal(c.url, '/x?path=/etc/passwd');
});

// ---------- session auth
test('requireAuth: no cookie -> 401', () => {
  const res = fakeRes();
  requireAuth(fakeReq(), res, () => assert.fail('should not continue'));
  assert.equal(res.code, 401);
});

test('requireAuth: valid cookie -> next() with req.user', () => {
  const req = fakeReq({ cookie: `other=1; ${COOKIE_NAME}=${token()}` });
  let called = false;
  requireAuth(req, fakeRes(), () => (called = true));
  assert.ok(called);
  assert.deepEqual(req.user, { id: 'u1', role: 'rep' });
});

test('requireAuth: tampered, wrong-secret, expired and alg=none tokens -> 401', () => {
  const bad = [
    token().slice(0, -3) + 'abc',
    jwt.sign({ role: 'admin' }, 'y'.repeat(40), { subject: 'u1' }),
    token({ expiresIn: -10 }),
    `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from('{"sub":"u1","role":"admin"}').toString('base64url')}.`,
  ];
  for (const t of bad) {
    const res = fakeRes();
    requireAuth(fakeReq({ cookie: `${COOKIE_NAME}=${t}` }), res, () => assert.fail('accepted a bad token'));
    assert.equal(res.code, 401);
  }
});

test('requireAuth: cross-site writes are blocked, same-site writes allowed', () => {
  const cookie = `${COOKIE_NAME}=${token()}`;
  const evil = fakeRes();
  requireAuth(fakeReq({ method: 'DELETE', cookie, origin: 'https://evil.example' }), evil, () => assert.fail('CSRF'));
  assert.equal(evil.code, 403);
  let ok = false;
  requireAuth(fakeReq({ method: 'DELETE', cookie, origin: 'https://crm.example.com' }), fakeRes(), () => (ok = true));
  assert.ok(ok);
});

test('requireRole', () => {
  const res = fakeRes();
  requireRole('admin', 'manager')({ user: { role: 'rep' } }, res, () => assert.fail());
  assert.equal(res.code, 403);
  let ok = false;
  requireRole('admin', 'manager')({ user: { role: 'manager' } }, fakeRes(), () => (ok = true));
  assert.ok(ok);
});

// ---------- normalisation (duplicate detection depends on it)
test('Nigerian phone formats normalise to one E.164 value', () => {
  const variants = ['08031234567', '+2348031234567', '2348031234567', '0803 123 4567', 'p:+2348031234567'];
  for (const v of variants) assert.equal(normalisePhone(v), '+2348031234567', v);
  assert.equal(normalisePhone('12345'), null);
  assert.equal(normalisePhone(''), null);
  assert.equal(normalisePhone('+14155552671'), '+14155552671');
});

test('email normalisation', () => {
  assert.equal(normaliseEmail('  Ade@Example.COM '), 'ade@example.com');
  assert.equal(normaliseEmail('not-an-email'), null);
});

// ---------- Meta mapping + Graph request
test('Instagram lead maps to instagram with attribution', () => {
  const lead = mapMetaLead(
    { id: '111', platform: 'ig', form_id: '9', ad_name: 'Ad A', adset_name: 'Set B', campaign_name: 'Camp C',
      created_time: '2026-12-01T10:00:00+0000',
      field_data: [{ name: 'full_name', values: ['Ade Ola'] }, { name: 'email', values: ['ADE@x.com'] }, { name: 'phone_number', values: ['p:+2348031234567'] }] },
    { page_id: 5 },
  );
  assert.equal(lead.platform, 'instagram');
  assert.equal(lead.name, 'Ade Ola');
  assert.equal(lead.email, 'ade@x.com');
  assert.equal(lead.ad_name, 'Ad A');
  assert.equal(lead.ad_set, 'Set B');
  assert.equal(lead.source_meta.campaignName, 'Camp C');
  assert.ok(lead.submission_time instanceof Date && !Number.isNaN(lead.submission_time.getTime()));
});

test('Graph request asks for the attribution fields; falls back if Meta rejects them', async () => {
  const urls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    urls.push(new URL(url));
    return urls.length === 1
      ? new Response(JSON.stringify({ error: { message: '(#100) bad field' } }), { status: 400 })
      : new Response(JSON.stringify({ id: '1', field_data: [] }), { status: 200 });
  };
  try {
    const lead = await fetchMetaLead('1');
    assert.equal(lead.id, '1');
    assert.match(urls[0].searchParams.get('fields'), /campaign_name/);
    assert.match(urls[0].searchParams.get('fields'), /platform/);
    assert.equal(urls[1].searchParams.get('fields'), 'created_time,id,ad_id,form_id,field_data');
    assert.equal(urls[0].pathname, '/v25.0/1');
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---------- the real Express app over HTTP (no database)
let server, base;
before(() => new Promise((resolve) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); }); }));
after(() => server.close());

test('lead API is closed to anonymous callers, with and without the Vercel rewrite', async () => {
  for (const path of ['/backend/v1/leads', '/v1/leads', '/backend/v1/leads/64b000000000000000000000', '/api/index?path=/backend/v1/leads&limit=5']) {
    const res = await fetch(base + path);
    assert.equal(res.status, 401, path);
  }
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    const res = await fetch(`${base}/backend/v1/leads/64b000000000000000000000`, { method, headers: { 'content-type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}' });
    assert.equal(res.status, 401, method);
  }
});

test('health is public; jobs need the cron secret', async () => {
  assert.equal((await fetch(`${base}/health`)).status, 200);
  delete process.env.CRON_SECRET;
  assert.equal((await fetch(`${base}/backend/jobs/retry-failed`)).status, 500); // not configured
  process.env.CRON_SECRET = 'cron-secret-value';
  assert.equal((await fetch(`${base}/backend/jobs/retry-failed`)).status, 401);
  assert.equal((await fetch(`${base}/backend/jobs/retry-failed`, { headers: { authorization: 'Bearer wrong' } })).status, 401);
});

test('Meta webhook: verification handshake and signature check', async () => {
  const ok = await fetch(`${base}/backend/webhooks/meta?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), '12345');
  assert.equal((await fetch(`${base}/backend/webhooks/meta?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1`)).status, 403);

  const body = JSON.stringify({ object: 'page', entry: [] });
  const post = (sig) => fetch(`${base}/backend/webhooks/meta`, { method: 'POST', headers: { 'content-type': 'application/json', ...(sig && { 'x-hub-signature-256': sig }) }, body });
  assert.equal((await post()).status, 401);
  assert.equal((await post('sha256=deadbeef')).status, 401);
  const good = 'sha256=' + crypto.createHmac('sha256', 'app-secret').update(body).digest('hex');
  assert.equal((await post(good)).status, 200); // valid signature, no leadgen entries -> no DB needed
});

test('login rejects bad input before touching the database', async () => {
  const res = await fetch(`${base}/backend/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'nope' }) });
  assert.equal(res.status, 400);
  const out = await fetch(`${base}/backend/v1/auth/logout`, { method: 'POST' });
  assert.equal(out.status, 200);
  assert.match(out.headers.get('set-cookie') ?? '', /crm_session=;/);
});
