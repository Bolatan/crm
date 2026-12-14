import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

const f = await import('../src/services/salesFinance.js');
const { parsePlotCsv, parseCsv } = await import('../src/services/plotImport.js');
const { buildSimplePdf, renderReceiptPdf, renderContractPdf } = await import('../src/services/simplePdf.js');
const { default: EnterpriseAudit } = await import('../src/models/EnterpriseAudit.js');
const { default: Sale } = await import('../src/models/Sale.js');
const { default: PriceChange } = await import('../src/models/PriceChange.js');

const sum = (lines) => lines.reduce((s, l) => s + l.amountMinor, 0);
const d = (s) => new Date(`${s}T00:00:00.000Z`);

// ---- US-FIN-01: installment plans ---------------------------------------------------------------
test('an installment plan adds up to the price, with the deposit as the first line', () => {
  const lines = f.buildSchedule({ netPriceMinor: 1_000_000_00, depositMinor: 250_000_00, installments: 3, firstDueDate: '2027-01-31' });
  assert.equal(lines.length, 4);
  assert.equal(lines[0].kind, 'deposit');
  assert.equal(lines[0].amountMinor, 250_000_00);
  assert.equal(sum(lines), 1_000_000_00);
  assert.deepEqual(lines.map((l) => l.seq), [1, 2, 3, 4]);
});

test('odd kobo go to the last installment so the total never drifts', () => {
  const lines = f.buildSchedule({ netPriceMinor: 1000, installments: 3, firstDueDate: '2027-01-01' });
  assert.deepEqual(lines.map((l) => l.amountMinor), [333, 333, 334]);
  assert.equal(sum(lines), 1000);
});

test('month-end due dates clamp instead of skipping a month', () => {
  const lines = f.buildSchedule({ netPriceMinor: 3000, installments: 3, firstDueDate: '2027-01-31' });
  assert.deepEqual(lines.map((l) => l.dueDate.toISOString().slice(0, 10)), ['2027-01-31', '2027-02-28', '2027-03-31']);
});

test('outright plans are one line and reject bad input', () => {
  const [only, ...rest] = f.buildSchedule({ type: 'outright', netPriceMinor: 5000, firstDueDate: '2027-01-10' });
  assert.equal(rest.length, 0);
  assert.equal(only.amountMinor, 5000);
  assert.throws(() => f.buildSchedule({ type: 'outright', netPriceMinor: 5000, depositMinor: 1, firstDueDate: '2027-01-10' }), /no deposit/);
  assert.throws(() => f.buildSchedule({ netPriceMinor: 5000, depositMinor: 5000, installments: 2, firstDueDate: '2027-01-10' }), /too small/);
  assert.throws(() => f.buildSchedule({ netPriceMinor: 5000, installments: 0, firstDueDate: '2027-01-10' }), /between 1 and 120/);
  assert.throws(() => f.buildSchedule({ netPriceMinor: 5000, installments: 2, firstDueDate: 'nope' }), /due date/);
});

// ---- US-FIN-02: payments ------------------------------------------------------------------------
const plan = () => f.buildSchedule({ netPriceMinor: 900, depositMinor: 300, installments: 2, firstDueDate: '2027-01-01' }); // 300, 300, 300

test('a payment fills the earliest unpaid installment first', () => {
  const allocs = f.allocatePayment(plan(), 200);
  assert.deepEqual(allocs.map((a) => [a.seq, a.amountMinor]), [[1, 200]]);
});

test('an overpayment flows into the next installment and is shown as its own line', () => {
  const allocs = f.allocatePayment(plan(), 450);
  assert.deepEqual(allocs.map((a) => [a.seq, a.amountMinor]), [[1, 300], [2, 150]]);
  const after = f.applyAllocations(plan(), allocs, d('2027-01-02'));
  assert.deepEqual(after.map((i) => i.status), ['paid', 'partial', 'pending']);
  assert.equal(f.outstandingMinor(after), 450);
});

test('paying more than the balance, or nothing, is rejected', () => {
  assert.throws(() => f.allocatePayment(plan(), 901), /exceeds the outstanding/);
  assert.throws(() => f.allocatePayment(plan(), 0), /positive/);
  assert.throws(() => f.allocatePayment(plan(), 1.5), /positive/);
});

// ---- US-SLS-03: stages --------------------------------------------------------------------------
test('payments drive deposit_paid and fully_paid', () => {
  assert.equal(f.stageFromPayments(plan()), null);
  const afterDeposit = f.applyAllocations(plan(), f.allocatePayment(plan(), 300), d('2027-01-02'));
  assert.equal(f.stageFromPayments(afterDeposit), 'deposit_paid');
  const paid = f.applyAllocations(plan(), f.allocatePayment(plan(), 900), d('2027-01-02'));
  assert.equal(f.stageFromPayments(paid), 'fully_paid');
});

test('manual stage changes only move forward and respect prerequisites', () => {
  const err = (stage, target, hasPlan = true) => f.manualStageError({ stage, hasPlan }, target);
  assert.equal(err('reserved', 'offer_issued'), null);
  assert.match(err('reserved', 'offer_issued', false), /payment plan/);
  assert.match(err('reserved', 'deposit_paid'), /automatically/);
  assert.match(err('offer_issued', 'reserved'), /forward/);
  assert.match(err('reserved', 'agreement_signed'), /offer/);
  assert.match(err('agreement_signed', 'allocation_issued'), /fully paid/);
  assert.equal(err('fully_paid', 'allocation_issued'), null);
  assert.match(err('fully_paid', 'deed_issued'), /allocation letter/);
  assert.equal(err('allocation_issued', 'deed_issued'), null);
});

// ---- US-SLS-04: discounts -----------------------------------------------------------------------
test('discounts above the role limit wait for the right approver', () => {
  const env = { DISCOUNT_LIMIT_REP_BPS: '100', DISCOUNT_LIMIT_MANAGER_BPS: '500' };
  const price = 1_000_000;
  assert.equal(f.evaluateDiscount({ discountMinor: 10_000, priceMinor: price, role: 'rep' }, env).status, 'applied'); // 1%
  const mid = f.evaluateDiscount({ discountMinor: 40_000, priceMinor: price, role: 'rep' }, env); // 4%
  assert.deepEqual([mid.status, mid.requiredRole], ['pending', 'manager']);
  const big = f.evaluateDiscount({ discountMinor: 90_000, priceMinor: price, role: 'manager' }, env); // 9%
  assert.deepEqual([big.status, big.requiredRole], ['pending', 'admin']);
  assert.equal(f.evaluateDiscount({ discountMinor: 90_000, priceMinor: price, role: 'admin' }, env).status, 'applied');
  assert.equal(f.evaluateDiscount({ discountMinor: 0, priceMinor: price, role: 'rep' }, env).status, 'none');
  assert.throws(() => f.evaluateDiscount({ discountMinor: price, priceMinor: price, role: 'admin' }, env), /smaller than the price/);
  assert.equal(f.canApproveDiscount('manager', 400, env), true);
  assert.equal(f.canApproveDiscount('manager', 900, env), false);
  assert.equal(f.canApproveDiscount('rep', 1, env), false);
});

test('by default reps cannot discount without approval', () => {
  assert.equal(f.evaluateDiscount({ discountMinor: 1, priceMinor: 1000, role: 'rep' }, {}).status, 'pending');
});

// ---- US-FIN-06: ageing ---------------------------------------------------------------------------
test('ageing buckets follow days since the due date', () => {
  const asOf = d('2027-06-30');
  const days = (due) => f.daysPastDue(d(due), asOf);
  assert.equal(f.ageingBucket(days('2027-07-05')), 'notDue');
  assert.equal(f.ageingBucket(days('2027-06-30')), 'd0_30');
  assert.equal(f.ageingBucket(days('2027-05-31')), 'd0_30'); // 30 days
  assert.equal(f.ageingBucket(days('2027-05-30')), 'd31_60');
  assert.equal(f.ageingBucket(days('2027-04-30')), 'd61_90'); // 61 days
  assert.equal(f.ageingBucket(days('2027-03-31')), 'd90_plus'); // 91 days
});

test('the ageing report groups outstanding balances by buyer and estate', () => {
  const inst = (due, amount, paid = 0) => ({ amountMinor: amount, paidMinor: paid, dueDate: d(due) });
  const report = f.buildAgeingReport([
    { buyerKey: 'a', buyerName: 'Ada', estateName: 'Palm Court', installments: [inst('2027-06-01', 100, 40), inst('2027-01-01', 200), inst('2027-09-01', 50), inst('2027-05-01', 10, 10)] },
    { buyerKey: 'b', buyerName: 'Bola', estateName: 'Palm Court', installments: [inst('2027-06-20', 70)] },
  ], d('2027-06-30'));
  assert.equal(report.totals.totalMinor, 60 + 200 + 50 + 70);
  assert.equal(report.totals.d90_plus, 200);
  assert.equal(report.totals.notDue, 50);
  assert.equal(report.byBuyer[0].label, 'Ada');
  assert.equal(report.byBuyer[0].totalMinor, 310);
  assert.equal(report.byEstate.length, 1);
  assert.equal(report.byEstate[0].totalMinor, 380);
});

// ---- US-FIN-03: reminders ------------------------------------------------------------------------
test('reminders go out once, only for unpaid installments', () => {
  const now = d('2027-06-30');
  const mk = (seq, due, extra = {}) => ({ seq, label: `L${seq}`, amountMinor: 100, paidMinor: 0, dueDate: d(due), ...extra });
  const actions = f.classifyReminders([
    mk(1, '2027-07-03'),                                     // due in 3 days -> upcoming
    mk(2, '2027-07-04'),                                     // 4 days -> nothing yet
    mk(3, '2027-06-20'),                                     // 10 days late -> overdue
    mk(4, '2027-06-01'),                                     // 29 late -> overdue + escalate
    mk(5, '2027-06-01', { reminders: { overdueAt: now, escalatedAt: now } }), // already sent
    mk(6, '2027-06-01', { paidMinor: 100 }),                 // paid
    mk(7, '2027-07-03', { reminders: { upcomingAt: now } }), // already reminded
  ], now);
  assert.deepEqual(actions.map((a) => `${a.seq}:${a.action}`), ['1:upcoming', '3:overdue', '4:overdue', '4:escalate']);
});

// ---- money parsing & CSV import (US-PRP-01) ------------------------------------------------------
test('naira amounts convert to kobo without floating point surprises', () => {
  assert.equal(f.nairaToKobo('5,000,000.50'), 500_000_050);
  assert.equal(f.nairaToKobo('₦2500000'), 250_000_000);
  assert.equal(f.nairaToKobo('1.5'), 150);
  assert.equal(f.nairaToKobo(19.99), 1999);
  for (const bad of ['', 'abc', '-5', '1.234', '1e6', null, undefined, NaN]) assert.equal(f.nairaToKobo(bad), null, String(bad));
  assert.equal(f.formatNaira(500_000_050), 'NGN 5,000,000.50');
});

test('plot CSV import reports problems row by row and keeps the good rows', () => {
  const csv = '\uFEFFPlot Number,Size (sqm),Price (NGN)\r\nA1,600,"5,000,000"\r\nA2,450,4500000.50\r\nA1,600,5000000\r\nA3,abc,5000000\r\n,300,100\r\nA4,300,free\r\n\r\n"B,5",500,3000000\r\n';
  const { valid, errors } = parsePlotCsv(csv);
  assert.deepEqual(valid.map((v) => [v.plotNumber, v.priceMinor]), [['A1', 500_000_000], ['A2', 450_000_050], ['B,5', 300_000_000]]);
  assert.deepEqual(errors.map((e) => e.row), [4, 5, 6, 7]);
  assert.match(errors[0].error, /more than once/);
  assert.match(errors[1].error, /Size/);
  assert.match(errors[2].error, /Plot number is missing/);
  assert.match(errors[3].error, /Price/);
  assert.match(parsePlotCsv('foo,bar\n1,2').errors[0].error, /plot number column/);
  assert.deepEqual(parseCsv('a,"b ""q"""\n1,2'), [['a', 'b "q"'], ['1', '2']]);
});

// ---- receipts ------------------------------------------------------------------------------------
test('receipt PDFs are well formed, with exact cross-reference offsets', () => {
  const pdf = renderReceiptPdf({
    company: 'OiK (Test)',
    receipt: { receiptNumber: 'RCT-2027-000001', receivedAt: d('2027-02-01'), method: 'bank_transfer', reference: 'REF\\(1)', amountMinor: 45_000_000, balanceAfterMinor: 1_000, allocations: [{ label: 'Initial deposit', amountMinor: 30_000_000 }, { label: 'Installment 1 of 2', amountMinor: 15_000_000 }] },
    sale: { customerName: 'Ṣọlá Adéyẹmí', saleNumber: 'SAL-2027-000001', unitLabel: 'Palm Court, Plot A1' },
  });
  const text = pdf.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'));
  const startxref = Number(/startxref\n(\d+)\n/.exec(text)[1]);
  assert.equal(text.slice(startxref, startxref + 4), 'xref');
  const entries = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(entries.length, 6);
  entries.forEach((offset, i) => assert.ok(text.slice(offset).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
  const length = Number(/\/Length (\d+)/.exec(text)[1]);
  const body = text.slice(text.indexOf('stream\n') + 7, text.indexOf('\nendstream'));
  assert.equal(body.length, length);
  assert.match(body, /RCT-2027-000001/);
  assert.match(body, /NGN 450,000.00/);
  assert.ok(buildSimplePdf([]).length > 100);
});

test('contract PDF summaries are well formed and clearly identify draft records', () => {
  const pdf = renderContractPdf({
    company: 'OiK (Test)',
    contract: { _id: new mongoose.Types.ObjectId('507f1f77bcf86cd799439011'), status: 'draft', details: { customerName: 'Ada Lovelace', contractType: 'offer_letter', effectiveDate: '2027-01-01' } },
    propertyUnit: { details: { estateName: 'Palm Court', unitNumber: 'A1' } },
  });
  const text = pdf.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'));
  assert.match(text, /OFFER LETTER/);
  assert.match(text, /Record status: DRAFT/);
  assert.match(text, /Ada Lovelace/);
  assert.match(text, /Palm Court \? A1/);
  assert.match(text, /not legal advice/);
});

// ---- audit log is append-only (US-CCF-03) --------------------------------------------------------
test('audit entries cannot be edited or deleted, even by code that tries', async () => {
  const entry = EnterpriseAudit.hydrate({ _id: new mongoose.Types.ObjectId(), recordId: new mongoose.Types.ObjectId(), kind: 'sale', action: 'created', actor: new mongoose.Types.ObjectId() });
  entry.reason = 'tampered';
  await assert.rejects(entry.save(), /immutable/);
  await assert.rejects(EnterpriseAudit.updateOne({}, { $set: { reason: 'x' } }).exec(), /immutable/);
  await assert.rejects(EnterpriseAudit.updateMany({}, { $set: { reason: 'x' } }).exec(), /immutable/);
  await assert.rejects(EnterpriseAudit.deleteMany({}).exec(), /immutable/);
  await assert.rejects(EnterpriseAudit.findOneAndDelete({}).exec(), /immutable/);
  await assert.rejects(EnterpriseAudit.findByIdAndUpdate(new mongoose.Types.ObjectId(), { reason: 'x' }).exec(), /immutable/);
  const fresh = new EnterpriseAudit({ recordId: new mongoose.Types.ObjectId(), kind: 'sale', action: 'plan_changed', actor: new mongoose.Types.ObjectId(), before: { a: 1 }, after: { a: 2 } });
  assert.equal(fresh.validateSync(), undefined);
});

// ---- schema guards -------------------------------------------------------------------------------
test('the database refuses a second live sale for the same plot', () => {
  const unique = Sale.schema.indexes().find(([keys]) => keys.unit === 1 && Object.keys(keys).length === 1);
  assert.ok(unique, 'unit index exists');
  assert.equal(unique[1].unique, true);
  assert.deepEqual(unique[1].partialFilterExpression, { status: 'active' });
  const pending = PriceChange.schema.indexes().find(([keys]) => keys.unit === 1 && Object.keys(keys).length === 1);
  assert.deepEqual(pending[1].partialFilterExpression, { status: 'pending' });
});

test('a sale document validates and exposes its balance', () => {
  const oid = () => new mongoose.Types.ObjectId();
  const sale = new Sale({ saleNumber: 'SAL-1', unit: oid(), unitLabel: 'Plot 1', lead: oid(), agent: oid(), createdBy: oid(), customerName: 'Ada', listPriceMinor: 1000, netPriceMinor: 1000, paidMinor: 400, installments: f.buildSchedule({ netPriceMinor: 1000, installments: 2, firstDueDate: '2027-01-01' }), stageHistory: [{ stage: 'reserved' }] });
  assert.equal(sale.validateSync(), undefined);
  assert.equal(sale.toJSON().balanceMinor, 600);
  assert.equal(new Sale({ ...sale.toObject(), stage: 'sold' }).validateSync().errors.stage.kind, 'enum');
});
