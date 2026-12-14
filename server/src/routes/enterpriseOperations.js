import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import EnterpriseLedger from '../models/EnterpriseLedger.js';
import { connectDB } from '../db.js';
import { requireAuth, requireRole } from '../middleware/session.js';
import { calculateCommissionMinor } from '../services/enterpriseFinance.js';

const router = Router();
const managers = requireRole('admin', 'manager');
const admins = requireRole('admin');
router.use(requireAuth);
router.use('/employees/:id/attendance', admins);
router.use('/payroll-runs', admins);
router.use('/ledger/journals', admins);
router.use(async (_req, _res, next) => { try { await connectDB(); next(); } catch (error) { next(error); } });
const id = z.string().refine(mongoose.isValidObjectId, 'Invalid record id');
const positiveMinor = z.number().int().safe().positive();
const nonnegativeMinor = z.number().int().safe().nonnegative();
const date = z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));
const ref = z.string().trim().min(3).max(120);
const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const audit = (record, action, actor, fields = {}) => EnterpriseAudit.create({ recordId: record._id, kind: record.kind, action, actor, ...fields });
const transactionUnavailable = (error) => error?.code === 20 || /transaction numbers are only allowed/i.test(error?.message || '');

router.post('/development-projects/:id/costs', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid development project id' });
  const parsed = z.object({ description: z.string().trim().min(3).max(240), amountMinor: positiveMinor, reference: ref, incurredAt: date, contractor: z.string().trim().max(160).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a cost description, amount, reference and date.', details: parsed.error.issues });
  const session = await mongoose.startSession();
  let cost;
  try {
    await session.withTransaction(async () => {
      const project = await EnterpriseRecord.findOneAndUpdate({ _id: req.params.id, kind: 'development_project', $expr: { $lte: [{ $add: [{ $ifNull: ['$details.spentMinor', 0] }, parsed.data.amountMinor] }, '$details.budgetMinor'] } }, { $inc: { 'details.spentMinor': parsed.data.amountMinor }, $set: { updatedBy: req.user.id } }, { new: true, session });
      if (!project) throw new Error('BUDGET_EXCEEDED_OR_PROJECT_MISSING');
      [cost] = await EnterpriseRecord.create([{ kind: 'development_cost', title: parsed.data.description, status: 'recorded', amountMinor: parsed.data.amountMinor, details: { projectId: project._id, estateName: project.details.estateName, contractor: parsed.data.contractor || project.details.contractor || null, reference: parsed.data.reference, incurredAt: new Date(parsed.data.incurredAt) }, createdBy: req.user.id, updatedBy: req.user.id }], { session });
      await EnterpriseAudit.create([{ recordId: cost._id, kind: cost.kind, action: 'created', actor: req.user.id, amountMinor: cost.amountMinor, reason: parsed.data.reference }], { session });
    });
  } catch (error) {
    if (error.message === 'BUDGET_EXCEEDED_OR_PROJECT_MISSING') return res.status(409).json({ error: 'Project not found or cost would exceed its approved budget.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Development costs require MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.status(201).json({ record: cost });
});

router.post('/agro-investments/:id/payouts', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid investment id' });
  const parsed = z.object({ amountMinor: positiveMinor, reference: ref, paidAt: date, notes: z.string().trim().max(500).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a payout amount, reference and date.', details: parsed.error.issues });
  const session = await mongoose.startSession();
  let payout;
  try {
    await session.withTransaction(async () => {
      const investment = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'agro_investment', status: 'matured' }).session(session);
      if (!investment) throw new Error('INVESTMENT_NOT_MATURED');
      const returnMinor = calculateCommissionMinor(investment.details.principalMinor, investment.details.expectedReturnBasisPoints);
      const payableMinor = investment.details.principalMinor + returnMinor;
      const paidSoFar = investment.details.paidOutMinor || 0;
      if (!Number.isSafeInteger(payableMinor) || parsed.data.amountMinor > payableMinor - paidSoFar) throw new Error('PAYOUT_EXCEEDS_RETURN');
      investment.details = { ...object(investment.details), paidOutMinor: paidSoFar + parsed.data.amountMinor };
      if (investment.details.paidOutMinor === payableMinor) investment.status = 'paid';
      investment.updatedBy = req.user.id;
      await investment.save({ session });
      [payout] = await EnterpriseRecord.create([{ kind: 'agro_payout', title: `Payout — ${investment.title}`, status: 'paid', amountMinor: parsed.data.amountMinor, details: { investmentId: investment._id, investorName: investment.details.investorName, reference: parsed.data.reference, paidAt: new Date(parsed.data.paidAt), notes: parsed.data.notes || null }, createdBy: req.user.id, updatedBy: req.user.id }], { session });
      await EnterpriseAudit.create([{ recordId: payout._id, kind: payout.kind, action: 'created', actor: req.user.id, amountMinor: payout.amountMinor, reason: parsed.data.reference }], { session });
    });
  } catch (error) {
    if (error.message === 'INVESTMENT_NOT_MATURED') return res.status(409).json({ error: 'Only a matured investment can receive a payout.' });
    if (error.message === 'PAYOUT_EXCEEDS_RETURN') return res.status(422).json({ error: 'Payout exceeds the recorded principal and expected return.' });
    if (error.code === 11000) return res.status(409).json({ error: 'That payout reference has already been recorded.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Investment payouts require MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.status(201).json({ record: payout });
});

router.post('/procurements/:id/payments', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid procurement id' });
  const parsed = z.object({ amountMinor: positiveMinor, reference: ref, paidAt: date, method: z.enum(['bank_transfer', 'cash', 'pos', 'cheque']) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid vendor payment.', details: parsed.error.issues });
  const session = await mongoose.startSession();
  let payment;
  try {
    await session.withTransaction(async () => {
      const order = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'procurement', status: { $in: ['ordered', 'received'] } }).session(session);
      if (!order) throw new Error('ORDER_NOT_PAYABLE');
      if (parsed.data.amountMinor > order.amountMinor - order.paidMinor) throw new Error('OVERPAYMENT');
      const updated = await EnterpriseRecord.findOneAndUpdate({ _id: order._id, kind: 'procurement', status: { $in: ['ordered', 'received'] }, $expr: { $lte: [{ $add: ['$paidMinor', parsed.data.amountMinor] }, '$amountMinor'] } }, { $inc: { paidMinor: parsed.data.amountMinor }, $set: { updatedBy: req.user.id } }, { new: true, session });
      if (!updated) throw new Error('OVERPAYMENT');
      [payment] = await EnterpriseRecord.create([{ kind: 'procurement_payment', title: `Vendor payment — ${order.title}`, status: 'paid', amountMinor: parsed.data.amountMinor, details: { procurementId: order._id, vendorName: order.details.vendorName, reference: parsed.data.reference, method: parsed.data.method, paidAt: new Date(parsed.data.paidAt) }, createdBy: req.user.id, updatedBy: req.user.id }], { session });
      await EnterpriseAudit.create([{ recordId: payment._id, kind: payment.kind, action: 'created', actor: req.user.id, amountMinor: payment.amountMinor, reason: parsed.data.reference }], { session });
    });
  } catch (error) {
    if (error.message === 'ORDER_NOT_PAYABLE') return res.status(409).json({ error: 'Only an ordered or received procurement can be paid.' });
    if (error.message === 'OVERPAYMENT') return res.status(422).json({ error: 'Payment exceeds the procurement balance.' });
    if (error.code === 11000) return res.status(409).json({ error: 'That payment reference has already been recorded.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Procurement payments require MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.status(201).json({ record: payment });
});

router.post('/employees/:id/attendance', admins, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid employee id' });
  const parsed = z.object({ workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), status: z.enum(['present', 'absent', 'leave', 'holiday']), hours: z.number().min(0).max(24).default(8), notes: z.string().trim().max(300).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid attendance entry.', details: parsed.error.issues });
  const employee = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'employee' }).select('_id title details').lean();
  if (!employee) return res.status(404).json({ error: 'Employee not found.' });
  try {
    const record = await EnterpriseRecord.create({ kind: 'attendance', title: `${employee.details.employeeName} — ${parsed.data.workDate}`, status: parsed.data.status, details: { employeeId: employee._id, employeeName: employee.details.employeeName, ...parsed.data }, createdBy: req.user.id, updatedBy: req.user.id });
    await audit(record, 'created', req.user.id);
    res.status(201).json({ record });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'Attendance for this employee and date already exists.' });
    throw error;
  }
});

router.post('/payroll-runs', admins, async (req, res) => {
  const parsed = z.object({ employeeId: id, period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), taxMinor: nonnegativeMinor.default(0), otherDeductionsMinor: nonnegativeMinor.default(0), allowancesMinor: nonnegativeMinor.default(0), notes: z.string().trim().max(500).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid employee, pay period and deduction values.', details: parsed.error.issues });
  const employee = await EnterpriseRecord.findOne({ _id: parsed.data.employeeId, kind: 'employee', status: { $ne: 'terminated' } }).select('_id details').lean();
  if (!employee) return res.status(404).json({ error: 'Active employee not found.' });
  const grossMinor = employee.details.grossPayMinor;
  const pensionMinor = calculateCommissionMinor(grossMinor, employee.details.pensionBasisPoints || 0);
  const deductionsMinor = pensionMinor + parsed.data.taxMinor + parsed.data.otherDeductionsMinor;
  const netMinor = grossMinor + parsed.data.allowancesMinor - deductionsMinor;
  if (!Number.isSafeInteger(netMinor) || netMinor < 0) return res.status(422).json({ error: 'Deductions cannot exceed gross pay and allowances.' });
  try {
    const record = await EnterpriseRecord.create({ kind: 'payroll_run', title: `Payroll ${parsed.data.period} — ${employee.details.employeeName}`, status: 'draft', amountMinor: netMinor, details: { employeeId: employee._id, employeeName: employee.details.employeeName, period: parsed.data.period, grossMinor, allowancesMinor: parsed.data.allowancesMinor, pensionMinor, pensionBasisPoints: employee.details.pensionBasisPoints || 0, taxMinor: parsed.data.taxMinor, otherDeductionsMinor: parsed.data.otherDeductionsMinor, deductionsMinor, netMinor, notes: parsed.data.notes || null }, createdBy: req.user.id, updatedBy: req.user.id });
    await audit(record, 'created', req.user.id, { amountMinor: netMinor });
    res.status(201).json({ record });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'A payroll run already exists for this employee and period.' });
    throw error;
  }
});

router.post('/payroll-runs/:id/pay', admins, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid payroll run id' });
  const parsed = z.object({ reference: ref, paidAt: date }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a payout reference and date.', details: parsed.error.issues });
  const record = await EnterpriseRecord.findOneAndUpdate({ _id: req.params.id, kind: 'payroll_run', status: 'draft' }, { $set: { status: 'paid', 'details.payoutReference': parsed.data.reference, 'details.paidAt': new Date(parsed.data.paidAt), 'details.paidBy': req.user.id, updatedBy: req.user.id } }, { new: true });
  if (!record) return res.status(409).json({ error: 'Only an unpaid payroll run can be paid.' });
  await audit(record, 'status_changed', req.user.id, { statusFrom: 'draft', statusTo: 'paid', amountMinor: record.amountMinor, reason: parsed.data.reference });
  res.json({ record });
});

router.post('/rentals/:id/payments', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid rental id' });
  const parsed = z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), amountMinor: positiveMinor, reference: ref, method: z.enum(['bank_transfer', 'cash', 'pos', 'cheque']), receivedAt: date }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid rental payment.', details: parsed.error.issues });
  const session = await mongoose.startSession();
  let payment;
  try {
    await session.withTransaction(async () => {
      const rental = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'rental', status: { $in: ['current', 'due', 'overdue'] } }).session(session);
      if (!rental) throw new Error('RENTAL_NOT_ACTIVE');
      const filter = { kind: 'rental_payment', 'details.rentalId': rental._id, 'details.period': parsed.data.period };
      let periodRecord = await EnterpriseRecord.findOne(filter).session(session);
      if (!periodRecord) {
        [periodRecord] = await EnterpriseRecord.create([{ kind: 'rental_payment', title: `Rent ${parsed.data.period} — ${rental.title}`, status: 'partially_paid', amountMinor: rental.details.monthlyRentMinor, details: { rentalId: rental._id, tenantName: rental.details.tenantName, period: parsed.data.period, payments: [] }, createdBy: req.user.id, updatedBy: req.user.id }], { session });
      }
      if (parsed.data.amountMinor > periodRecord.amountMinor - periodRecord.paidMinor) throw new Error('RENT_OVERPAYMENT');
      periodRecord.paidMinor += parsed.data.amountMinor;
      periodRecord.status = periodRecord.paidMinor === periodRecord.amountMinor ? 'paid' : 'partially_paid';
      periodRecord.details = { ...object(periodRecord.details), payments: [...(periodRecord.details?.payments || []), { amountMinor: parsed.data.amountMinor, reference: parsed.data.reference, method: parsed.data.method, receivedAt: new Date(parsed.data.receivedAt), actor: req.user.id }] };
      periodRecord.updatedBy = req.user.id;
      await periodRecord.save({ session });
      payment = periodRecord;
      await EnterpriseAudit.create([{ recordId: periodRecord._id, kind: periodRecord.kind, action: 'payment_recorded', actor: req.user.id, amountMinor: parsed.data.amountMinor, reason: parsed.data.reference }], { session });
    });
  } catch (error) {
    if (error.message === 'RENTAL_NOT_ACTIVE') return res.status(409).json({ error: 'Only an active lease can receive rent.' });
    if (error.message === 'RENT_OVERPAYMENT') return res.status(422).json({ error: 'Payment exceeds the outstanding rent for this period.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Rental payments require MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.status(201).json({ record: payment });
});

router.post('/rentals/:id/maintenance', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid rental id' });
  const parsed = z.object({ title: z.string().trim().min(3).max(160), description: z.string().trim().min(5).max(1000), priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'), requestedAt: date.optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a maintenance description.', details: parsed.error.issues });
  const rental = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'rental' }).select('_id details').lean();
  if (!rental) return res.status(404).json({ error: 'Rental not found.' });
  const record = await EnterpriseRecord.create({ kind: 'maintenance_request', title: parsed.data.title, status: 'open', details: { rentalId: rental._id, tenantName: rental.details.tenantName, description: parsed.data.description, priority: parsed.data.priority, requestedAt: new Date(parsed.data.requestedAt || Date.now()) }, createdBy: req.user.id, updatedBy: req.user.id });
  await audit(record, 'created', req.user.id);
  res.status(201).json({ record });
});

router.patch('/maintenance/:id/status', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid request id' });
  const parsed = z.object({ status: z.enum(['open', 'assigned', 'in_progress', 'resolved', 'closed']), contractor: z.string().trim().max(160).optional(), resolution: z.string().trim().max(500).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid maintenance update.', details: parsed.error.issues });
  const transitions = { open: ['assigned', 'in_progress', 'closed'], assigned: ['in_progress', 'closed'], in_progress: ['resolved', 'closed'], resolved: ['closed', 'in_progress'], closed: [] };
  const current = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'maintenance_request' });
  if (!current) return res.status(404).json({ error: 'Maintenance request not found.' });
  if (!transitions[current.status]?.includes(parsed.data.status)) return res.status(409).json({ error: 'That maintenance status transition is not allowed.' });
  const previous = current.status;
  current.status = parsed.data.status;
  current.details = { ...object(current.details), ...(parsed.data.contractor ? { contractor: parsed.data.contractor } : {}), ...(parsed.data.resolution ? { resolution: parsed.data.resolution } : {}) };
  current.updatedBy = req.user.id;
  await current.save();
  await audit(current, 'status_changed', req.user.id, { statusFrom: previous, statusTo: current.status, reason: parsed.data.resolution });
  res.json({ record: current });
});

router.get('/reports/operations', managers, async (req, res) => {
  const visibleKinds = req.user.role === 'admin'
    ? ['development_project', 'development_cost', 'agro_investment', 'agro_payout', 'procurement', 'procurement_payment', 'employee', 'attendance', 'payroll_run', 'rental', 'rental_payment', 'maintenance_request', 'contract', 'legal_document', 'commission', 'invoice', 'receipt']
    : ['development_project', 'development_cost', 'agro_investment', 'agro_payout', 'procurement', 'procurement_payment', 'rental', 'rental_payment', 'maintenance_request', 'contract', 'legal_document', 'commission', 'invoice', 'receipt'];
  const groups = await EnterpriseRecord.aggregate([{ $match: { kind: { $in: visibleKinds }, status: { $ne: 'void' } } }, { $group: { _id: '$kind', count: { $sum: 1 }, amountMinor: { $sum: '$amountMinor' }, paidMinor: { $sum: '$paidMinor' } } }, { $sort: { _id: 1 } }]);
  const output = Object.fromEntries(groups.map((item) => [item._id, { count: item.count, amountMinor: item.amountMinor, paidMinor: item.paidMinor, outstandingMinor: Math.max(0, item.amountMinor - item.paidMinor) }]));
  res.json({ generatedAt: new Date().toISOString(), modules: output });
});

router.post('/ledger/journals', admins, async (req, res) => {
  const parsed = z.object({ reference: ref, description: z.string().trim().min(3).max(500), effectiveAt: date, lines: z.array(z.object({ account: z.string().trim().min(2).max(100), debitMinor: nonnegativeMinor.default(0), creditMinor: nonnegativeMinor.default(0) }).strict()).min(2).max(20) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid balanced journal.', details: parsed.error.issues });
  const debit = parsed.data.lines.reduce((sum, line) => sum + line.debitMinor, 0);
  const credit = parsed.data.lines.reduce((sum, line) => sum + line.creditMinor, 0);
  if (!Number.isSafeInteger(debit) || debit <= 0 || debit !== credit || parsed.data.lines.some((line) => (line.debitMinor === 0) === (line.creditMinor === 0))) return res.status(422).json({ error: 'Journal debits and credits must be positive, balanced, and each line must affect exactly one side.' });
  const groupId = new mongoose.Types.ObjectId();
  const sourceKey = `manual:${parsed.data.reference}`;
  try {
    const entries = await EnterpriseLedger.create(parsed.data.lines.map((line) => ({ groupId, sourceKey, sourceKind: 'manual_journal', account: line.account, debitMinor: line.debitMinor, creditMinor: line.creditMinor, reference: parsed.data.reference, description: parsed.data.description, effectiveAt: new Date(parsed.data.effectiveAt), actor: req.user.id })), { ordered: true });
    await EnterpriseAudit.create({ recordId: groupId, kind: 'ledger_journal', action: 'ledger_posted', actor: req.user.id, amountMinor: debit, reason: parsed.data.reference });
    res.status(201).json({ groupId, entries });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'That journal reference has already been used.' });
    throw error;
  }
});

router.post('/ledger/post-invoice/:id', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice id' });
  const session = await mongoose.startSession();
  let entries = [];
  try {
    await session.withTransaction(async () => {
      const invoice = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'invoice', status: { $in: ['issued', 'partially_paid', 'paid'] }, 'details.ledgerPostedAt': { $exists: false } }).session(session);
      if (!invoice) throw new Error('INVOICE_NOT_POSTABLE');
      const groupId = new mongoose.Types.ObjectId();
      const sourceKey = `invoice:${invoice._id}:issued`;
      entries = await EnterpriseLedger.create([
        { groupId, sourceKey, sourceRecordId: invoice._id, sourceKind: 'invoice', account: 'Accounts receivable', debitMinor: invoice.amountMinor, creditMinor: 0, reference: invoice.details.invoiceNumber, description: `Invoice issued: ${invoice.title}`, effectiveAt: invoice.details.issueDate || invoice.createdAt, actor: req.user.id },
        { groupId, sourceKey, sourceRecordId: invoice._id, sourceKind: 'invoice', account: 'Sales revenue', debitMinor: 0, creditMinor: invoice.amountMinor, reference: invoice.details.invoiceNumber, description: `Invoice issued: ${invoice.title}`, effectiveAt: invoice.details.issueDate || invoice.createdAt, actor: req.user.id },
      ], { session });
      invoice.details = { ...object(invoice.details), ledgerPostedAt: new Date(), ledgerPostedBy: req.user.id, ledgerGroupId: groupId };
      invoice.updatedBy = req.user.id;
      await invoice.save({ session });
      await EnterpriseAudit.create([{ recordId: invoice._id, kind: 'invoice', action: 'ledger_posted', actor: req.user.id, amountMinor: invoice.amountMinor, reason: invoice.details.invoiceNumber }], { session });
    });
  } catch (error) {
    if (error.message === 'INVOICE_NOT_POSTABLE') return res.status(409).json({ error: 'Only an issued invoice not previously posted to the ledger can be posted.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Ledger posting requires MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.status(201).json({ entries });
});

router.post('/ledger/post-receipt/:id', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid receipt id' });
  const session = await mongoose.startSession();
  let entries = [];
  try {
    await session.withTransaction(async () => {
      const receipt = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'receipt', 'details.ledgerPostedAt': { $exists: false } }).session(session);
      if (!receipt) throw new Error('RECEIPT_NOT_POSTABLE');
      const groupId = new mongoose.Types.ObjectId();
      const sourceKey = `receipt:${receipt._id}`;
      entries = await EnterpriseLedger.create([
        { groupId, sourceKey, sourceRecordId: receipt._id, sourceKind: 'receipt', account: 'Cash and bank', debitMinor: receipt.amountMinor, creditMinor: 0, reference: receipt.details.reference, description: `Receipt: ${receipt.title}`, effectiveAt: receipt.details.receivedAt || receipt.createdAt, actor: req.user.id },
        { groupId, sourceKey, sourceRecordId: receipt._id, sourceKind: 'receipt', account: 'Accounts receivable', debitMinor: 0, creditMinor: receipt.amountMinor, reference: receipt.details.reference, description: `Receipt: ${receipt.title}`, effectiveAt: receipt.details.receivedAt || receipt.createdAt, actor: req.user.id },
      ], { session });
      receipt.details = { ...object(receipt.details), ledgerPostedAt: new Date(), ledgerPostedBy: req.user.id, ledgerGroupId: groupId };
      receipt.updatedBy = req.user.id;
      await receipt.save({ session });
      await EnterpriseAudit.create([{ recordId: receipt._id, kind: 'receipt', action: 'ledger_posted', actor: req.user.id, amountMinor: receipt.amountMinor, reason: receipt.details.reference }], { session });
    });
  } catch (error) {
    if (error.message === 'RECEIPT_NOT_POSTABLE') return res.status(409).json({ error: 'This receipt was already posted or could not be found.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Ledger posting requires MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.status(201).json({ entries });
});

router.get('/ledger', managers, async (req, res) => {
  const { from, to, account } = req.query;
  const filter = {};
  if (account) filter.account = String(account).slice(0, 100);
  if (from || to) filter.effectiveAt = { ...(from ? { $gte: new Date(String(from)) } : {}), ...(to ? { $lte: new Date(String(to)) } : {}) };
  const entries = await EnterpriseLedger.find(filter).sort({ effectiveAt: -1, createdAt: -1 }).limit(500).populate('actor', 'name').lean();
  res.json({ entries });
});

export default router;
