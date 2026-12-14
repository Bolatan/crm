import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'x'.repeat(40);
process.env.META_APP_SECRET = 'app-secret';
process.env.META_VERIFY_TOKEN = 'verify-me';
delete process.env.MONGODB_URI;

const { default: app } = await import('../src/app.js');
const { mapMetaLead } = await import('../src/services/metaLeads.js');
const { validSignature } = await import('../src/routes/metaWebhook.js');
const { buildInstallmentSchedule, calculateCommissionMinor, calculateInvoiceAmountMinor, classifyInvoiceReminders } = await import('../src/services/enterpriseFinance.js');

let server;
let base;
before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

// A signed-in session, as issued by POST /v1/auth/login.
const session = () => `crm_session=${jwt.sign({ role: 'manager' }, process.env.JWT_SECRET, { subject: 'u1' })}`;
const sign = (body) => 'sha256=' + createHmac('sha256', 'app-secret').update(body).digest('hex');

test('health check needs no database', async () => {
  const res = await fetch(`${base}/health`);
  assert.equal(res.status, 200);
});

test('lead routes require a signed-in session', async () => {
  assert.equal((await fetch(`${base}/v1/leads`)).status, 401);
  const wrong = await fetch(`${base}/v1/leads`, { headers: { cookie: 'crm_session=not-a-real-token' } });
  assert.equal(wrong.status, 401);
});

test('lead management routes require a signed-in session', async () => {
  assert.equal((await fetch(`${base}/v1/lead-management/assignees`)).status, 401);
  assert.equal((await fetch(`${base}/v1/lead-management/bulk`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
  assert.equal((await fetch(`${base}/v1/lead-management/64b000000000000000000003/tasks`)).status, 401);
  assert.equal((await fetch(`${base}/v1/lead-management/64b000000000000000000003/tasks`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Unauthorized task' }) })).status, 401);
});

test('enterprise endpoints require a signed-in session before connecting to the database', async () => {
  assert.equal((await fetch(`${base}/v1/enterprise?kind=property_unit`)).status, 401);
  const response = await fetch(`${base}/v1/enterprise`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(response.status, 401);
  const reservation = await fetch(`${base}/v1/enterprise/64b000000000000000000001/reserve`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leadId: '64b000000000000000000002', expiresAt: '2026-12-20' }),
  });
  assert.equal(reservation.status, 401);
  for (const path of [
    '/64b000000000000000000001/reconcile-receipt',
    '/64b000000000000000000001/commission/pay',
    '/64b000000000000000000001/commission/clawback',
    '/64b000000000000000000001/legal/verify',
    '/64b000000000000000000001/legal/reject',
    '/64b000000000000000000001/refunds',
    '/64b000000000000000000001/cancel-sale',
    '/64b000000000000000000001/transfer-sale',
  ]) {
    const response = await fetch(`${base}/v1/enterprise${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 401, `${path} should reject anonymous callers`);
  }
});

test('buyer portal rejects anonymous and forged sessions before database access', async () => {
  assert.equal((await fetch(`${base}/v1/portal/me`)).status, 401);
  const forged = await fetch(`${base}/v1/portal/records`, { headers: { cookie: 'oik_buyer_session=not-a-real-token' } });
  assert.equal(forged.status, 401);
  const invalidInvite = await fetch(`${base}/v1/portal/accept`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(invalidInvite.status, 400);
  assert.equal((await fetch(`${base}/v1/portal-access`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
});

test('installment schedules balance exactly and allocate deposit first', () => {
  const schedule = buildInstallmentSchedule(10001, 2000, 3, '2026-12-20', 30);
  assert.deepEqual(schedule.map((item) => item.amountMinor), [2000, 2667, 2667, 2667]);
  assert.equal(schedule.reduce((sum, item) => sum + item.amountMinor, 0), 10001);
  assert.equal(schedule[0].number, 0);
  assert.equal(schedule[1].dueDate.toISOString().slice(0, 10), '2026-12-20');
  assert.throws(() => buildInstallmentSchedule(10000, 10000, 1, '2026-12-20'), /Deposit must be less/);
  assert.throws(() => buildInstallmentSchedule(10000, 0, 0, '2026-12-20'), /between 1 and 60/);
});

test('enterprise invoice reminders skip paid schedules and classify upcoming, overdue and escalated items', () => {
  const now = new Date('2027-06-30T08:00:00Z');
  const actions = classifyInvoiceReminders([
    { number: 1, label: 'Deposit', amountMinor: 50000, paidMinor: 50000, dueDate: '2027-06-01' },
    { number: 2, label: 'Installment 1', amountMinor: 50000, paidMinor: 10000, dueDate: '2027-06-01' },
    { number: 3, label: 'Installment 2', amountMinor: 50000, paidMinor: 0, dueDate: '2027-07-02' },
    { number: 4, label: 'Installment 3', amountMinor: 50000, paidMinor: 0, dueDate: '2027-06-28', reminders: { overdueAt: now, escalatedAt: now } },
  ], now);
  assert.deepEqual(actions.map(({ number, action }) => [number, action]), [
    [2, 'overdue'], [2, 'escalate'], [3, 'upcoming'],
  ]);
});

test('invoice and commission totals use integer kobo arithmetic', () => {
  assert.equal(calculateInvoiceAmountMinor({
    lines: [{ quantity: 2, unitPriceMinor: 10000 }],
    discountMinor: 1000,
    taxBasisPoints: 750,
  }).totalMinor, 20425);
  const taxBreakdown = calculateInvoiceAmountMinor({ lines: [{ quantity: 1, unitPriceMinor: 10000 }], vatBasisPoints: 750, withholdingTaxBasisPoints: 500 });
  assert.deepEqual([taxBreakdown.vatMinor, taxBreakdown.withholdingTaxMinor, taxBreakdown.totalMinor], [750, 500, 10250]);
  assert.equal(calculateCommissionMinor(50000000, 750), 3750000);
  assert.throws(() => calculateInvoiceAmountMinor({ lines: [{ quantity: 1, unitPriceMinor: 100 }], discountMinor: 101, taxBasisPoints: 0 }), /discount or tax rate is invalid/);
  assert.throws(() => calculateInvoiceAmountMinor({ lines: [], discountMinor: 0, taxBasisPoints: 0 }), /at least one line/);
});

test('user management is restricted to administrators', async () => {
  assert.equal((await fetch(`${base}/v1/users`)).status, 401);
  const managerRes = await fetch(`${base}/v1/users`, { headers: { cookie: session() } });
  assert.equal(managerRes.status, 403);
});

test('creating a lead validates input before touching the database', async () => {
  const headers = { cookie: session(), 'content-type': 'application/json' };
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
    [lead.source, lead.platform, lead.platform_lead_id, lead.page_name],
    ['instagram', 'instagram', '555', '999'],
  );
  assert.deepEqual(
    [lead.source_meta.provider, lead.source_meta.pageId, lead.source_meta.campaignName, lead.source_meta.adId],
    ['meta', '999', 'Campaign', 'a1'],
  );
});
