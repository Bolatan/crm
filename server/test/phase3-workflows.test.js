import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

process.env.JWT_SECRET = 'x'.repeat(40);
globalThis.__crmMongo = { conn: {}, promise: null };

const { default: app } = await import('../src/app.js');
const { default: EnterpriseRecord } = await import('../src/models/EnterpriseRecord.js');
const { default: EnterpriseAudit } = await import('../src/models/EnterpriseAudit.js');
const { default: PortalAccount } = await import('../src/models/PortalAccount.js');
const { calculateInvestmentReturnMinor } = await import('../src/services/enterpriseFinance.js');

const oid = () => new mongoose.Types.ObjectId();
const ids = { admin: oid(), secondAdmin: oid(), manager: oid(), buyerAccount: oid(), buyerLead: oid(), otherBuyerAccount: oid(), otherBuyerLead: oid() };
const same = (a, b) => String(a) === String(b);
const query = (value) => {
  const result = { select: () => result, lean: () => result, sort: () => result, limit: () => result, session: () => result, populate: () => result, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  return result;
};
const crmToken = (role, subject = ids[role]) => jwt.sign({ role }, process.env.JWT_SECRET, { subject: String(subject), algorithm: 'HS256', expiresIn: 600 });
const buyerToken = (subject = ids.buyerAccount) => jwt.sign({ role: 'buyer' }, process.env.JWT_SECRET, { subject: String(subject), audience: 'oik-buyer-portal', algorithm: 'HS256', expiresIn: 600 });

let server;
let base;
let records;
let audits;
let procurement;
let investment;
let buyerAccounts;
before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function matches(record, filter = {}) {
  if (!record) return false;
  if (filter._id && !same(record._id, filter._id)) return false;
  if (filter.kind && record.kind !== filter.kind) return false;
  if (filter.linkedLead && !same(record.linkedLead, filter.linkedLead)) return false;
  if (filter.status && typeof filter.status === 'string' && record.status !== filter.status) return false;
  if (filter.status?.$in && !filter.status.$in.includes(record.status)) return false;
  if (filter.createdBy?.$ne && same(record.createdBy, filter.createdBy.$ne)) return false;
  if (filter['details.investmentId'] && !same(record.details?.investmentId, filter['details.investmentId'])) return false;
  if (Object.hasOwn(filter, 'details.customerVisible') && record.details?.customerVisible !== filter['details.customerVisible']) return false;
  if (Object.hasOwn(filter, 'details.vendorNameNormalized') && record.details?.vendorNameNormalized !== filter['details.vendorNameNormalized']) return false;
  if (Object.hasOwn(filter, 'details.taxIdNormalized') && record.details?.taxIdNormalized !== filter['details.taxIdNormalized']) return false;
  if (Object.hasOwn(filter, 'details.pendingBankChange.status')) {
    const actual = record.details?.pendingBankChange?.status;
    const expected = filter['details.pendingBankChange.status'];
    if (expected?.$ne ? actual === expected.$ne : actual !== expected) return false;
  }
  if (Object.hasOwn(filter, 'details.pendingBankChange.proposedBy') && same(record.details?.pendingBankChange?.proposedBy, filter['details.pendingBankChange.proposedBy']?.$ne)) return false;
  if (filter.$or && !filter.$or.some((clause) => Object.entries(clause).every(([path, expected]) => {
    const actual = path === 'details.vendorNameNormalized' ? record.details?.vendorNameNormalized : record.details?.taxIdNormalized;
    return actual === expected;
  }))) return false;
  if (filter['details.messages.99']?.$exists && (record.details?.messages || []).length >= 100) return false;
  return true;
}
function setPath(target, path, value) {
  const parts = path.split('.');
  const last = parts.pop();
  let cursor = target;
  for (const part of parts) cursor = cursor[part] ||= {};
  cursor[last] = value;
}
function updateRecord(filter, update) {
  const record = records.find((candidate) => matches(candidate, filter));
  if (!record) return null;
  for (const [path, value] of Object.entries(update.$set || {})) setPath(record, path, value);
  for (const [path, value] of Object.entries(update.$push || {})) {
    const parts = path.split('.');
    const last = parts.pop();
    let cursor = record;
    for (const part of parts) cursor = cursor[part] ||= {};
    (cursor[last] ||= []).push(value);
  }
  for (const [path, value] of Object.entries(update.$inc || {})) {
    const parts = path.split('.');
    const last = parts.pop();
    let cursor = record;
    for (const part of parts) cursor = cursor[part] ||= {};
    cursor[last] = (cursor[last] || 0) + value;
  }
  return record;
}

beforeEach(() => {
  records = [];
  audits = [];
  procurement = null;
  investment = null;
  buyerAccounts = [
    { _id: ids.buyerAccount, lead: ids.buyerLead, email: 'buyer@example.com', active: true },
    { _id: ids.otherBuyerAccount, lead: ids.otherBuyerLead, email: 'other@example.com', active: true },
  ];
  mongoose.startSession = async () => ({ withTransaction: async (callback) => callback(), endSession: async () => {} });
  EnterpriseRecord.find = (filter) => query(records.filter((record) => matches(record, filter)));
  EnterpriseRecord.findOne = (filter) => query(records.find((record) => matches(record, filter)) || (filter?.kind === 'procurement' && procurement && matches(procurement, filter) ? procurement : null) || (filter?.kind === 'agro_investment' && investment && matches(investment, filter) ? investment : null));
  EnterpriseRecord.findById = (recordId) => query(records.find((record) => same(record._id, recordId)) || null);
  EnterpriseRecord.create = async (input) => {
    const createOne = (data) => {
      const record = { ...data, _id: oid(), createdAt: new Date(), updatedAt: new Date(), save: async () => record };
      records.push(record);
      return record;
    };
    return Array.isArray(input) ? input.map(createOne) : createOne(input);
  };
  EnterpriseRecord.findOneAndUpdate = (filter, update) => query(updateRecord(filter, update));
  EnterpriseRecord.updateOne = async (filter, update) => ({ modifiedCount: updateRecord(filter, update) ? 1 : 0 });
  EnterpriseRecord.countDocuments = async () => 0;
  EnterpriseAudit.create = async (input) => { audits.push(...(Array.isArray(input) ? input : [input])); return input; };
  PortalAccount.findOne = (filter) => query(buyerAccounts.find((account) => same(account._id, filter._id) && account.active) || null);
});

async function staffCall(method, path, role, body, subject) {
  return fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', cookie: `crm_session=${crmToken(role, subject)}` }, body: body === undefined ? undefined : JSON.stringify(body) });
}
async function buyerCall(method, path, subject = ids.buyerAccount, body) {
  return fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', cookie: `oik_buyer_session=${buyerToken(subject)}` }, body: body === undefined ? undefined : JSON.stringify(body) });
}

test('investment returns use safe integer arithmetic for high configured rates', () => {
  assert.equal(calculateInvestmentReturnMinor(12345, 100000), 123450);
  assert.equal(calculateInvestmentReturnMinor(10001, 3333), 3333);
  assert.throws(() => calculateInvestmentReturnMinor(Number.MAX_SAFE_INTEGER, 100000), /supported range/);
});

test('plantation activity logs update site cost and harvest totals atomically', async () => {
  const site = { _id: oid(), kind: 'agro_site', title: 'Igbodu Plantation', status: 'active', details: { siteName: 'Igbodu', totalCostMinor: 1000, harvestQuantity: 0, harvestProceedsMinor: 0 }, createdBy: ids.manager, updatedBy: ids.manager, save: async () => site };
  records.push(site);
  const path = `/v1/enterprise-operations/agro-sites/${site._id}/activities`;
  const response = await staffCall('POST', path, 'manager', { eventType: 'harvest', description: 'First harvest', eventDate: '2027-01-10', quantity: 12, costMinor: 2500, saleProceedsMinor: 9000 });
  assert.equal(response.status, 201, await response.text());
  assert.deepEqual([site.details.totalCostMinor, site.details.harvestQuantity, site.details.harvestProceedsMinor], [3500, 12, 9000]);
  assert.equal(records.find((record) => record.kind === 'agro_activity').details.eventType, 'harvest');
  assert.equal(audits.at(-1).action, 'agro_activity_logged');
  const invalid = await staffCall('POST', path, 'manager', { eventType: 'maintenance', description: 'Unrelated sale proceeds', eventDate: '2027-01-11', saleProceedsMinor: 100 });
  assert.equal(invalid.status, 422);
});

test('agro maturity returns are date-gated and require separate administrator approval before payout', async () => {
  investment = { _id: oid(), kind: 'agro_investment', title: 'Palm Yield 2027', status: 'active', amountMinor: 100000, paidMinor: 0, details: { investorName: 'Ada Obi', principalMinor: 100000, expectedReturnBasisPoints: 1000, maturityDate: '2020-01-01', payoutStatus: 'active' }, createdBy: ids.manager, updatedBy: ids.manager, save: async () => investment };
  records.push(investment);
  const preparePath = `/v1/enterprise-operations/agro-investments/${investment._id}/prepare-return`;
  const prepared = await staffCall('POST', preparePath, 'manager', {});
  assert.equal(prepared.status, 201, await prepared.text());
  const returnRequest = records.find((record) => record.kind === 'agro_return');
  assert.equal(returnRequest.status, 'pending');
  assert.deepEqual([returnRequest.details.principalMinor, returnRequest.details.returnMinor, returnRequest.amountMinor], [100000, 10000, 110000]);

  const approvePath = `/v1/enterprise-operations/agro-returns/${returnRequest._id}/approve`;
  assert.equal((await staffCall('POST', approvePath, 'admin', {}, ids.manager)).status, 409); // creator cannot approve
  assert.equal((await staffCall('POST', approvePath, 'admin', {})).status, 200);
  const payout = await staffCall('POST', `/v1/enterprise-operations/agro-investments/${investment._id}/payouts`, 'manager', { amountMinor: 110000, reference: 'BANK-AGRO-01', paidAt: '2027-01-01' });
  assert.equal(payout.status, 201, await payout.text());
  assert.equal(investment.status, 'paid');
  assert.equal(returnRequest.status, 'paid');
  assert.ok(audits.some((entry) => entry.action === 'agro_return_prepared'));
  assert.ok(audits.some((entry) => entry.action === 'agro_return_approved'));
});

test('vendor bank changes stay pending until a different user approves them', async () => {
  const vendorBody = { vendorName: 'BuildCo Supplies', contactName: 'Amina Yusuf', email: 'accounts@buildco.example', taxId: 'TAX-119', bankName: 'Example Bank', bankAccountName: 'BuildCo Supplies Ltd', bankAccountNumber: '1234567890' };
  const created = await staffCall('POST', '/v1/enterprise-operations/procurement-vendors', 'manager', vendorBody);
  assert.equal(created.status, 201, await created.text());
  const vendor = records.find((record) => record.kind === 'procurement_vendor');
  assert.equal((await staffCall('POST', '/v1/enterprise-operations/procurement-vendors', 'manager', vendorBody)).status, 409);

  const change = { bankName: 'New Bank', bankAccountName: 'BuildCo Operations', bankAccountNumber: '9876543210', reason: 'Vendor provided updated account confirmation.' };
  const changePath = `/v1/enterprise-operations/procurement-vendors/${vendor._id}/bank-changes`;
  assert.equal((await staffCall('POST', changePath, 'manager', change)).status, 200);
  assert.equal(vendor.details.bankAccountNumber, '1234567890');
  const approvePath = `${changePath}/approve`;
  assert.equal((await staffCall('POST', approvePath, 'manager', {}, ids.manager)).status, 403);
  assert.equal((await staffCall('POST', approvePath, 'admin', {}, ids.secondAdmin)).status, 200);
  assert.equal(vendor.details.bankAccountNumber, '9876543210');
  assert.ok(audits.some((entry) => entry.action === 'vendor_bank_change_requested'));
  assert.ok(audits.some((entry) => entry.action === 'vendor_bank_change_approved'));
});

test('procurement requires complete receipt and an in-tolerance invoice match before payment', async () => {
  procurement = { _id: oid(), kind: 'procurement', title: 'Cement order', status: 'ordered', amountMinor: 20000, paidMinor: 0, details: { quantity: 2, receivedQuantity: 0, vendorName: 'BuildCo' }, createdBy: ids.manager, updatedBy: ids.manager, save: async () => procurement };
  records.push(procurement);
  const payPath = `/v1/enterprise-operations/procurements/${procurement._id}/payments`;
  const paymentBody = { amountMinor: 20000, reference: 'PAY-PO-01', paidAt: '2027-01-01', method: 'bank_transfer' };
  assert.equal((await staffCall('POST', payPath, 'manager', paymentBody)).status, 409);

  const receivePath = `/v1/enterprise-operations/procurements/${procurement._id}/receive`;
  assert.equal((await staffCall('POST', receivePath, 'manager', { quantity: 1, reference: 'DN-01', receivedAt: '2027-01-01' })).status, 200);
  assert.equal(procurement.status, 'ordered');
  assert.equal((await staffCall('POST', `/v1/enterprise-operations/procurements/${procurement._id}/match-invoice`, 'manager', { reference: 'INV-01', quantity: 2, amountMinor: 20000 })).status, 409);
  assert.equal((await staffCall('POST', receivePath, 'manager', { quantity: 1, reference: 'DN-02', receivedAt: '2027-01-02' })).status, 200);
  assert.equal(procurement.status, 'received');
  const mismatch = await staffCall('POST', `/v1/enterprise-operations/procurements/${procurement._id}/match-invoice`, 'manager', { reference: 'INV-01', quantity: 2, amountMinor: 25000 });
  assert.equal(mismatch.status, 422);
  const matched = await staffCall('POST', `/v1/enterprise-operations/procurements/${procurement._id}/match-invoice`, 'manager', { reference: 'INV-01', quantity: 2, amountMinor: 20000 });
  assert.equal(matched.status, 200);
  assert.equal(procurement.status, 'matched');
  const paid = await staffCall('POST', payPath, 'manager', paymentBody);
  assert.equal(paid.status, 201, await paid.text());
  assert.ok(audits.some((entry) => entry.action === 'procurement_goods_received'));
  assert.ok(audits.some((entry) => entry.action === 'procurement_invoice_matched'));
});

test('payroll requires an independent administrator approval before payment confirmation', async () => {
  const run = { _id: oid(), kind: 'payroll_run', title: 'Payroll 2027-01 — Ada', status: 'draft', amountMinor: 90000, details: {}, createdBy: ids.admin, updatedBy: ids.admin };
  records.push(run);
  const approvePath = `/v1/enterprise-operations/payroll-runs/${run._id}/approve`;
  assert.equal((await staffCall('POST', approvePath, 'admin', {}, ids.admin)).status, 409);
  assert.equal((await staffCall('POST', approvePath, 'admin', {}, ids.secondAdmin)).status, 200);
  const payPath = `/v1/enterprise-operations/payroll-runs/${run._id}/pay`;
  assert.equal((await staffCall('POST', payPath, 'admin', { reference: 'PAYROLL-01', paidAt: '2027-01-31' })).status, 200);
  assert.equal(run.status, 'paid');
});

test('contracts require recorded signing and explicit visibility before owner-scoped download', async () => {
  const contract = { _id: oid(), kind: 'contract', title: 'Allocation letter', status: 'review', amountMinor: 0, paidMinor: 0, linkedLead: ids.buyerLead, details: { customerName: 'Ada Obi', contractType: 'allocation_letter', customerVisible: false, effectiveDate: '2027-01-01' }, createdBy: ids.manager, updatedBy: ids.manager };
  records.push(contract);
  const genericSign = await staffCall('PATCH', `/v1/enterprise/${contract._id}/status`, 'manager', { status: 'signed' });
  assert.equal(genericSign.status, 409);
  const signing = await staffCall('POST', `/v1/enterprise-operations/contracts/${contract._id}/record-signing`, 'manager', { signerName: 'Ada Obi', signedAt: '2027-01-02', signingMethod: 'recorded', signingReference: 'WITNESS-001' });
  assert.equal(signing.status, 200, await signing.text());
  assert.equal(contract.status, 'signed');
  assert.equal(contract.details.signerName, 'Ada Obi');
  assert.equal((await buyerCall('GET', `/v1/portal/contracts/${contract._id}/document.pdf`)).status, 404);
  const visible = await staffCall('PATCH', `/v1/enterprise-operations/contracts/${contract._id}/customer-visibility`, 'manager', { customerVisible: true });
  assert.equal(visible.status, 200);

  const response = await buyerCall('GET', `/v1/portal/contracts/${contract._id}/document.pdf`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/pdf/);
  assert.equal((await response.arrayBuffer()).byteLength > 100, true);
  assert.ok(audits.some((entry) => entry.action === 'buyer_document_downloaded'));
  assert.equal((await buyerCall('GET', `/v1/portal/contracts/${contract._id}/document.pdf`, ids.otherBuyerAccount)).status, 404);
  contract.details.customerVisible = false;
  assert.equal((await buyerCall('GET', `/v1/portal/contracts/${contract._id}/document.pdf`)).status, 404);
});

test('buyer support requests are owner-scoped and internal notes never appear in the buyer feed', async () => {
  const create = await buyerCall('POST', '/v1/portal/support-requests', ids.buyerAccount, { title: 'Question about my payment', category: 'payment', message: 'Please explain the last installment on my statement.' });
  assert.equal(create.status, 201, await create.text());
  const ticket = records.find((record) => record.kind === 'support_ticket');
  assert.equal(String(ticket.linkedLead), String(ids.buyerLead));

  const staffReply = await staffCall('POST', `/v1/enterprise-operations/support-requests/${ticket._id}/messages`, 'manager', { message: 'I am checking your statement.', visibility: 'internal' });
  assert.equal(staffReply.status, 200);
  const customerReply = await staffCall('POST', `/v1/enterprise-operations/support-requests/${ticket._id}/messages`, 'manager', { message: 'Your receipt is attached to the payment record.', visibility: 'customer' });
  assert.equal(customerReply.status, 200);

  const visible = await buyerCall('GET', '/v1/portal/support-requests');
  assert.equal(visible.status, 200);
  const [request] = (await visible.json()).requests;
  assert.equal(request.messages.length, 2);
  assert.ok(request.messages.every((message) => !message.body.includes('checking your statement')));
  const otherBuyer = await buyerCall('GET', '/v1/portal/support-requests', ids.otherBuyerAccount);
  assert.deepEqual((await otherBuyer.json()).requests, []);
  assert.equal((await buyerCall('POST', `/v1/portal/support-requests/${ticket._id}/messages`, ids.otherBuyerAccount, { message: 'I should not access this ticket.' })).status, 404);
  assert.ok(audits.some((entry) => entry.action === 'support_request_created'));
});
