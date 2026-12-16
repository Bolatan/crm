// Real Express handler with the MongoDB model and transaction boundary stubbed.
// Run with the server dependencies installed; a staging MongoDB replica set is still required
// to validate actual atomicity and unique constraints.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

process.env.JWT_SECRET = 'e'.repeat(40);
delete process.env.OIK_BLUEPRINT_MODE;
globalThis.__crmMongo = { conn: {}, promise: null };

const { default: app } = await import('../src/app.js');
const { default: EnterpriseRecord } = await import('../src/models/EnterpriseRecord.js');
const { default: EnterpriseAudit } = await import('../src/models/EnterpriseAudit.js');

const id = new mongoose.Types.ObjectId();
const actor = new mongoose.Types.ObjectId();
const changedAt = new Date('2026-12-16T09:00:00.000Z');
const query = value => {
  const q = { session: () => q, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  return q;
};
const invoiceDetails = () => ({
  invoiceNumber: 'INV-001', customerName: 'Customer', issueDate: '2026-12-16', dueDate: '2027-01-16',
  lines: [{ description: 'Plot', quantity: 1, unitPriceMinor: 20000 }],
  vatBasisPoints: 750, withholdingTaxBasisPoints: 0, discountMinor: 0,
  initialDepositMinor: 0, installmentCount: 2, intervalDays: 30,
});
const input = () => ({ title: 'Updated invoice', updatedAt: changedAt.toISOString(), details: invoiceDetails() });
let server, base, state, calls;
before(async () => {
  server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}/v1/enterprise/${id}`;
});
after(() => server.close());
beforeEach(() => {
  state = { _id: id, kind: 'invoice', status: 'draft', title: 'Original', amountMinor: 10000, paidMinor: 0, updatedAt: changedAt, details: { ...invoiceDetails(), internalRef: 'keep' } };
  calls = { writes: [], audit: [] };
  mongoose.startSession = async () => ({ withTransaction: async fn => fn(), endSession: async () => {} });
  EnterpriseRecord.findOne = () => query(state);
  EnterpriseRecord.findOneAndUpdate = (filter, update, options) => {
    calls.writes.push({ filter, update, options });
    return query(calls.race ? null : { ...state, ...update.$set });
  };
  EnterpriseAudit.create = async docs => { calls.audit.push(...docs); return docs; };
});

async function patch(body = input(), role = 'manager') {
  const headers = { 'content-type': 'application/json' };
  if (role) headers.cookie = `crm_session=${jwt.sign({role}, process.env.JWT_SECRET, {subject:String(actor), expiresIn:600})}`;
  const res = await fetch(base, { method:'PATCH', headers, body:JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

test('manager can edit a draft, recalculate totals and create a before/after audit entry', async () => {
  const result = await patch();
  assert.equal(result.status,200,JSON.stringify(result.body));
  assert.equal(result.body.record.amountMinor,21500);
  assert.equal(result.body.record.details.schedule.length,2);
  assert.equal(result.body.record.details.internalRef,'keep');
  assert.equal(calls.writes[0].filter.status,'draft');
  assert.equal(+calls.writes[0].filter.updatedAt,+changedAt);
  assert.equal(Object.hasOwn(calls.writes[0].update.$set,'status'),false);
  assert.equal(Object.hasOwn(calls.writes[0].update.$set,'paidMinor'),false);
  assert.equal(calls.audit[0].action,'updated');
  assert.equal(calls.audit[0].before.title,'Original');
  assert.equal(calls.audit[0].after.title,'Updated invoice');
});
test('anonymous callers, reps and managers editing HR records are denied', async()=>{
  assert.equal((await patch(input(),null)).status,401);
  assert.equal((await patch(input(),'rep')).status,403);
  state.kind='employee';state.status='active';
  assert.equal((await patch()).status,403);
  assert.equal(calls.writes.length,0);
});
test('stale requests, issued invoices, controlled fields and concurrent edits are refused', async()=>{
  assert.equal((await patch({...input(),updatedAt:'2026-12-15T09:00:00.000Z'})).status,409);
  state.status='issued';assert.equal((await patch()).status,409);
  state.status='draft';
  assert.equal((await patch({...input(),status:'paid'})).status,400);
  assert.equal((await patch({...input(),details:{...invoiceDetails(),schedule:[]}})).status,400);
  assert.equal(calls.writes.length,0);
  calls.race=true;assert.equal((await patch()).status,409);
  assert.equal(calls.audit.length,0);
});
