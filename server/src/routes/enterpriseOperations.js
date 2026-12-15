import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import EnterpriseLedger from '../models/EnterpriseLedger.js';
import User from '../models/User.js';
import { connectDB } from '../db.js';
import { requireAuth, requireRole } from '../middleware/session.js';
import { calculateCommissionMinor, calculateInvestmentReturnMinor } from '../services/enterpriseFinance.js';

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
const toDate = (value) => value ? new Date(value) : null;
const ref = z.string().trim().min(3).max(120);
const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const audit = (record, action, actor, fields = {}) => EnterpriseAudit.create({ recordId: record._id, kind: record.kind, action, actor, ...fields });
const transactionUnavailable = (error) => error?.code === 20 || /transaction numbers are only allowed/i.test(error?.message || '');

router.get('/development-projects/:id/tasks', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid development project id' });
  const project = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'development_project' }).select('_id').lean();
  if (!project) return res.status(404).json({ error: 'Development project not found.' });
  const records = await EnterpriseRecord.find({ kind: 'development_task', 'details.projectId': project._id }).sort({ 'details.dueAt': 1, createdAt: 1 }).limit(500).lean();
  res.json({ records: records.map((record) => ({ ...record, id: String(record._id), _id: undefined, __v: undefined })) });
});

router.post('/development-projects/:id/tasks', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid development project id' });
  const parsed = z.object({
    title: z.string().trim().min(3).max(160),
    description: z.string().trim().max(1000).optional(),
    ownerId: id.optional(),
    dueAt: date.optional(),
    dependsOn: z.array(id).max(20).default([]),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a task title and valid planning details.', details: parsed.error.issues });
  if (new Set(parsed.data.dependsOn).size !== parsed.data.dependsOn.length) return res.status(400).json({ error: 'A task cannot list the same dependency more than once.' });
  const project = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'development_project' }).select('_id title').lean();
  if (!project) return res.status(404).json({ error: 'Development project not found.' });
  if (parsed.data.ownerId && !await User.exists({ _id: parsed.data.ownerId, active: true })) return res.status(404).json({ error: 'Task owner not found or disabled.' });
  if (parsed.data.dependsOn.length) {
    const dependencies = await EnterpriseRecord.find({ _id: { $in: parsed.data.dependsOn }, kind: 'development_task', 'details.projectId': project._id }).select('_id').lean();
    if (dependencies.length !== parsed.data.dependsOn.length) return res.status(422).json({ error: 'Every dependency must be a task in this project.' });
  }
  const task = await EnterpriseRecord.create({
    kind: 'development_task', title: parsed.data.title, status: 'pending',
    details: { projectId: project._id, description: parsed.data.description || null, ownerId: parsed.data.ownerId || null, dueAt: toDate(parsed.data.dueAt), dependsOn: parsed.data.dependsOn, completedAt: null },
    createdBy: req.user.id, updatedBy: req.user.id,
  });
  await audit(task, 'project_task_created', req.user.id, { reason: project.title });
  res.status(201).json({ record: task });
});

router.patch('/development-tasks/:id/status', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid development task id' });
  const parsed = z.object({ status: z.enum(['pending', 'in_progress', 'blocked', 'completed']), note: z.string().trim().max(500).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a valid task status.', details: parsed.error.issues });
  const current = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'development_task' }).lean();
  if (!current) return res.status(404).json({ error: 'Development task not found.' });
  const transitions = { pending: ['in_progress', 'blocked'], in_progress: ['blocked', 'completed'], blocked: ['pending', 'in_progress'], completed: [] };
  if (!transitions[current.status]?.includes(parsed.data.status)) return res.status(409).json({ error: 'That task status transition is not allowed.' });
  if (['in_progress', 'completed'].includes(parsed.data.status) && current.details?.dependsOn?.length) {
    const incomplete = await EnterpriseRecord.countDocuments({ _id: { $in: current.details.dependsOn }, kind: 'development_task', status: { $ne: 'completed' } });
    if (incomplete) return res.status(409).json({ error: 'Complete the task dependencies before starting or completing this task.' });
  }
  const now = new Date();
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: current._id, kind: 'development_task', status: current.status },
    { $set: { status: parsed.data.status, 'details.completedAt': parsed.data.status === 'completed' ? now : null, ...(parsed.data.note ? { 'details.statusNote': parsed.data.note } : {}), updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'Task changed while you were updating it. Refresh and try again.' });
  const tasks = await EnterpriseRecord.find({ kind: 'development_task', 'details.projectId': current.details.projectId }).select('status').lean();
  const progressPercent = tasks.length ? Math.round(tasks.filter((task) => task.status === 'completed').length * 100 / tasks.length) : 0;
  await EnterpriseRecord.updateOne({ _id: current.details.projectId, kind: 'development_project' }, { $set: { 'details.progressPercent': progressPercent, updatedBy: req.user.id } });
  await audit(record, 'project_task_status_changed', req.user.id, { statusFrom: current.status, statusTo: record.status, reason: parsed.data.note || null });
  res.json({ record, projectProgressPercent: progressPercent });
});

router.post('/development-projects/:id/progress', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid development project id' });
  const parsed = z.object({ note: z.string().trim().min(3).max(1000), reportedAt: date.optional(), progressPercent: z.number().int().min(0).max(100).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a dated progress note and optional completion percentage.', details: parsed.error.issues });
  const project = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'development_project' }).select('_id title').lean();
  if (!project) return res.status(404).json({ error: 'Development project not found.' });
  const record = await EnterpriseRecord.create({ kind: 'development_progress', title: `Progress — ${project.title}`, status: 'recorded', details: { projectId: project._id, note: parsed.data.note, reportedAt: toDate(parsed.data.reportedAt) || new Date(), reportedProgressPercent: parsed.data.progressPercent ?? null }, createdBy: req.user.id, updatedBy: req.user.id });
  await audit(record, 'project_progress_logged', req.user.id, { reason: parsed.data.note });
  res.status(201).json({ record });
});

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

router.post('/agro-sites/:id/activities', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid plantation site id' });
  const parsed = z.object({ eventType: z.enum(['planting', 'maintenance', 'harvest']), description: z.string().trim().min(3).max(240), eventDate: date, quantity: z.number().min(0).max(10000000).default(0), costMinor: nonnegativeMinor.default(0), saleProceedsMinor: nonnegativeMinor.default(0), notes: z.string().trim().max(1000).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid plantation activity.', details: parsed.error.issues });
  if (parsed.data.eventType === 'harvest' && parsed.data.quantity <= 0) return res.status(422).json({ error: 'Harvest activity must include a positive quantity.' });
  if (parsed.data.eventType !== 'harvest' && parsed.data.saleProceedsMinor > 0) return res.status(422).json({ error: 'Sale proceeds can only be recorded for harvest activity.' });
  const session = await mongoose.startSession();
  let activity;
  try {
    await session.withTransaction(async () => {
      const site = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'agro_site', status: 'active' }).session(session);
      if (!site) throw new Error('AGRO_SITE_NOT_ACTIVE');
      const totalCostMinor = (site.details.totalCostMinor || 0) + parsed.data.costMinor;
      const harvestQuantity = (site.details.harvestQuantity || 0) + (parsed.data.eventType === 'harvest' ? parsed.data.quantity : 0);
      const harvestProceedsMinor = (site.details.harvestProceedsMinor || 0) + parsed.data.saleProceedsMinor;
      if (![totalCostMinor, harvestQuantity, harvestProceedsMinor].every(Number.isSafeInteger)) throw new Error('AGRO_TOTAL_OUT_OF_RANGE');
      site.details = { ...object(site.details), totalCostMinor, harvestQuantity, harvestProceedsMinor };
      site.updatedBy = req.user.id;
      await site.save({ session });
      [activity] = await EnterpriseRecord.create([{ kind: 'agro_activity', title: parsed.data.description, status: 'recorded', amountMinor: parsed.data.costMinor, details: { siteId: site._id, siteName: site.details.siteName, eventType: parsed.data.eventType, eventDate: new Date(parsed.data.eventDate), quantity: parsed.data.quantity, saleProceedsMinor: parsed.data.saleProceedsMinor, notes: parsed.data.notes || null }, createdBy: req.user.id, updatedBy: req.user.id }], { session });
      await EnterpriseAudit.create([{ recordId: activity._id, kind: activity.kind, action: 'agro_activity_logged', actor: req.user.id, amountMinor: activity.amountMinor, reason: parsed.data.eventType }], { session });
    });
  } catch (error) {
    if (error.message === 'AGRO_SITE_NOT_ACTIVE') return res.status(404).json({ error: 'Active plantation site not found.' });
    if (error.message === 'AGRO_TOTAL_OUT_OF_RANGE') return res.status(422).json({ error: 'Site totals exceed the supported range.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Plantation activities require MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.status(201).json({ record: activity });
});

router.post('/agro-investments/:id/prepare-return', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid investment id' });
  const session = await mongoose.startSession();
  let payoutRequest;
  try {
    await session.withTransaction(async () => {
      const investment = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'agro_investment', status: 'active' }).session(session);
      if (!investment) throw new Error('INVESTMENT_NOT_ACTIVE');
      const maturity = investment.details?.maturityDate ? new Date(investment.details.maturityDate) : null;
      if (!maturity || !Number.isFinite(maturity.getTime()) || maturity > new Date()) throw new Error('INVESTMENT_NOT_DUE');
      const returnMinor = calculateInvestmentReturnMinor(investment.details.principalMinor, investment.details.expectedReturnBasisPoints);
      const totalMinor = investment.details.principalMinor + returnMinor;
      if (!Number.isSafeInteger(totalMinor)) throw new Error('RETURN_OUT_OF_RANGE');
      const prepared = await EnterpriseRecord.findOneAndUpdate(
        { _id: investment._id, kind: 'agro_investment', status: 'active' },
        { $set: { status: 'matured', 'details.payoutStatus': 'matured', 'details.returnMinor': returnMinor, 'details.returnPreparedAt': new Date(), updatedBy: req.user.id } },
        { new: true, runValidators: true, session },
      );
      if (!prepared) throw new Error('INVESTMENT_NOT_ACTIVE');
      [payoutRequest] = await EnterpriseRecord.create([{ kind: 'agro_return', title: `Maturity return — ${investment.title}`, status: 'pending', amountMinor: totalMinor, details: { investmentId: investment._id, investorName: investment.details.investorName, principalMinor: investment.details.principalMinor, returnMinor, maturityDate: maturity }, createdBy: req.user.id, updatedBy: req.user.id }], { session });
      await EnterpriseAudit.create([{ recordId: payoutRequest._id, kind: payoutRequest.kind, action: 'agro_return_prepared', actor: req.user.id, amountMinor: totalMinor, reason: String(investment._id) }], { session });
    });
  } catch (error) {
    if (error.message === 'INVESTMENT_NOT_ACTIVE') return res.status(409).json({ error: 'Only an active investment can have a return prepared.' });
    if (error.message === 'INVESTMENT_NOT_DUE') return res.status(409).json({ error: 'The investment has not reached its maturity date.' });
    if (error.message === 'RETURN_OUT_OF_RANGE') return res.status(422).json({ error: 'The calculated return exceeds the supported amount range.' });
    if (error.code === 11000) return res.status(409).json({ error: 'A maturity return already exists for this investment.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Return preparation requires MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.status(201).json({ record: payoutRequest });
});

router.post('/agro-returns/:id/approve', admins, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid return request id' });
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'agro_return', status: 'pending', createdBy: { $ne: req.user.id } },
    { $set: { status: 'approved', 'details.approvedAt': new Date(), 'details.approvedBy': req.user.id, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'Return request not found, already reviewed, or requires a different administrator to approve it.' });
  await audit(record, 'agro_return_approved', req.user.id, { statusFrom: 'pending', statusTo: 'approved', amountMinor: record.amountMinor });
  res.json({ record });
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
      const approvedReturn = await EnterpriseRecord.findOne({ kind: 'agro_return', 'details.investmentId': investment._id, status: 'approved' }).session(session);
      if (!approvedReturn) throw new Error('RETURN_NOT_APPROVED');
      const payableMinor = approvedReturn.amountMinor;
      const paidSoFar = investment.details.paidOutMinor || 0;
      if (!Number.isSafeInteger(payableMinor) || parsed.data.amountMinor > payableMinor - paidSoFar) throw new Error('PAYOUT_EXCEEDS_RETURN');
      investment.details = { ...object(investment.details), paidOutMinor: paidSoFar + parsed.data.amountMinor };
      if (investment.details.paidOutMinor === payableMinor) {
        investment.status = 'paid';
        await EnterpriseRecord.findOneAndUpdate({ _id: approvedReturn._id, kind: 'agro_return', status: 'approved' }, { $set: { status: 'paid', 'details.paidAt': new Date(), 'details.paidBy': req.user.id, updatedBy: req.user.id } }, { new: true, session });
      }
      investment.updatedBy = req.user.id;
      await investment.save({ session });
      [payout] = await EnterpriseRecord.create([{ kind: 'agro_payout', title: `Payout — ${investment.title}`, status: 'paid', amountMinor: parsed.data.amountMinor, details: { investmentId: investment._id, investorName: investment.details.investorName, reference: parsed.data.reference, paidAt: new Date(parsed.data.paidAt), notes: parsed.data.notes || null }, createdBy: req.user.id, updatedBy: req.user.id }], { session });
      await EnterpriseAudit.create([{ recordId: payout._id, kind: payout.kind, action: 'created', actor: req.user.id, amountMinor: payout.amountMinor, reason: parsed.data.reference }], { session });
    });
  } catch (error) {
    if (error.message === 'INVESTMENT_NOT_MATURED') return res.status(409).json({ error: 'Only a matured investment can receive a payout.' });
    if (error.message === 'RETURN_NOT_APPROVED') return res.status(409).json({ error: 'An administrator must approve the maturity return before payment.' });
    if (error.message === 'PAYOUT_EXCEEDS_RETURN') return res.status(422).json({ error: 'Payout exceeds the recorded principal and expected return.' });
    if (error.code === 11000) return res.status(409).json({ error: 'That payout reference has already been recorded.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Investment payouts require MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.status(201).json({ record: payout });
});

router.post('/procurement-vendors', managers, async (req, res) => {
  const parsed = z.object({ vendorName: z.string().trim().min(2).max(160), contactName: z.string().trim().min(2).max(160), email: z.string().trim().email().max(254), phone: z.string().trim().max(40).optional(), taxId: z.string().trim().max(40).optional(), bankName: z.string().trim().min(2).max(120), bankAccountName: z.string().trim().min(2).max(160), bankAccountNumber: z.string().regex(/^\d{6,20}$/) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide valid vendor contact, tax and bank details.', details: parsed.error.issues });
  const vendorNameNormalized = parsed.data.vendorName.toLocaleLowerCase('en');
  const taxIdNormalized = parsed.data.taxId?.toLocaleLowerCase('en') || null;
  const duplicateFilter = { kind: 'procurement_vendor', $or: [{ 'details.vendorNameNormalized': vendorNameNormalized }, ...(taxIdNormalized ? [{ 'details.taxIdNormalized': taxIdNormalized }] : [])] };
  const duplicate = await EnterpriseRecord.findOne(duplicateFilter).select('_id title').lean();
  if (duplicate) return res.status(409).json({ error: 'A vendor with a matching name or tax ID already exists.', duplicateId: String(duplicate._id) });
  try {
    const record = await EnterpriseRecord.create({ kind: 'procurement_vendor', title: parsed.data.vendorName, status: 'active', amountMinor: 0, details: { vendorName: parsed.data.vendorName, vendorNameNormalized, contactName: parsed.data.contactName, email: parsed.data.email.toLowerCase(), phone: parsed.data.phone || null, taxId: parsed.data.taxId || null, taxIdNormalized, bankName: parsed.data.bankName, bankAccountName: parsed.data.bankAccountName, bankAccountNumber: parsed.data.bankAccountNumber, pendingBankChange: null }, createdBy: req.user.id, updatedBy: req.user.id });
    await audit(record, 'vendor_created', req.user.id);
    res.status(201).json({ record });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'A vendor with this tax ID already exists.' });
    throw error;
  }
});

router.post('/procurement-vendors/:id/bank-changes', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid vendor id' });
  const parsed = z.object({ bankName: z.string().trim().min(2).max(120), bankAccountName: z.string().trim().min(2).max(160), bankAccountNumber: z.string().regex(/^\d{6,20}$/), reason: z.string().trim().min(5).max(300) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide valid replacement bank details and a reason.', details: parsed.error.issues });
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'procurement_vendor', status: 'active', 'details.pendingBankChange.status': { $ne: 'pending' } },
    { $set: { 'details.pendingBankChange': { ...parsed.data, proposedBy: req.user.id, requestedAt: new Date(), status: 'pending' }, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'Vendor not found or another bank change is already awaiting approval.' });
  await audit(record, 'vendor_bank_change_requested', req.user.id, { reason: parsed.data.reason });
  res.json({ record });
});

router.post('/procurement-vendors/:id/bank-changes/approve', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid vendor id' });
  const current = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'procurement_vendor', status: 'active' }).lean();
  if (!current?.details?.pendingBankChange || current.details.pendingBankChange.status !== 'pending') return res.status(409).json({ error: 'No vendor bank change is awaiting approval.' });
  if (String(current.details.pendingBankChange.proposedBy) === String(req.user.id)) return res.status(403).json({ error: 'A different user must approve the bank detail change.' });
  const pending = current.details.pendingBankChange;
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'procurement_vendor', status: 'active', 'details.pendingBankChange.status': 'pending', 'details.pendingBankChange.proposedBy': { $ne: req.user.id } },
    { $set: { 'details.bankName': pending.bankName, 'details.bankAccountName': pending.bankAccountName, 'details.bankAccountNumber': pending.bankAccountNumber, 'details.pendingBankChange.status': 'approved', 'details.pendingBankChange.approvedBy': req.user.id, 'details.pendingBankChange.approvedAt': new Date(), updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'Vendor bank details changed during review. Refresh and try again.' });
  await audit(record, 'vendor_bank_change_approved', req.user.id, { reason: pending.reason });
  res.json({ record });
});

router.post('/procurements/:id/receive', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid procurement id' });
  const parsed = z.object({ quantity: z.number().positive().max(100000), reference: ref, receivedAt: date }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide the received quantity, delivery reference and date.', details: parsed.error.issues });
  const session = await mongoose.startSession();
  let order;
  try {
    await session.withTransaction(async () => {
      order = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'procurement', status: { $in: ['ordered', 'received'] } }).session(session);
      if (!order) throw new Error('ORDER_NOT_RECEIVABLE');
      const orderedQuantity = Number(order.details.quantity);
      const receivedQuantity = Number(order.details.receivedQuantity || 0);
      if (!Number.isFinite(orderedQuantity) || parsed.data.quantity > orderedQuantity - receivedQuantity) throw new Error('RECEIPT_EXCEEDS_ORDER');
      const totalReceived = receivedQuantity + parsed.data.quantity;
      const previousStatus = order.status;
      order.details = { ...object(order.details), receivedQuantity: totalReceived, receipts: [...(order.details.receipts || []), { quantity: parsed.data.quantity, reference: parsed.data.reference, receivedAt: new Date(parsed.data.receivedAt), receivedBy: req.user.id }] };
      if (totalReceived === orderedQuantity) order.status = 'received';
      order.updatedBy = req.user.id;
      await order.save({ session });
      await EnterpriseAudit.create([{ recordId: order._id, kind: order.kind, action: 'procurement_goods_received', actor: req.user.id, statusFrom: previousStatus, statusTo: order.status, reason: parsed.data.reference }], { session });
    });
  } catch (error) {
    if (error.message === 'ORDER_NOT_RECEIVABLE') return res.status(409).json({ error: 'Only an ordered or partially received purchase can receive goods.' });
    if (error.message === 'RECEIPT_EXCEEDS_ORDER') return res.status(422).json({ error: 'Received quantity exceeds the ordered quantity.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Goods receipt requires MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.json({ record: order });
});

router.post('/procurements/:id/match-invoice', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid procurement id' });
  const parsed = z.object({ reference: ref, quantity: z.number().positive().max(100000), amountMinor: positiveMinor, toleranceBasisPoints: z.number().int().min(0).max(500).default(100) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a vendor invoice reference, quantity and total.', details: parsed.error.issues });
  const session = await mongoose.startSession();
  let order;
  try {
    await session.withTransaction(async () => {
      order = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'procurement', status: 'received' }).session(session);
      if (!order || Number(order.details.receivedQuantity || 0) !== Number(order.details.quantity)) throw new Error('ORDER_NOT_FULLY_RECEIVED');
      if (parsed.data.quantity !== Number(order.details.quantity)) throw new Error('INVOICE_QUANTITY_MISMATCH');
      const difference = Math.abs(parsed.data.amountMinor - order.amountMinor);
      const allowed = Number((BigInt(order.amountMinor) * BigInt(parsed.data.toleranceBasisPoints) + 9999n) / 10000n);
      if (difference > allowed) throw new Error('INVOICE_AMOUNT_MISMATCH');
      const previousStatus = order.status;
      order.status = 'matched';
      order.details = { ...object(order.details), invoiceMatch: { reference: parsed.data.reference, quantity: parsed.data.quantity, amountMinor: parsed.data.amountMinor, matchedAt: new Date(), matchedBy: req.user.id, toleranceBasisPoints: parsed.data.toleranceBasisPoints } };
      order.updatedBy = req.user.id;
      await order.save({ session });
      await EnterpriseAudit.create([{ recordId: order._id, kind: order.kind, action: 'procurement_invoice_matched', actor: req.user.id, statusFrom: previousStatus, statusTo: order.status, amountMinor: parsed.data.amountMinor, reason: parsed.data.reference }], { session });
    });
  } catch (error) {
    if (error.message === 'ORDER_NOT_FULLY_RECEIVED') return res.status(409).json({ error: 'Receive the full order quantity before matching its invoice.' });
    if (error.message === 'INVOICE_QUANTITY_MISMATCH') return res.status(422).json({ error: 'Invoice quantity does not match the ordered quantity.' });
    if (error.message === 'INVOICE_AMOUNT_MISMATCH') return res.status(422).json({ error: 'Invoice total is outside the configured matching tolerance.' });
    if (error.code === 11000) return res.status(409).json({ error: 'That vendor invoice reference is already recorded.' });
    if (transactionUnavailable(error)) return res.status(503).json({ error: 'Invoice matching requires MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.json({ record: order });
});

router.post('/procurements/:id/payments', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid procurement id' });
  const parsed = z.object({ amountMinor: positiveMinor, reference: ref, paidAt: date, method: z.enum(['bank_transfer', 'cash', 'pos', 'cheque']) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid vendor payment.', details: parsed.error.issues });
  const session = await mongoose.startSession();
  let payment;
  try {
    await session.withTransaction(async () => {
      const order = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'procurement', status: 'matched' }).session(session);
      if (!order) throw new Error('ORDER_NOT_PAYABLE');
      if (parsed.data.amountMinor > order.amountMinor - order.paidMinor) throw new Error('OVERPAYMENT');
      const updated = await EnterpriseRecord.findOneAndUpdate({ _id: order._id, kind: 'procurement', status: 'matched', $expr: { $lte: [{ $add: ['$paidMinor', parsed.data.amountMinor] }, '$amountMinor'] } }, { $inc: { paidMinor: parsed.data.amountMinor }, $set: { updatedBy: req.user.id } }, { new: true, session });
      if (!updated) throw new Error('OVERPAYMENT');
      [payment] = await EnterpriseRecord.create([{ kind: 'procurement_payment', title: `Vendor payment — ${order.title}`, status: 'paid', amountMinor: parsed.data.amountMinor, details: { procurementId: order._id, vendorName: order.details.vendorName, reference: parsed.data.reference, method: parsed.data.method, paidAt: new Date(parsed.data.paidAt) }, createdBy: req.user.id, updatedBy: req.user.id }], { session });
      await EnterpriseAudit.create([{ recordId: payment._id, kind: payment.kind, action: 'created', actor: req.user.id, amountMinor: payment.amountMinor, reason: parsed.data.reference }], { session });
    });
  } catch (error) {
    if (error.message === 'ORDER_NOT_PAYABLE') return res.status(409).json({ error: 'A received purchase with a matched vendor invoice is required before payment.' });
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

router.post('/payroll-runs/:id/approve', admins, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid payroll run id' });
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'payroll_run', status: 'draft', createdBy: { $ne: req.user.id } },
    { $set: { status: 'approved', 'details.approvedAt': new Date(), 'details.approvedBy': req.user.id, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'Only a draft payroll run created by another administrator can be approved.' });
  await audit(record, 'status_changed', req.user.id, { statusFrom: 'draft', statusTo: 'approved', amountMinor: record.amountMinor });
  res.json({ record });
});

router.post('/payroll-runs/:id/pay', admins, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid payroll run id' });
  const parsed = z.object({ reference: ref, paidAt: date }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a payout reference and date.', details: parsed.error.issues });
  const record = await EnterpriseRecord.findOneAndUpdate({ _id: req.params.id, kind: 'payroll_run', status: 'approved' }, { $set: { status: 'paid', 'details.payoutReference': parsed.data.reference, 'details.paidAt': new Date(parsed.data.paidAt), 'details.paidBy': req.user.id, updatedBy: req.user.id } }, { new: true });
  if (!record) return res.status(409).json({ error: 'Only an approved payroll run can be paid.' });
  await audit(record, 'status_changed', req.user.id, { statusFrom: 'approved', statusTo: 'paid', amountMinor: record.amountMinor, reason: parsed.data.reference });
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

router.post('/contracts/:id/record-signing', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid contract id' });
  const parsed = z.object({ signerName: z.string().trim().min(2).max(160), signedAt: date, signingMethod: z.literal('recorded'), signingReference: z.string().trim().max(180).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide the signer, signing date and recorded-signing confirmation.', details: parsed.error.issues });
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'contract', status: 'review' },
    { $set: { status: 'signed', 'details.status': 'signed', 'details.signerName': parsed.data.signerName, 'details.signedAt': new Date(parsed.data.signedAt), 'details.signingMethod': 'recorded', 'details.signingReference': parsed.data.signingReference || null, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'Only a contract in review can be signed. Refresh and try again.' });
  await audit(record, 'contract_signed', req.user.id, { statusFrom: 'review', statusTo: 'signed', reason: parsed.data.signingReference || parsed.data.signerName });
  res.json({ record });
});

router.patch('/contracts/:id/customer-visibility', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid contract id' });
  const parsed = z.object({ customerVisible: z.boolean() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose whether the signed contract is visible in the buyer portal.' });
  const contract = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'contract', status: 'signed' },
    { $set: { 'details.customerVisible': parsed.data.customerVisible, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!contract) return res.status(409).json({ error: 'Only a signed contract can be shown in the buyer portal.' });
  await audit(contract, 'contract_visibility_changed', req.user.id, { reason: parsed.data.customerVisible ? 'visible to buyer' : 'hidden from buyer' });
  res.json({ record: contract });
});

router.get('/support-requests', managers, async (req, res) => {
  const filter = { kind: 'support_ticket' };
  if (req.query.status && ['open', 'in_progress', 'awaiting_customer', 'resolved', 'closed'].includes(String(req.query.status))) filter.status = String(req.query.status);
  const records = await EnterpriseRecord.find(filter).sort({ updatedAt: -1 }).limit(200).lean();
  res.json({ requests: records.map((record) => ({ ...record, id: String(record._id), _id: undefined, __v: undefined })) });
});

router.post('/support-requests/:id/messages', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid support request id' });
  const parsed = z.object({ message: z.string().trim().min(2).max(2000), visibility: z.enum(['customer', 'internal']).default('customer') }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid support reply.', details: parsed.error.issues });
  const now = new Date();
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'support_ticket', status: { $in: ['open', 'in_progress', 'awaiting_customer', 'resolved'] }, 'details.messages.99': { $exists: false } },
    { $push: { 'details.messages': { senderRole: req.user.role, senderId: req.user.id, visibility: parsed.data.visibility, body: parsed.data.message, createdAt: now } }, $set: { ...(parsed.data.visibility === 'customer' ? { status: 'in_progress' } : {}), updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(404).json({ error: 'Support request not found, closed, or full.' });
  await audit(record, 'support_message_added', req.user.id, { reason: parsed.data.visibility });
  res.json({ ok: true });
});

router.patch('/support-requests/:id/status', managers, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid support request id' });
  const parsed = z.object({ status: z.enum(['open', 'in_progress', 'awaiting_customer', 'resolved', 'closed']), note: z.string().trim().max(500).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a valid support status.', details: parsed.error.issues });
  const current = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'support_ticket' }).lean();
  if (!current) return res.status(404).json({ error: 'Support request not found.' });
  const transitions = { open: ['in_progress', 'awaiting_customer', 'resolved', 'closed'], in_progress: ['awaiting_customer', 'resolved', 'closed'], awaiting_customer: ['in_progress', 'resolved', 'closed'], resolved: ['closed'], closed: [] };
  if (!transitions[current.status]?.includes(parsed.data.status)) return res.status(409).json({ error: 'That support status transition is not allowed.' });
  const now = new Date();
  const set = { status: parsed.data.status, updatedBy: req.user.id };
  if (parsed.data.status === 'resolved') set['details.resolvedAt'] = now;
  if (parsed.data.status === 'closed') set['details.closedAt'] = now;
  if (parsed.data.note) set['details.staffNote'] = parsed.data.note;
  const record = await EnterpriseRecord.findOneAndUpdate({ _id: current._id, kind: 'support_ticket', status: current.status }, { $set: set }, { new: true, runValidators: true });
  if (!record) return res.status(409).json({ error: 'Support request changed while it was being updated. Refresh and try again.' });
  await audit(record, 'support_status_changed', req.user.id, { statusFrom: current.status, statusTo: record.status, reason: parsed.data.note || null });
  res.json({ record });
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
