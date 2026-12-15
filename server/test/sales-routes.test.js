// Drives the real Express handlers with the database models stubbed out. This checks validation,
// permissions, status codes and business flow. It cannot prove MongoDB behaviour (unique indexes,
// transactions): see docs/sales-finance.md for the checks to run against a real replica set.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

process.env.JWT_SECRET = 'x'.repeat(40);
delete process.env.PAYMENT_NOTIFICATION_WEBHOOK_URL;
globalThis.__crmMongo = { conn: {}, promise: null }; // connectDB() returns immediately

const { default: app } = await import('../src/app.js');
const { default: Sale } = await import('../src/models/Sale.js');
const { default: Payment } = await import('../src/models/Payment.js');
const { default: PriceChange } = await import('../src/models/PriceChange.js');
const { default: Lead } = await import('../src/models/Lead.js');
const { default: User } = await import('../src/models/User.js');
const { default: Alert } = await import('../src/models/Alert.js');
const { default: EnterpriseRecord } = await import('../src/models/EnterpriseRecord.js');
const { default: EnterpriseAudit } = await import('../src/models/EnterpriseAudit.js');
const { default: PortalAccount } = await import('../src/models/PortalAccount.js');
const { Opportunity, Counter } = await import('../src/models/Opportunity.js');
const { buildSchedule } = await import('../src/services/salesFinance.js');
const { runEnterpriseInvoiceReminders, runPaymentReminders } = await import('../src/services/paymentReminders.js');

const oid = () => new mongoose.Types.ObjectId();
const ID = { admin: oid(), manager: oid(), rep: oid(), otherRep: oid(), unit: oid(), lead: oid(), opp: oid(), account: oid() };
const today = () => new Date().toISOString().slice(0, 10);
const query = (result) => {
  const q = { select: () => q, lean: () => q, sort: () => q, limit: () => q, session: () => q, populate: () => q, then: (ok, fail) => Promise.resolve(result).then(ok, fail) };
  return q;
};
const token = (role, id) => jwt.sign({ role }, process.env.JWT_SECRET, { subject: String(id), algorithm: 'HS256', expiresIn: 600 });

let server;
let base;
let state;
let calls;
before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function call(method, path, role, body, as = role) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: `crm_session=${token(role, ID[as])}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (res.headers.get('content-type') || '').includes('json');
  return { status: res.status, headers: res.headers, body: json ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

const planned = () => buildSchedule({ netPriceMinor: 90_000, depositMinor: 30_000, installments: 2, firstDueDate: '2027-01-01' });
function makeSale(over = {}) {
  const doc = new Sale({
    saleNumber: 'SAL-2026-000001', unit: ID.unit, unitLabel: 'Palm Court, A1', estateName: 'Palm Court', lead: ID.lead, agent: ID.rep,
    customerName: 'Ada Obi', customerEmail: 'ada@example.com', listPriceMinor: 90_000, netPriceMinor: 90_000, createdBy: ID.manager,
    stageHistory: [{ stage: 'reserved' }], planType: 'installment', installments: planned(), ...over,
  });
  doc.save = async () => doc;
  return doc;
}

beforeEach(() => {
  calls = { audit: [], saleFilters: [], saleUpdates: [], unitUpdates: [], payments: [], sales: [], claim: null, inserted: null };
  state = { seq: 0, sale: null, payment: null, claim: { _id: ID.unit }, saleExists: null, unitModified: 1, saleUpdateResult: undefined, cancelModified: 1, existingUnits: [], estate: { _id: oid() }, change: null };
  state.opportunity = { _id: ID.opp, stageName: 'Closed Won', owner: ID.rep, contactEmail: ' ADA@example.com ' };
  state.lead = { _id: ID.lead, name: 'Ada Obi', email: 'ada@example.com', phone: '+2348000000000' };
  state.unit = { _id: ID.unit, kind: 'property_unit', title: 'Palm Court, A1', amountMinor: 90_000, status: 'available', details: { estateName: 'Palm Court', unitNumber: 'A1' } };
  state.contract = { _id: oid(), kind: 'contract', title: 'Offer letter', status: 'draft', details: { customerName: 'Ada Obi', contractType: 'offer_letter' } };

  mongoose.startSession = async () => ({ withTransaction: async (fn) => { await fn(); }, endSession: async () => {} });
  Opportunity.findById = () => query(state.opportunity);
  Counter.findByIdAndUpdate = async () => ({ seq: ++state.seq });
  Lead.findOne = () => query(state.lead);
  Lead.findById = () => query(state.lead);
  EnterpriseAudit.create = async (docs) => { calls.audit.push(...(Array.isArray(docs) ? docs : [docs])); return docs; };
  EnterpriseRecord.findOne = (filter) => query(filter?.kind === 'contract' ? state.contract : state.unit ?? state.estate);
  EnterpriseRecord.find = () => query(state.existingUnits);
  EnterpriseRecord.findOneAndUpdate = (filter, update) => { calls.claim = { filter, update }; return query(state.claim); };
  EnterpriseRecord.updateOne = async (filter, update) => { calls.unitUpdates.push({ filter, update }); return { modifiedCount: state.unitModified }; };
  EnterpriseRecord.insertMany = async (docs) => { calls.inserted = docs; return docs; };
  Sale.exists = () => query(state.saleExists);
  Sale.findOne = (filter) => { calls.saleFilters.push(filter); return query(state.sale); };
  Sale.findById = () => query(state.sale);
  Sale.findOneAndUpdate = (filter, update) => { calls.saleUpdates.push({ filter, update }); return query(state.saleUpdateResult === undefined ? state.sale : state.saleUpdateResult); };
  Sale.updateOne = async (filter, update) => { calls.saleUpdates.push({ filter, update }); return { modifiedCount: state.cancelModified }; };
  Sale.create = async (docs) => docs.map((d) => { const doc = new Sale(d); const err = doc.validateSync(); if (err) throw err; calls.sales.push(doc); return doc; });
  Payment.findOne = () => query(state.payment);
  Payment.find = () => query(state.payments ?? []);
  Payment.create = async (docs) => docs.map((d) => { const doc = new Payment(d); const err = doc.validateSync(); if (err) throw err; calls.payments.push(doc); return doc; });
  PriceChange.findById = () => query(state.change);
  PriceChange.findOneAndUpdate = () => query(state.change);
  PriceChange.create = async (d) => new PriceChange(d);
  PortalAccount.findOne = () => query({ _id: ID.account, lead: ID.lead, email: 'ada@example.com' });
});

// ---- US-SLS-01 / US-PRP-03: create a sale -----------------------------------------------------
const create = (role = 'rep', body = {}, as = role) => call('POST', '/v1/sales', role, { opportunityId: String(ID.opp), unitId: String(ID.unit), ...body }, as);

test('a rep turns their own won opportunity into a sale, claiming the plot atomically', async () => {
  const res = await create();
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { sale } = res.body;
  assert.match(sale.saleNumber, /^SAL-\d{4}-000001$/);
  assert.equal(sale.netPriceMinor, 90_000);
  assert.equal(sale.stage, 'reserved');
  assert.equal(sale.customerName, 'Ada Obi');
  assert.equal(String(sale.lead), String(ID.lead)); // linked to the existing CRM contact
  assert.equal(String(sale.agent), String(ID.rep));
  const { filter, update } = calls.claim;
  assert.deepEqual(filter.$or.map((c) => c.status), ['available', 'reserved', 'reserved']); // available, or reserved for this buyer
  assert.equal(update.$set.status, 'sold_pending');
  assert.equal(calls.audit[0].action, 'sale_created');
});

test('a sale is refused when the plot is gone, the deal is not won, or it is not the rep\'s deal', async () => {
  state.claim = null;
  assert.equal((await create()).status, 409);
  state.claim = { _id: ID.unit };
  state.opportunity.stageName = 'Negotiation';
  assert.equal((await create()).status, 422);
  state.opportunity.stageName = 'Closed Won';
  assert.equal((await create('rep', {}, 'otherRep')).status, 403);
  state.saleExists = { _id: oid() };
  assert.equal((await create('manager')).status, 409);
  state.saleExists = null;
  state.lead = null;
  assert.equal((await create('manager')).status, 422);
  assert.equal(calls.sales.length, 0);
});

test('a discount above the rep limit is held for approval and the price stays at list', async () => {
  const res = await create('rep', { discountMinor: 3_600 }); // 4%
  assert.equal(res.status, 201);
  assert.deepEqual([res.body.sale.discount.status, res.body.sale.discount.requiredRole], ['pending', 'manager']);
  assert.equal(res.body.sale.netPriceMinor, 90_000);
  const managerRes = await create('manager', { discountMinor: 3_600 });
  assert.equal(managerRes.body.sale.discount.status, 'applied');
  assert.equal(managerRes.body.sale.netPriceMinor, 86_400);
});

test('only an approver with enough authority can approve a discount', async () => {
  state.sale = makeSale({ installments: [], planType: null, discount: { status: 'pending', requestedMinor: 9_000, bps: 1000, requiredRole: 'admin', requestedBy: ID.rep } });
  const path = `/v1/sales/${state.sale.id}/discount/decision`;
  assert.equal((await call('POST', path, 'manager', { approve: true })).status, 403);
  assert.equal((await call('POST', path, 'rep', { approve: true })).status, 403);
  assert.equal((await call('POST', path, 'manager', { approve: false, note: 'too generous' })).status, 200);
  const res = await call('POST', path, 'admin', { approve: true });
  assert.equal(res.status, 200);
  const set = calls.saleUpdates.at(-1).update.$set;
  assert.equal(set.netPriceMinor, 81_000);
  assert.equal(set.discountMinor, 9_000);
  assert.equal(calls.audit.at(-1).action, 'discount_decided');
});

// ---- US-FIN-01: payment plan -------------------------------------------------------------------
test('the plan is generated from the net price and every change is audited with before and after', async () => {
  state.sale = makeSale({ installments: [], planType: null });
  const path = `/v1/sales/${state.sale.id}/plan`;
  const body = { type: 'installment', depositMinor: 30_000, installments: 2, firstDueDate: '2027-01-01' };
  const res = await call('PUT', path, 'manager', body);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const saved = calls.saleUpdates[0].update.$set.installments;
  assert.equal(saved.reduce((s, i) => s + i.amountMinor, 0), 90_000);
  assert.equal(saved[0].kind, 'deposit');
  assert.equal(calls.audit[0].action, 'plan_created');
  assert.equal(calls.audit[0].before, undefined);

  state.sale = makeSale();
  await call('PUT', path, 'manager', { type: 'outright', firstDueDate: '2027-02-01' });
  assert.equal(calls.audit.at(-1).action, 'plan_changed');
  assert.equal(calls.audit.at(-1).before.installments.length, 3);
});

test('plan changes are blocked after payments, while a discount is pending, for reps and for bad input', async () => {
  const body = { type: 'outright', firstDueDate: '2027-02-01' };
  state.sale = makeSale({ paidMinor: 100 });
  const path = `/v1/sales/${state.sale.id}/plan`;
  assert.equal((await call('PUT', path, 'manager', body)).status, 409);
  state.sale = makeSale({ installments: [], planType: null, discount: { status: 'pending', requestedMinor: 1, bps: 1 } });
  assert.equal((await call('PUT', path, 'manager', body)).status, 409);
  state.sale = makeSale({ installments: [], planType: null });
  assert.equal((await call('PUT', path, 'rep', body)).status, 403);
  assert.equal((await call('PUT', path, 'manager', { ...body, firstDueDate: '2027-02-30' })).status, 400);
  assert.equal((await call('PUT', path, 'manager', { type: 'installment', depositMinor: 90_000, installments: 2, firstDueDate: '2027-02-01' })).status, 422);
});

// ---- US-FIN-02: payments and receipts --------------------------------------------------------
const pay = (saleId, over = {}, role = 'manager') => call('POST', `/v1/sales/${saleId}/payments`, role, { amountMinor: 30_000, method: 'bank_transfer', reference: 'TRF 001', receivedAt: today(), ...over });

test('payments fill installments in order, number the receipt, and mark the plot sold once settled', async () => {
  state.sale = makeSale();
  const first = await pay(state.sale.id);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.match(first.body.payment.receiptNumber, /^RCT-\d{4}-000001$/);
  assert.equal(first.body.payment.balanceAfterMinor, 60_000);
  assert.equal(first.body.sale.stage, 'deposit_paid');
  assert.equal(first.body.sale.installments[0].status, 'paid');
  assert.equal(calls.unitUpdates.length, 0); // not fully paid yet

  const second = await pay(state.sale.id, { amountMinor: 60_000, reference: 'TRF 002' });
  assert.equal(second.status, 201);
  assert.match(second.body.payment.receiptNumber, /000002$/);
  assert.deepEqual(second.body.payment.allocations.map((a) => a.amountMinor), [30_000, 30_000]);
  assert.equal(second.body.sale.stage, 'fully_paid');
  assert.equal(second.body.sale.balanceMinor, 0);
  assert.equal(calls.unitUpdates[0].update.$set.status, 'sold');
  assert.deepEqual(calls.audit.map((a) => a.action), ['payment_recorded', 'payment_recorded']);
});

test('an overpayment flows into the next installment and shows on the receipt', async () => {
  state.sale = makeSale();
  const res = await pay(state.sale.id, { amountMinor: 45_000 });
  assert.deepEqual(res.body.payment.allocations.map((a) => [a.seq, a.amountMinor]), [[1, 30_000], [2, 15_000]]);
});

test('payments over the balance, in the future, without a plan, or from a rep are refused', async () => {
  state.sale = makeSale();
  assert.equal((await pay(state.sale.id, { amountMinor: 90_001 })).status, 422);
  assert.equal((await pay(state.sale.id, { receivedAt: '2999-01-01' })).status, 422);
  assert.equal((await pay(state.sale.id, { amountMinor: 0 })).status, 400);
  assert.equal((await pay(state.sale.id, {}, 'rep')).status, 403);
  state.sale = makeSale({ installments: [], planType: null });
  assert.equal((await pay(state.sale.id)).status, 409);
  assert.equal(calls.payments.length, 0);
});

test('a repeated bank reference is blocked until the officer confirms', async () => {
  state.sale = makeSale();
  state.payment = { receiptNumber: 'RCT-2026-000009', sale: state.sale._id, amountMinor: 30_000, receivedAt: new Date() };
  const blocked = await pay(state.sale.id);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'POSSIBLE_DUPLICATE');
  assert.equal(blocked.body.existing.receiptNumber, 'RCT-2026-000009');
  assert.equal(calls.payments.length, 0);
  const confirmed = await pay(state.sale.id, { confirmDuplicate: true });
  assert.equal(confirmed.status, 201);
  assert.equal(calls.payments[0].duplicateConfirmed, true);
});

test('receipts download as PDF, and a rep is limited to their own sales', async () => {
  state.sale = makeSale();
  state.payment = new Payment({ receiptNumber: 'RCT-2026-000001', sale: state.sale._id, lead: ID.lead, amountMinor: 30_000, method: 'cash', reference: 'C1', referenceKey: 'c1', receivedAt: new Date(), allocations: [{ seq: 1, label: 'Initial deposit', amountMinor: 30_000 }], balanceAfterMinor: 60_000, recordedBy: ID.manager });
  const res = await call('GET', `/v1/sales/${state.sale.id}/payments/${state.payment.id}/receipt.pdf`, 'rep');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.equal(res.body.subarray(0, 8).toString(), '%PDF-1.4');
  assert.deepEqual(calls.saleFilters.at(-1).agent, String(ID.rep));
  await call('GET', `/v1/sales/${state.sale.id}`, 'manager');
  assert.equal(calls.saleFilters.at(-1).agent, undefined);
});

// ---- US-SLS-03 / cancellations ----------------------------------------------------------------
test('stages move forward only, and payment stages cannot be set by hand', async () => {
  state.sale = makeSale();
  const path = `/v1/sales/${state.sale.id}/stage`;
  const ok = await call('POST', path, 'manager', { stage: 'offer_issued', note: 'Sent by email' });
  assert.equal(ok.status, 200);
  assert.equal(calls.saleUpdates.at(-1).filter.stage, 'reserved'); // guards against a concurrent change
  assert.equal(calls.audit.at(-1).statusTo, 'offer_issued');
  assert.equal((await call('POST', path, 'manager', { stage: 'deposit_paid' })).status, 409);
  assert.equal((await call('POST', path, 'manager', { stage: 'deed_issued' })).status, 409);
  assert.equal((await call('POST', path, 'manager', { stage: 'nonsense' })).status, 400);
  assert.equal((await call('POST', path, 'rep', { stage: 'offer_issued' })).status, 403);
});

test('cancelling frees the plot, but only before any money has been taken', async () => {
  state.sale = makeSale({ paidMinor: 5_000 });
  const path = `/v1/sales/${state.sale.id}/cancel`;
  assert.equal((await call('POST', path, 'manager', { reason: 'Buyer withdrew' })).status, 409);
  state.sale = makeSale();
  assert.equal((await call('POST', path, 'manager', { reason: 'no' })).status, 400);
  const res = await call('POST', path, 'manager', { reason: 'Buyer withdrew' });
  assert.equal(res.status, 200);
  const free = calls.unitUpdates[0];
  assert.equal(free.filter.status, 'sold_pending');
  assert.equal(free.update.$set.status, 'available');
  assert.equal(calls.audit.at(-1).action, 'sale_cancelled');
  state.cancelModified = 0; // a payment slipped in
  assert.equal((await call('POST', path, 'manager', { reason: 'Buyer withdrew' })).status, 409);
});

// ---- Inventory ---------------------------------------------------------------------------------
test('plot import saves the good rows and reports the rest by row number', async () => {
  state.unit = null; // EnterpriseRecord.findOne now returns the estate
  state.existingUnits = [{ details: { unitNumber: 'A2' } }];
  const csv = 'Plot No,Size (sqm),Price (NGN)\nA1,600,"5,000,000"\nA2,450,4500000\nA3,x,100\n';
  const res = await call('POST', '/v1/inventory/units/import', 'manager', { estateName: 'Palm Court', csv });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.created, 1);
  assert.deepEqual(res.body.errors.map((e) => e.row), [3, 4]);
  assert.match(res.body.errors[0].error, /already exists/);
  const [doc] = calls.inserted;
  assert.equal(doc.status, 'available');
  assert.equal(doc.amountMinor, 500_000_000);
  assert.deepEqual([doc.details.estateName, doc.details.unitNumber, doc.details.areaSqm], ['Palm Court', 'A1', 600]);
  assert.equal(calls.audit[0].action, 'units_imported');
  assert.equal((await call('POST', '/v1/inventory/units/import', 'rep', { estateName: 'Palm Court', csv })).status, 403);
  state.estate = null;
  assert.equal((await call('POST', '/v1/inventory/units/import', 'manager', { estateName: 'Nowhere', csv })).status, 404);
});

test('a price change needs a different approver and updates the plot only on approval', async () => {
  state.change = new PriceChange({ unit: ID.unit, unitLabel: 'Palm Court, A1', oldPriceMinor: 90_000, newPriceMinor: 99_000, reason: 'Market rise', requestedBy: ID.manager });
  const path = `/v1/inventory/price-changes/${state.change.id}/decision`;
  assert.equal((await call('POST', path, 'manager', { approve: true })).status, 403); // the requester
  const ok = await call('POST', path, 'admin', { approve: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const { filter, update } = calls.unitUpdates[0];
  assert.equal(filter.amountMinor, 90_000); // only if the price is still what was requested against
  assert.deepEqual([update.$set.amountMinor, update.$set['details.priceMinor']], [99_000, 99_000]);
  assert.equal(calls.audit.at(-1).action, 'price_change_decided');
  state.unitModified = 0;
  assert.equal((await call('POST', path, 'admin', { approve: true })).status, 409);
  state.change.status = 'approved';
  assert.equal((await call('POST', path, 'admin', { approve: true })).status, 409);
});

// ---- Enterprise finance -----------------------------------------------------------------------
test('contract PDFs are limited to managers and administrators', async () => {
  const path = `/v1/enterprise/${state.contract._id}/document.pdf`;
  assert.equal((await call('GET', path, 'rep')).status, 403);

  const response = await call('GET', path, 'manager');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/pdf/);
  assert.match(response.body.toString('latin1'), /^%PDF-1\.4/);

  assert.equal((await call('GET', path, 'admin')).status, 200);
});

test('invoice creation calculates VAT, withholding tax, a balanced installment schedule and audit data', async () => {
  EnterpriseRecord.create = async (data) => new EnterpriseRecord(data);
  const response = await call('POST', '/v1/enterprise', 'manager', {
    kind: 'invoice', title: 'Palm Court installment', details: {
      invoiceNumber: 'INV-2027-01', customerName: 'Ada Obi', issueDate: '2027-06-01', dueDate: '2027-07-01',
      lines: [{ description: 'Plot deposit', quantity: 1, unitPriceMinor: 10000 }],
      vatBasisPoints: 750, withholdingTaxBasisPoints: 500, initialDepositMinor: 2000,
      installmentCount: 2, firstInstallmentDate: '2027-07-01', intervalDays: 30,
    },
  });
  assert.equal(response.status, 201);
  assert.deepEqual([response.body.record.amountMinor, response.body.record.details.vatMinor, response.body.record.details.withholdingTaxMinor], [10250, 750, 500]);
  assert.equal(response.body.record.details.schedule.reduce((sum, installment) => sum + installment.amountMinor, 0), 10250);
  assert.equal(calls.audit.at(-1).action, 'created');
  assert.deepEqual([calls.audit.at(-1).after.vatBasisPoints, calls.audit.at(-1).after.withholdingTaxBasisPoints, calls.audit.at(-1).after.totalMinor], [750, 500, 10250]);
});

test('receipt reconciliation requires an exact bank match and records an immutable audit event', async () => {
  const receiptId = oid();
  const receipt = { _id: receiptId, kind: 'receipt', status: 'recorded', amountMinor: 5000, details: { reference: 'PAY-001' } };
  EnterpriseRecord.findOneAndUpdate = (filter, update) => {
    calls.claim = { filter, update };
    return query(receipt);
  };
  const response = await call('POST', `/v1/enterprise/${receiptId}/reconcile-receipt`, 'manager', {
    receiptReference: 'PAY-001', bankStatementReference: 'BANK-009', amountMinor: 5000, valueDate: today(),
  });
  assert.equal(response.status, 200);
  assert.equal(calls.claim.filter['details.reference'], 'PAY-001');
  assert.equal(calls.claim.filter.amountMinor, 5000);
  assert.equal(calls.claim.update.$set['details.reconciliationStatus'], 'reconciled');
  assert.equal(calls.audit.at(-1).action, 'receipt_reconciled');
  assert.ok(EnterpriseAudit.schema.path('action').enumValues.includes('receipt_reconciled'));
});

// ---- Reminders (US-FIN-03) ---------------------------------------------------------------------
test('the daily reminder job claims each reminder once and escalates old arrears to managers', async () => {
  const now = new Date('2027-06-30T08:00:00Z');
  const lean = makeSale({ installments: buildSchedule({ netPriceMinor: 90_000, installments: 3, firstDueDate: '2027-06-01', intervalMonths: 1 }) }).toObject();
  lean.installments[2].dueDate = new Date('2027-07-02T00:00:00Z'); // due in 2 days
  const claimed = [];
  Sale.find = () => query([lean]);
  Sale.updateOne = async (filter, update) => { claimed.push({ filter, update }); return { modifiedCount: 1 }; };
  User.find = () => query([{ _id: ID.manager }, { _id: ID.admin }]);
  let inserted = [];
  Alert.insertMany = async (docs) => { inserted = docs; return docs; };
  const result = await runPaymentReminders({ now, env: {} });
  // installment 1: 29 days late -> overdue + escalate; 2: due 1 Jul -> upcoming; 3: due 2 Jul -> upcoming
  assert.deepEqual([result.checked, result.upcoming, result.overdue, result.escalated], [1, 2, 1, 1]);
  assert.equal(claimed.length, 4);
  assert.ok(claimed.every((c) => /^installments\.\$\.reminders\.(upcomingAt|overdueAt|escalatedAt)$/.test(Object.keys(c.update.$set)[0])));
  assert.ok(claimed.every((c) => Object.values(c.filter.installments.$elemMatch).includes(null))); // only if not already sent
  assert.equal(inserted.length, 2);
  assert.equal(inserted[0].type, 'payment_overdue');
  Sale.updateOne = async () => ({ modifiedCount: 0 }); // another run got there first
  assert.deepEqual(await runPaymentReminders({ now, env: {} }), { checked: 1, upcoming: 0, overdue: 0, escalated: 0, delivered: null });
});

test('enterprise invoice reminders are claimed once, escalated and audited', async () => {
  const now = new Date('2027-06-30T08:00:00Z');
  const invoice = {
    _id: oid(), kind: 'invoice', title: 'Palm Court installment', status: 'partially_paid',
    createdBy: ID.manager, updatedBy: ID.manager,
    details: {
      invoiceNumber: 'INV-2027-01', customerName: 'Ada Obi', customerEmail: 'ada@example.com',
      schedule: [
        { number: 1, label: 'Deposit', amountMinor: 50000, paidMinor: 50000, dueDate: new Date('2027-06-01'), status: 'paid' },
        { number: 2, label: 'Installment 1', amountMinor: 50000, paidMinor: 10000, dueDate: new Date('2027-06-01'), status: 'partially_paid' },
        { number: 3, label: 'Installment 2', amountMinor: 50000, paidMinor: 0, dueDate: new Date('2027-07-02'), status: 'due' },
      ],
    },
  };
  const claimed = [];
  EnterpriseRecord.find = () => query([invoice]);
  EnterpriseRecord.updateOne = async (filter, update) => { claimed.push({ filter, update }); return { modifiedCount: state.cancelModified }; };
  User.find = () => query([{ _id: ID.manager }, { _id: ID.admin }]);
  const result = await runEnterpriseInvoiceReminders({ now, env: {} });
  assert.deepEqual(result, { checked: 1, upcoming: 1, overdue: 1, escalated: 1, delivered: false });
  assert.equal(claimed.length, 3);
  assert.ok(claimed.every(({ update }) => Object.keys(update.$set).some((key) => key.startsWith('details.schedule.$.reminders.'))));
  assert.equal(calls.audit.filter((entry) => entry.action.startsWith('invoice_reminder_')).length, 3);
  assert.equal(calls.audit.find((entry) => entry.action === 'invoice_reminder_escalated').actor, ID.manager);
  assert.ok(EnterpriseAudit.schema.path('action').enumValues.includes('receipt_reconciled'));
  assert.ok(EnterpriseAudit.schema.path('action').enumValues.includes('commission_paid'));
  assert.ok(EnterpriseAudit.schema.path('action').enumValues.includes('refund_issued'));
  state.cancelModified = 0;
  calls.audit = [];
  claimed.length = 0;
  const repeated = await runEnterpriseInvoiceReminders({ now, env: {} });
  assert.deepEqual(repeated, { checked: 1, upcoming: 0, overdue: 0, escalated: 0, delivered: null });
  assert.equal(calls.audit.length, 0);
});

// ---- Buyer portal (US-POR-02 / US-POR-04) ----------------------------------------------------
const buyerGet = (path) => fetch(`${base}${path}`, { headers: { cookie: `oik_buyer_session=${jwt.sign({ role: 'buyer' }, process.env.JWT_SECRET, { subject: String(ID.account), audience: 'oik-buyer-portal', algorithm: 'HS256', expiresIn: 600 })}` } });

test('a buyer sees their balance, next due date and stage in plain language', async () => {
  const sale = makeSale({ paidMinor: 30_000, stage: 'deposit_paid', stageHistory: [{ stage: 'reserved' }, { stage: 'deposit_paid', at: new Date('2027-01-05T00:00:00Z') }] });
  sale.installments[0].paidMinor = 30_000;
  sale.installments[0].status = 'paid';
  Sale.find = (filter) => { calls.saleFilters.push(filter); return query([sale.toObject()]); };
  state.payments = [];
  const res = await buyerGet('/v1/portal/sales');
  assert.equal(res.status, 200);
  const [view] = (await res.json()).sales;
  assert.equal(view.balanceMinor, 60_000);
  assert.equal(view.stageLabel, 'Deposit received');
  assert.deepEqual([view.nextDue.label, view.nextDue.amountMinor], ['Installment 1 of 2', 30_000]);
  assert.equal(String(calls.saleFilters[0].lead), String(ID.lead)); // never someone else's purchases
  assert.equal(view.discount, undefined);
});

test('a buyer can only download receipts for their own purchase', async () => {
  state.sale = null;
  const res = await buyerGet(`/v1/portal/sales/${oid()}/payments/${oid()}/receipt.pdf`);
  assert.equal(res.status, 404);
  assert.equal(String(calls.saleFilters[0].lead), String(ID.lead));
  assert.equal((await fetch(`${base}/v1/portal/sales`)).status, 401);
});

test('new routes require a signed-in session', async () => {
  for (const [method, path] of [['GET', '/v1/sales'], ['POST', '/v1/sales'], ['GET', '/v1/sales/reports/ageing'], ['POST', '/v1/inventory/units/import'], ['GET', '/v1/inventory/price-changes']]) {
    assert.equal((await fetch(`${base}${path}`, { method })).status, 401, `${method} ${path}`);
  }
});

test('the reminder job endpoint needs the cron secret', async () => {
  process.env.CRON_SECRET = 'cron-secret-for-tests';
  Sale.find = () => query([]);
  User.find = () => query([]);
  assert.equal((await fetch(`${base}/jobs/send-payment-reminders`)).status, 401);
  assert.equal((await fetch(`${base}/jobs/send-payment-reminders`, { headers: { authorization: 'Bearer wrong' } })).status, 401);
  const ok = await fetch(`${base}/jobs/send-payment-reminders`, { headers: { authorization: 'Bearer cron-secret-for-tests' } });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), {
    sales: { checked: 0, upcoming: 0, overdue: 0, escalated: 0, delivered: null },
    enterpriseInvoices: { checked: 0, upcoming: 0, overdue: 0, escalated: 0, delivered: null },
  });
  delete process.env.CRON_SECRET;
});
