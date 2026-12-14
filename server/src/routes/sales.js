import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { connectDB } from '../db.js';
import Sale from '../models/Sale.js';
import Payment from '../models/Payment.js';
import Lead from '../models/Lead.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import { Opportunity } from '../models/Opportunity.js';
import { requireAuth, requireRole } from '../middleware/session.js';
import { DomainError } from '../services/domainError.js';
import { runInTransaction } from '../services/tx.js';
import { nextNumber } from '../services/numbering.js';
import { sendPaymentEvent } from '../services/paymentEvents.js';
import { renderReceiptPdf } from '../services/simplePdf.js';
import {
  SALE_STAGES, allocatePayment, applyAllocations, buildAgeingReport, buildSchedule, canApproveDiscount,
  evaluateDiscount, manualStageError, outstandingMinor, stageFromPayments, stageIndex, startOfUtcDay,
} from '../services/salesFinance.js';

const router = Router();
router.use(requireAuth);
router.use(async (_req, _res, next) => {
  try { await connectDB(); next(); } catch (error) { next(error); }
});

const managers = requireRole('admin', 'manager');
const isId = (value) => mongoose.isValidObjectId(value);
const idField = z.string().refine(isId, 'Invalid id');
const kobo = z.number().int().safe().nonnegative();
// JavaScript quietly turns 30 February into 2 March, so plain dates must survive a round trip.
const dateField = z.string().refine((value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? date.toISOString().slice(0, 10) === value : /^\d{4}-\d{2}-\d{2}T/.test(value);
}, 'Invalid date');
const endOfRange = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? new Date(new Date(value).getTime() + 86_399_999) : new Date(value));
const audit = (entry, session) => EnterpriseAudit.create([{ kind: 'sale', ...entry }], session ? { session } : undefined);
const rangeError = (error) => { if (error instanceof RangeError) throw new DomainError(422, error.message); throw error; };

const visibleTo = (user) => (user.role === 'rep' ? { agent: user.id } : {});
const loadSale = async (req, extra = {}) => {
  if (!isId(req.params.id)) throw new DomainError(400, 'Invalid sale id');
  const sale = await Sale.findOne({ _id: req.params.id, ...visibleTo(req.user), ...extra });
  if (!sale) throw new DomainError(404, 'Sale not found');
  return sale;
};

// ---- Reports (declared before /:id so they are not mistaken for ids) --------------------------

router.get('/reports/ageing', managers, async (req, res) => {
  const asOf = req.query.asOf ? new Date(String(req.query.asOf)) : new Date();
  if (Number.isNaN(asOf.getTime())) return res.status(400).json({ error: 'Invalid asOf date' });
  const sales = await Sale.find({ status: 'active', 'installments.0': { $exists: true } })
    .select('lead customerName estateName installments').lean();
  const rows = sales.map((s) => ({ buyerKey: s.lead, buyerName: s.customerName, estateName: s.estateName, installments: s.installments }));
  res.json(buildAgeingReport(rows, asOf));
});

router.get('/dashboard', managers, async (req, res) => {
  const to = req.query.to ? endOfRange(String(req.query.to)) : new Date();
  const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) return res.status(400).json({ error: 'Invalid date range' });
  const today = startOfUtcDay(new Date());
  const won = { $regexMatch: { input: '$stageName', regex: 'won', options: 'i' } };
  const lost = { $regexMatch: { input: '$stageName', regex: 'lost', options: 'i' } };
  const [sales, collected, outstanding, overdue, units, topAgents, pipeline] = await Promise.all([
    Sale.aggregate([{ $match: { status: 'active', createdAt: { $gte: from, $lte: to } } }, { $group: { _id: null, count: { $sum: 1 }, valueMinor: { $sum: '$netPriceMinor' } } }]),
    Payment.aggregate([{ $match: { receivedAt: { $gte: from, $lte: to } } }, { $group: { _id: null, count: { $sum: 1 }, amountMinor: { $sum: '$amountMinor' } } }]),
    Sale.aggregate([{ $match: { status: 'active' } }, { $group: { _id: null, outstandingMinor: { $sum: { $subtract: ['$netPriceMinor', '$paidMinor'] } } } }]),
    Sale.aggregate([
      { $match: { status: 'active' } }, { $unwind: '$installments' },
      { $match: { 'installments.dueDate': { $lt: today } } },
      { $group: { _id: null, overdueMinor: { $sum: { $subtract: ['$installments.amountMinor', '$installments.paidMinor'] } } } },
    ]),
    EnterpriseRecord.aggregate([{ $match: { kind: 'property_unit' } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    Sale.aggregate([
      { $match: { status: 'active', createdAt: { $gte: from, $lte: to } } },
      { $group: { _id: '$agent', sales: { $sum: 1 }, valueMinor: { $sum: '$netPriceMinor' }, collectedMinor: { $sum: '$paidMinor' } } },
      { $sort: { valueMinor: -1 } }, { $limit: 10 },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'u' } },
      { $project: { sales: 1, valueMinor: 1, collectedMinor: 1, agentName: { $ifNull: [{ $arrayElemAt: ['$u.name', 0] }, 'Unknown'] } } },
    ]),
    Opportunity.aggregate([{ $match: { currency: 'NGN' } }, { $group: {
      _id: null,
      won: { $sum: { $cond: [won, 1, 0] } },
      lost: { $sum: { $cond: [lost, 1, 0] } },
      openCount: { $sum: { $cond: [{ $or: [won, lost] }, 0, 1] } },
      openValueNaira: { $sum: { $cond: [{ $or: [won, lost] }, 0, '$value'] } },
    } }]),
  ]);
  const p = pipeline[0] ?? { won: 0, lost: 0, openCount: 0, openValueNaira: 0 };
  res.json({
    period: { from, to },
    sales: { count: sales[0]?.count ?? 0, valueMinor: sales[0]?.valueMinor ?? 0 },
    collected: { count: collected[0]?.count ?? 0, amountMinor: collected[0]?.amountMinor ?? 0 },
    receivables: { outstandingMinor: outstanding[0]?.outstandingMinor ?? 0, overdueMinor: overdue[0]?.overdueMinor ?? 0 },
    units: Object.fromEntries(units.map((u) => [u._id, u.count])),
    topAgents: topAgents.map(({ _id, ...rest }) => ({ agentId: String(_id), ...rest })),
    pipeline: { openCount: p.openCount, openValueNaira: p.openValueNaira, won: p.won, lost: p.lost, conversionRate: p.won + p.lost ? Number((p.won / (p.won + p.lost)).toFixed(4)) : null },
  });
});

// ---- Sales ----------------------------------------------------------------------------------------

router.get('/', async (req, res) => {
  const filter = { ...visibleTo(req.user) };
  if (SALE_STAGES.includes(String(req.query.stage))) filter.stage = String(req.query.stage);
  if (['active', 'cancelled'].includes(String(req.query.status))) filter.status = String(req.query.status);
  if (req.query.overdue === '1') filter.installments = { $elemMatch: { status: { $ne: 'paid' }, dueDate: { $lt: startOfUtcDay(new Date()) } } };
  const sales = await Sale.find(filter).sort({ createdAt: -1 }).limit(200);
  res.json({ sales });
});

router.get('/:id', async (req, res) => {
  const sale = await loadSale(req);
  const payments = await Payment.find({ sale: sale._id }).sort({ receivedAt: -1, _id: -1 });
  res.json({ sale, payments });
});

// US-SLS-01: turn a won CRM opportunity into a sale without retyping customer details.
router.post('/', async (req, res) => {
  const parsed = z.object({ opportunityId: idField, unitId: idField, leadId: idField.optional(), discountMinor: kobo.default(0) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid sale', details: parsed.error.issues });
  const input = parsed.data;
  const opportunity = await Opportunity.findById(input.opportunityId);
  if (!opportunity) return res.status(404).json({ error: 'CRM opportunity not found' });
  if (!/won/i.test(opportunity.stageName)) return res.status(422).json({ error: 'Only a won opportunity can be converted into a sale' });
  if (req.user.role === 'rep' && String(opportunity.owner) !== req.user.id) return res.status(403).json({ error: 'You can only create sales from your own opportunities' });
  if (await Sale.exists({ opportunity: opportunity._id, status: 'active' })) return res.status(409).json({ error: 'A sale already exists for this opportunity' });
  // The buyer is the existing CRM contact, never a copy, so a repeat buyer keeps one record.
  const email = opportunity.contactEmail?.trim().toLowerCase();
  const lead = input.leadId ? await Lead.findById(input.leadId) : email ? await Lead.findOne({ email }).sort({ _id: 1 }) : null;
  if (!lead) return res.status(422).json({ error: 'No CRM contact is linked to this opportunity. Choose the buyer with leadId.' });
  const unit = await EnterpriseRecord.findOne({ _id: input.unitId, kind: 'property_unit' });
  if (!unit) return res.status(404).json({ error: 'Property unit not found' });
  let discount;
  try { discount = evaluateDiscount({ discountMinor: input.discountMinor, priceMinor: unit.amountMinor, role: req.user.role }); }
  catch (error) { return res.status(422).json({ error: error.message }); }
  const effectiveDiscount = discount.status === 'applied' ? input.discountMinor : 0;
  const unitLabel = `${unit.details?.estateName ?? 'Estate'}, ${unit.details?.unitNumber ?? unit.title}`;

  let sale;
  try {
    await runInTransaction(async (session) => {
      // One conditional update decides who gets the plot: available, or reserved for this same buyer.
      const claimed = await EnterpriseRecord.findOneAndUpdate(
        {
          _id: unit._id, kind: 'property_unit',
          $or: [
            { status: 'available' },
            { status: 'reserved', 'details.reservation.leadId': String(lead._id) },
            { status: 'reserved', 'details.reservation.opportunityId': String(opportunity._id) },
          ],
        },
        { $set: { status: 'sold_pending', 'details.availability': 'sold_pending', linkedLead: lead._id, linkedOpportunity: opportunity._id, updatedBy: req.user.id } },
        { new: true, session },
      );
      if (!claimed) throw new DomainError(409, 'This plot is not available, or it is reserved for a different buyer');
      const saleNumber = await nextNumber('SAL', session);
      [sale] = await Sale.create([{
        saleNumber, unit: unit._id, unitLabel, estateName: unit.details?.estateName ?? null,
        lead: lead._id, opportunity: opportunity._id, agent: opportunity.owner ?? req.user.id,
        customerName: lead.name, customerEmail: lead.email ?? null, customerPhone: lead.phone ?? null,
        listPriceMinor: unit.amountMinor, discountMinor: effectiveDiscount, netPriceMinor: unit.amountMinor - effectiveDiscount,
        discount: { status: discount.status, requestedMinor: input.discountMinor, bps: discount.bps, requiredRole: discount.requiredRole, requestedBy: req.user.id },
        stage: 'reserved', stageHistory: [{ stage: 'reserved', by: req.user.id, note: 'Sale created from won opportunity' }],
        createdBy: req.user.id,
      }], { session });
      await audit({ recordId: sale._id, action: 'sale_created', actor: req.user.id, amountMinor: sale.netPriceMinor, after: { saleNumber, unit: String(unit._id), discount: discount.status } }, session);
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'This plot already has an active sale' });
    throw error;
  }
  res.status(201).json({ sale });
});

// US-SLS-04: a discount above the submitter's limit waits here for the right approver.
router.post('/:id/discount/decision', managers, async (req, res) => {
  const parsed = z.object({ approve: z.boolean(), note: z.string().trim().max(500).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Say whether the discount is approved', details: parsed.error.issues });
  const sale = await loadSale(req, { 'discount.status': 'pending' });
  const { approve, note } = parsed.data;
  if (approve && !canApproveDiscount(req.user.role, sale.discount.bps)) {
    return res.status(403).json({ error: `This discount needs approval from ${sale.discount.requiredRole === 'admin' ? 'an executive' : 'a higher approval limit'}` });
  }
  const set = {
    'discount.status': approve ? 'approved' : 'rejected', 'discount.decidedBy': req.user.id, 'discount.decidedAt': new Date(), 'discount.note': note ?? null,
    ...(approve ? { discountMinor: sale.discount.requestedMinor, netPriceMinor: sale.listPriceMinor - sale.discount.requestedMinor } : {}),
  };
  const updated = await Sale.findOneAndUpdate({ _id: sale._id, status: 'active', 'discount.status': 'pending' }, { $set: set }, { new: true });
  if (!updated) return res.status(409).json({ error: 'This discount has already been decided' });
  await audit({ recordId: sale._id, action: 'discount_decided', actor: req.user.id, statusFrom: 'pending', statusTo: set['discount.status'], amountMinor: sale.discount.requestedMinor, reason: note ?? null });
  res.json({ sale: updated });
});

// US-FIN-01: create the payment plan, or change it before any money has come in.
router.put('/:id/plan', managers, async (req, res) => {
  const parsed = z.object({
    type: z.enum(['outright', 'installment']), depositMinor: kobo.default(0), installments: z.number().int().min(1).max(120).default(1),
    firstDueDate: dateField, intervalMonths: z.number().int().min(1).max(12).default(1),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid payment plan', details: parsed.error.issues });
  const sale = await loadSale(req, { status: 'active' });
  if (sale.discount.status === 'pending') return res.status(409).json({ error: 'The discount must be approved or rejected before a plan is created' });
  if (sale.paidMinor > 0) return res.status(409).json({ error: 'The plan cannot be changed once payments have been recorded' });
  let schedule;
  try { schedule = buildSchedule({ ...parsed.data, netPriceMinor: sale.netPriceMinor }); }
  catch (error) { return res.status(422).json({ error: error.message }); }
  const before = sale.installments.length ? { planType: sale.planType, installments: sale.toObject().installments } : undefined;
  const updated = await Sale.findOneAndUpdate(
    { _id: sale._id, status: 'active', paidMinor: 0, 'discount.status': { $ne: 'pending' } },
    { $set: { installments: schedule, planType: parsed.data.type } },
    { new: true },
  );
  if (!updated) return res.status(409).json({ error: 'The sale changed while the plan was being saved. Refresh and try again.' });
  await audit({ recordId: sale._id, action: before ? 'plan_changed' : 'plan_created', actor: req.user.id, amountMinor: sale.netPriceMinor, before, after: { planType: parsed.data.type, installments: schedule } });
  res.json({ sale: updated });
});

// US-FIN-02: record a payment, apply it to the earliest unpaid installments and issue a numbered receipt.
router.post('/:id/payments', managers, async (req, res) => {
  const parsed = z.object({
    amountMinor: kobo.refine((n) => n > 0, 'Amount must be greater than zero'), method: z.enum(['bank_transfer', 'cash', 'pos', 'cheque']),
    reference: z.string().trim().min(1).max(120), receivedAt: dateField, confirmDuplicate: z.boolean().default(false),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid payment', details: parsed.error.issues });
  const input = parsed.data;
  const receivedAt = new Date(input.receivedAt);
  if (receivedAt.getTime() > Date.now() + 86_400_000) return res.status(422).json({ error: 'The payment date cannot be in the future' });
  const referenceKey = input.reference.toLowerCase().replace(/\s+/g, '');
  const previous = await Payment.findOne({ referenceKey }).select('receiptNumber sale amountMinor receivedAt').lean();
  if (previous && !input.confirmDuplicate) {
    return res.status(409).json({
      error: 'A payment with this bank reference has already been recorded. Check it, then confirm to save anyway.',
      code: 'POSSIBLE_DUPLICATE',
      existing: { receiptNumber: previous.receiptNumber, saleId: String(previous.sale), amountMinor: previous.amountMinor, receivedAt: previous.receivedAt },
    });
  }
  await loadSale(req, { status: 'active' });

  let payment;
  let saleAfter;
  await runInTransaction(async (session) => {
    const sale = await Sale.findOne({ _id: req.params.id, status: 'active' }).session(session);
    if (!sale) throw new DomainError(404, 'Sale not found');
    if (!sale.installments.length) throw new DomainError(409, 'Create the payment plan before recording payments');
    const current = sale.toObject().installments;
    let allocations;
    try { allocations = allocatePayment(current, input.amountMinor); } catch (error) { rangeError(error); }
    const updated = applyAllocations(current, allocations, receivedAt);
    const balanceAfterMinor = outstandingMinor(updated);
    const receiptNumber = await nextNumber('RCT', session);
    sale.installments = updated;
    sale.paidMinor += input.amountMinor;
    const stage = stageFromPayments(updated);
    if (stage && stageIndex(stage) > stageIndex(sale.stage)) {
      sale.stage = stage;
      sale.stageHistory.push({ stage, by: req.user.id, auto: true, note: `Set automatically by receipt ${receiptNumber}` });
    }
    await sale.save({ session });
    [payment] = await Payment.create([{
      receiptNumber, sale: sale._id, lead: sale.lead, amountMinor: input.amountMinor, method: input.method, reference: input.reference, referenceKey,
      receivedAt, allocations, balanceAfterMinor, duplicateConfirmed: Boolean(previous), recordedBy: req.user.id,
    }], { session });
    // Fully paid: the plot is now sold, not just pending (US-SLS-03).
    if (balanceAfterMinor === 0) {
      await EnterpriseRecord.updateOne(
        { _id: sale.unit, kind: 'property_unit', status: { $in: ['sold_pending', 'sold'] } },
        { $set: { status: 'sold', 'details.availability': 'sold', updatedBy: req.user.id } },
        { session },
      );
    }
    await audit({ recordId: sale._id, action: 'payment_recorded', actor: req.user.id, amountMinor: input.amountMinor, after: { receiptNumber, reference: input.reference, allocations, balanceAfterMinor, duplicateConfirmed: Boolean(previous) } }, session);
    saleAfter = sale;
  });
  void sendPaymentEvent('payment.received', {
    receiptNumber: payment.receiptNumber, saleNumber: saleAfter.saleNumber, amountMinor: payment.amountMinor, balanceAfterMinor: payment.balanceAfterMinor,
    buyer: { name: saleAfter.customerName, email: saleAfter.customerEmail, phone: saleAfter.customerPhone },
  });
  res.status(201).json({ payment, sale: saleAfter });
});

router.get('/:id/payments/:paymentId/receipt.pdf', async (req, res) => {
  if (!isId(req.params.paymentId)) return res.status(400).json({ error: 'Invalid receipt id' });
  const sale = await loadSale(req);
  const payment = await Payment.findOne({ _id: req.params.paymentId, sale: sale._id });
  if (!payment) return res.status(404).json({ error: 'Receipt not found' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${payment.receiptNumber}.pdf"`);
  res.send(renderReceiptPdf({ receipt: payment, sale }));
});

// US-SLS-03: manual stage changes (offer, agreement, allocation, deed). Payments set the rest.
router.post('/:id/stage', managers, async (req, res) => {
  const parsed = z.object({ stage: z.enum(SALE_STAGES), note: z.string().trim().max(500).optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a valid stage', details: parsed.error.issues });
  const sale = await loadSale(req, { status: 'active' });
  const problem = manualStageError({ stage: sale.stage, hasPlan: sale.installments.length > 0 }, parsed.data.stage);
  if (problem) return res.status(409).json({ error: problem });
  const updated = await Sale.findOneAndUpdate(
    { _id: sale._id, status: 'active', stage: sale.stage },
    { $set: { stage: parsed.data.stage }, $push: { stageHistory: { stage: parsed.data.stage, at: new Date(), by: req.user.id, note: parsed.data.note ?? null, auto: false } } },
    { new: true },
  );
  if (!updated) return res.status(409).json({ error: 'The sale changed while you were updating it. Refresh and try again.' });
  await audit({ recordId: sale._id, action: 'sale_stage_changed', actor: req.user.id, statusFrom: sale.stage, statusTo: parsed.data.stage, reason: parsed.data.note ?? null });
  res.json({ sale: updated });
});

// Cancelling frees the plot. A sale that has already taken payments needs the refund approval
// workflow (Phase 2), so for now it cannot be cancelled here.
router.post('/:id/cancel', managers, async (req, res) => {
  const parsed = z.object({ reason: z.string().trim().min(5).max(500) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A reason of at least 5 characters is required', details: parsed.error.issues });
  const sale = await loadSale(req, { status: 'active' });
  if (sale.paidMinor > 0) return res.status(409).json({ error: 'This sale has payments on it. Cancelling it needs the refund approval process, which is not available yet.' });
  const now = new Date();
  await runInTransaction(async (session) => {
    const cancelled = await Sale.updateOne({ _id: sale._id, status: 'active', paidMinor: 0 }, { $set: { status: 'cancelled', cancelledAt: now, cancelReason: parsed.data.reason } }, { session });
    if (cancelled.modifiedCount !== 1) throw new DomainError(409, 'A payment was recorded while you were cancelling. Refresh and try again.');
    await EnterpriseRecord.updateOne(
      { _id: sale.unit, kind: 'property_unit', status: 'sold_pending' },
      { $set: { status: 'available', 'details.availability': 'available', linkedLead: null, linkedOpportunity: null, updatedBy: req.user.id }, $unset: { 'details.reservation': '' } },
      { session },
    );
    await audit({ recordId: sale._id, action: 'sale_cancelled', actor: req.user.id, statusFrom: 'active', statusTo: 'cancelled', reason: parsed.data.reason }, session);
  });
  res.json({ sale: await Sale.findById(sale._id) });
});

export default router;
