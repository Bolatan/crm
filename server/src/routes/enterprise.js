import { runInTransaction } from '../services/tx.js';
import { DomainError } from '../services/domainError.js';
import { unitReferenceForId } from '../services/unitReference.js';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { connectDB } from '../db.js';
import EnterpriseRecord, { ENTERPRISE_KINDS } from '../models/EnterpriseRecord.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import Sale from '../models/Sale.js';
import { enterpriseEditProblem, prepareEnterpriseEdit, applyEnterpriseEdit } from '../services/enterpriseEdit.js';
import Lead from '../models/Lead.js';
import { Opportunity } from '../models/Opportunity.js';
import User from '../models/User.js';
import { buildInstallmentSchedule, calculateCommissionMinor, calculateInvoiceAmountMinor } from '../services/enterpriseFinance.js';
import { requireAuth, requireRole } from '../middleware/session.js';
import { queuePropertySync } from '../services/propertyInventorySync.js';
import { postInvoiceIssueJournal, postInvoiceReceiptJournal, postInvoiceRefundJournal } from '../services/invoiceAccounting.js';

const router = Router();
router.use(requireAuth);
router.use(async (_req, _res, next) => {
  try { await connectDB(); next(); } catch (error) { next(error); }
});

const managers = requireRole('admin', 'manager');
const isId = (value) => mongoose.isValidObjectId(value);
const minor = z.number().int().safe().nonnegative();
const idField = z.string().refine(isId, 'Invalid record id');
const dateField = z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => { const date = new Date(`${value}T00:00:00.000Z`); return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value; }, 'Invalid calendar date'));
const common = {
  title: z.string().trim().min(1).max(200),
  status: z.string().trim().min(1).max(40).default('active'),
  dueAt: dateField.optional(),
  linkedLead: idField.optional(),
  linkedOpportunity: idField.optional(),
};
const lineItem = z.object({
  description: z.string().trim().min(1).max(240),
  quantity: z.number().positive().max(10000),
  unitPriceMinor: minor,
}).strict();
const detailSchemas = {
  estate: z.object({ location: z.string().trim().min(1).max(160), phase: z.string().trim().max(80).optional(), plannedUnits: z.number().int().positive().max(100000).optional() }).strict(),
  property_unit: z.object({ estateName: z.string().trim().min(1).max(160), unitNumber: z.string().trim().min(1).max(80), assetType: z.enum(['plot', 'house', 'flat', 'commercial']), areaSqm: z.number().positive().max(1000000).optional(), bedrooms: z.number().int().min(0).max(100).optional(), priceMinor: minor, availability: z.literal('available').default('available') }).strict(),
  invoice: z.object({ invoiceNumber: z.string().trim().min(1).max(80), customerName: z.string().trim().min(1).max(160), customerEmail: z.string().trim().email().max(254).optional(), issueDate: dateField, dueDate: dateField, lines: z.array(lineItem).min(1).max(100), taxBasisPoints: z.number().int().min(0).max(10000).optional(), vatBasisPoints: z.number().int().min(0).max(10000).default(0), withholdingTaxBasisPoints: z.number().int().min(0).max(10000).default(0), discountMinor: minor.default(0), initialDepositMinor: minor.default(0), installmentCount: z.number().int().min(1).max(60).default(1), firstInstallmentDate: dateField.optional(), intervalDays: z.number().int().min(1).max(365).default(30) }).strict().refine((value) => new Date(value.dueDate) >= new Date(value.issueDate) && (!value.firstInstallmentDate || new Date(value.firstInstallmentDate) >= new Date(value.issueDate)), { path: ['dueDate'], message: 'Invoice and installment dates must not be before the issue date' }),
  receipt: z.object({ invoiceId: idField, amountMinor: minor.refine((n) => n > 0), method: z.enum(['bank_transfer', 'cash', 'pos', 'cheque']), reference: z.string().trim().min(1).max(120), receivedAt: dateField }).strict(),
  contract: z.object({ customerName: z.string().trim().min(1).max(160), contractType: z.enum(['offer_letter', 'allocation_letter', 'deed', 'lease', 'other']), opportunityId: idField.optional(), propertyUnitId: idField.optional(), effectiveDate: dateField.optional(), expiryDate: dateField.optional(), status: z.enum(['draft', 'review', 'signed', 'void']).default('draft') }).strict(),
  commission: z.object({ agentId: idField, opportunityId: idField.optional(), commissionTier: z.enum(['standard', 'silver', 'gold', 'marketer']).default('standard'), basisMinor: minor, rateBasisPoints: z.number().int().min(0).max(10000), payoutStatus: z.enum(['pending', 'approved', 'paid', 'clawback']).default('pending') }).strict(),
  legal_document: z.object({ propertyUnitId: idField, documentType: z.enum(['title', 'survey', 'certificate', 'deed', 'other']), verificationStatus: z.enum(['pending', 'verified', 'rejected']).default('pending'), documentName: z.string().trim().min(1).max(180), documentReference: z.string().trim().max(180).optional(), notes: z.string().max(1000).optional() }).strict(),
  development_project: z.object({ estateName: z.string().trim().min(1).max(160), contractor: z.string().trim().max(160).optional(), budgetMinor: minor, spentMinor: minor.default(0), milestone: z.string().trim().max(160).optional(), targetDate: dateField.optional() }).strict(),
  agro_investment: z.object({ projectName: z.string().trim().min(1).max(160), investorName: z.string().trim().min(1).max(160), principalMinor: minor, expectedReturnBasisPoints: z.number().int().min(0).max(100000), maturityDate: dateField.optional(), payoutStatus: z.enum(['active', 'matured', 'paid', 'paused']).default('active') }).strict(),
  procurement: z.object({ vendorName: z.string().trim().min(1).max(160), itemDescription: z.string().trim().min(1).max(500), quantity: z.number().positive().max(100000), unitPriceMinor: minor, approvalStatus: z.enum(['requested', 'approved', 'rejected', 'ordered', 'received']).default('requested'), neededBy: dateField.optional() }).strict(),
  employee: z.object({ employeeName: z.string().trim().min(1).max(160), workEmail: z.string().trim().email().max(254), department: z.string().trim().min(1).max(100), jobTitle: z.string().trim().min(1).max(120), grossPayMinor: minor, pensionBasisPoints: z.number().int().min(0).max(10000).default(0), attendanceDays: z.number().int().min(0).max(31).default(0), reviewStatus: z.enum(['not_due', 'due', 'complete']).default('not_due') }).strict(),
  rental: z.object({ propertyUnitId: idField, tenantName: z.string().trim().min(1).max(160), tenantEmail: z.string().trim().email().max(254).optional(), monthlyRentMinor: minor, leaseStart: dateField, leaseEnd: dateField, rentStatus: z.enum(['current', 'due', 'overdue', 'ended']).default('current'), maintenanceNotes: z.string().max(1000).optional() }).strict().refine((value) => new Date(value.leaseEnd) > new Date(value.leaseStart), { path: ['leaseEnd'], message: 'Lease end must be after its start' }),
};

const readOnlyForReps = new Set(['estate', 'property_unit', 'development_project']);
const adminOnly = new Set(['employee']);
const cleanObject = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : null;
const toDate = (value) => value ? new Date(value) : null;
const toMinor = (value) => Number.isSafeInteger(value) ? value : 0;

router.get('/summary', managers, async (_req, res) => {
  const [invoices, inventory, development, commissions, pipeline, topAgents] = await Promise.all([
    EnterpriseRecord.aggregate([{ $match: { kind: 'invoice', status: { $ne: 'void' } } }, { $group: { _id: null, count: { $sum: 1 }, invoicedMinor: { $sum: '$amountMinor' }, collectedMinor: { $sum: '$paidMinor' } } }]),
    EnterpriseRecord.aggregate([{ $match: { kind: 'property_unit' } }, { $group: { _id: null, units: { $sum: 1 }, available: { $sum: { $cond: [{ $eq: ['$details.availability', 'available'] }, 1, 0] } }, reserved: { $sum: { $cond: [{ $eq: ['$details.availability', 'reserved'] }, 1, 0] } }, sold: { $sum: { $cond: [{ $in: ['$details.availability', ['sold', 'allocated']] }, 1, 0] } } } }]),
    EnterpriseRecord.aggregate([{ $match: { kind: 'development_project' } }, { $group: { _id: null, budgetMinor: { $sum: '$amountMinor' }, count: { $sum: 1 } } }]),
    EnterpriseRecord.aggregate([{ $match: { kind: 'commission', status: { $in: ['pending', 'approved'] } } }, { $group: { _id: null, pendingMinor: { $sum: '$amountMinor' }, count: { $sum: 1 } } }]),
    Opportunity.aggregate([{ $match: { currency: 'NGN' } }, { $group: { _id: null, count: { $sum: 1 }, wonCount: { $sum: { $cond: [{ $regexMatch: { input: '$stageName', regex: /^won$/i } }, 1, 0] } }, value: { $sum: { $cond: [{ $not: [{ $regexMatch: { input: '$stageName', regex: /^(won|lost)$/i } }] }, { $multiply: ['$value', 100] }, 0] } }, weightedValue: { $sum: { $cond: [{ $not: [{ $regexMatch: { input: '$stageName', regex: /^(won|lost)$/i } }] }, { $multiply: ['$value', { $divide: ['$probability', 100] }, 100] }, 0] } } } }]),
    Opportunity.aggregate([{ $match: { currency: 'NGN', owner: { $ne: null }, stageName: { $regex: /^won$/i } } }, { $group: { _id: '$owner', count: { $sum: 1 }, value: { $sum: '$value' } } }, { $sort: { value: -1 } }, { $limit: 5 }]),
  ]);
  const invoice = invoices[0] || { count: 0, invoicedMinor: 0, collectedMinor: 0 };
  const agentUsers = await User.find({ _id: { $in: topAgents.map((agent) => agent._id) } }).select('name').lean();
  const agentNames = new Map(agentUsers.map((agent) => [String(agent._id), agent.name]));
  const pipelineSummary = pipeline[0] || { count: 0, wonCount: 0, value: 0, weightedValue: 0 };
  res.json({
    invoices: { ...invoice, outstandingMinor: invoice.invoicedMinor - invoice.collectedMinor },
    inventory: inventory[0] || { units: 0, available: 0, reserved: 0, sold: 0 },
    development: development[0] || { budgetMinor: 0, count: 0 },
    commissions: commissions[0] || { pendingMinor: 0, count: 0 },
    pipeline: { ...pipelineSummary, conversionRate: pipelineSummary.count ? Math.round((pipelineSummary.wonCount / pipelineSummary.count) * 100) : 0 },
    topAgents: topAgents.map((agent) => ({ id: String(agent._id), name: agentNames.get(String(agent._id)) || 'Sales agent', wonDeals: agent.count, valueMinor: Math.round(agent.value * 100) })),
  });
});

router.get('/', async (req, res) => {
  const kind = String(req.query.kind || '');
  if (!ENTERPRISE_KINDS.includes(kind)) return res.status(400).json({ error: 'Choose a supported module' });
  if (adminOnly.has(kind) && req.user.role !== 'admin') return res.status(403).json({ error: 'You do not have permission to view this module' });
  if (req.user.role === 'rep' && !readOnlyForReps.has(kind)) return res.status(403).json({ error: 'You do not have permission to view this module' });
  const filter = { kind };
  if (req.query.status) filter.status = String(req.query.status).slice(0, 40);
  if (kind === 'receipt' && req.query.reconciliationStatus === 'pending') filter['details.reconciliationStatus'] = { $ne: 'reconciled' };
  const records = await EnterpriseRecord.find(filter).sort({ updatedAt: -1 }).limit(500).lean();
  res.json({ records: records.map((record) => ({ ...record, id: String(record._id), _id: undefined, __v: undefined, editable: !enterpriseEditProblem(record, req.user.role) })) });
});

router.post('/', managers, async (req, res) => {
  const body = cleanObject(req.body);
  if (!body || !ENTERPRISE_KINDS.includes(body.kind)) return res.status(400).json({ error: 'Unsupported module record' });
  if (body.kind === 'receipt' || body.kind === 'refund') return res.status(400).json({ error: 'Record receipts and refunds through their invoice workflows' });
  if (adminOnly.has(body.kind) && req.user.role !== 'admin') return res.status(403).json({ error: 'Administrator access is required' });
  const creationDetails = body.kind === 'property_unit' ? detailSchemas.property_unit.omit({ unitNumber: true }) : detailSchemas[body.kind];
  const schema = z.object({ ...common, kind: z.literal(body.kind), details: creationDetails }).strict();
  const parsed = schema.safeParse(body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid record', details: parsed.error.issues });
  const input = parsed.data;
  const details = input.details;
  const [linkedLeadExists, linkedOpportunityExists] = await Promise.all([
    input.linkedLead ? Lead.exists({ _id: input.linkedLead }) : Promise.resolve(true),
    input.linkedOpportunity ? Opportunity.exists({ _id: input.linkedOpportunity }) : Promise.resolve(true),
  ]);
  if (!linkedLeadExists) return res.status(404).json({ error: 'Linked CRM lead not found' });
  if (!linkedOpportunityExists) return res.status(404).json({ error: 'Linked CRM opportunity not found' });
  if (input.kind === 'legal_document' && !await EnterpriseRecord.exists({ _id: details.propertyUnitId, kind: 'property_unit' })) return res.status(404).json({ error: 'Linked property unit not found' });
  if (input.kind === 'commission') {
    const [agentExists, commissionOpportunityExists] = await Promise.all([
      User.exists({ _id: details.agentId }),
      details.opportunityId ? Opportunity.exists({ _id: details.opportunityId }) : Promise.resolve(true),
    ]);
    if (!agentExists) return res.status(404).json({ error: 'Commission agent not found' });
    if (!commissionOpportunityExists) return res.status(404).json({ error: 'Commission opportunity not found' });
  }
  let amountMinor = 0;
  if (input.kind === 'property_unit') amountMinor = details.priceMinor;
  if (input.kind === 'invoice') {
    try {
      const tax = calculateInvoiceAmountMinor(details);
      amountMinor = tax.totalMinor;
      Object.assign(details, tax);
      details.schedule = buildInstallmentSchedule(amountMinor, details.initialDepositMinor, details.installmentCount, details.firstInstallmentDate || details.dueDate, details.intervalDays, details.issueDate);
    } catch (error) { return res.status(400).json({ error: error.message }); }
  }
  if (input.kind === 'commission') {
    try { amountMinor = calculateCommissionMinor(details.basisMinor, details.rateBasisPoints); }
    catch (error) { return res.status(400).json({ error: error.message }); }
  }
  if (input.kind === 'development_project') amountMinor = details.budgetMinor;
  if (input.kind === 'agro_investment') amountMinor = details.principalMinor;
  if (input.kind === 'procurement') amountMinor = Math.round(details.quantity * details.unitPriceMinor);
  if (input.kind === 'employee') amountMinor = details.grossPayMinor;
  if (input.kind === 'rental') amountMinor = details.monthlyRentMinor;
  if (!Number.isSafeInteger(amountMinor)) return res.status(400).json({ error: 'Amount exceeds the supported range' });
  if (input.kind === 'invoice' && amountMinor <= 0) return res.status(422).json({ error: 'Invoice total must be greater than zero' });
  let record;
  try {
    const initialStatus = {
      invoice: 'draft', property_unit: details.availability || 'available', contract: details.status || 'draft',
      commission: details.payoutStatus || 'pending', legal_document: details.verificationStatus || 'pending',
      procurement: details.approvalStatus || 'requested', agro_investment: details.payoutStatus || 'active',
      rental: details.rentStatus || 'current',
    }[input.kind] || input.status;
    record = new EnterpriseRecord({
      kind: input.kind,
      title: input.title,
      status: initialStatus,
      amountMinor,
      dueAt: toDate(input.dueAt),
      details,
      linkedLead: input.linkedLead || null,
      linkedOpportunity: input.linkedOpportunity || null,
      createdBy: req.user.id,
      updatedBy: req.user.id,
    });
    if (input.kind === 'property_unit') {
      record.details.unitNumber = unitReferenceForId(record._id);
      record.markModified('details');
    }
    await record.save();
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'A record with that invoice or receipt reference already exists' });
    throw error;
  }
  await EnterpriseAudit.create({ recordId: record._id, kind: record.kind, action: 'created', actor: req.user.id });
  if (record.kind === 'property_unit') await queuePropertySync(record._id, 'created');
  res.status(201).json({ record });
});

// Full form edit for the current editable fields only. Workflow status, payment balances,
// existing CRM links and price-change approvals cannot be changed through this endpoint.
router.patch('/:id', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid record id' });
  const parsed = z.object({
    title: common.title,
    details: z.record(z.string(), z.unknown()),
    updatedAt: z.string().datetime({ offset: true }),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid edit request', details: parsed.error.issues });
  let updated;
  try {
    await runInTransaction(async (session) => {
      const record = await EnterpriseRecord.findOne({ _id: req.params.id, deletedAt: null }).session(session);
      if (!record) throw new DomainError(404, 'Record not found');
      if (adminOnly.has(record.kind) && req.user.role !== 'admin') throw new DomainError(403, 'Administrator access is required');
      const problem = enterpriseEditProblem(record, req.user.role);
      if (problem) throw new DomainError(409, problem);
      if (!record.updatedAt || +record.updatedAt !== +new Date(parsed.data.updatedAt)) throw new DomainError(409, 'This record changed after you opened it. Cancel, refresh and try again.');

      const candidate = prepareEnterpriseEdit(record, parsed.data.details);
      const validated = detailSchemas[record.kind].safeParse(candidate);
      if (!validated.success) throw new DomainError(422, 'Invalid record details', { details: validated.error.issues });
      const next = applyEnterpriseEdit(record, validated.data);

      if (record.kind === 'legal_document' || record.kind === 'rental') {
        if (!await EnterpriseRecord.exists({ _id: next.details.propertyUnitId, kind: 'property_unit', deletedAt: null }).session(session)) throw new DomainError(404, 'Linked property unit not found');
      }
      if (record.kind === 'commission' && !await User.exists({ _id: next.details.agentId }).session(session)) throw new DomainError(404, 'Commission agent not found');
      if (record.kind === 'estate' && parsed.data.title !== record.title) {
        if (await EnterpriseRecord.exists({ 'details.estateName': record.title, deletedAt: null }).session(session)) throw new DomainError(409, 'This estate name is used by other records and cannot be changed here.');
      }
      if (record.kind === 'property_unit') {
        const keyChanged = ['estateName', 'unitNumber', 'assetType', 'areaSqm'].some(key => next.details[key] !== record.details[key]);
        if (await Sale.exists({ unit: record._id, status: 'active' }).session(session)) throw new DomainError(409, 'This unit is associated with an active sale.');
        if (keyChanged && (await Sale.exists({ unit: record._id }).session(session) ||
          await EnterpriseRecord.exists({ 'details.propertyUnitId': { $in: [String(record._id), record._id] }, deletedAt: null }).session(session))) {
          throw new DomainError(409, 'Plot identity or size cannot be changed once related sales, legal, contract or rental records exist.');
        }
      }

      const before = { title: record.title, amountMinor: record.amountMinor, details: record.details };
      const changes = { title: parsed.data.title, ...next, updatedBy: req.user.id };
      updated = await EnterpriseRecord.findOneAndUpdate(
        { _id: record._id, kind: record.kind, status: record.status, paidMinor: record.paidMinor || 0, deletedAt: null, updatedAt: new Date(parsed.data.updatedAt) },
        { $set: changes },
        { new: true, runValidators: true, session },
      );
      if (!updated) throw new DomainError(409, 'This record changed after you opened it. Cancel, refresh and try again.');
      await EnterpriseAudit.create([{
        recordId: record._id, kind: record.kind, action: 'updated', actor: req.user.id,
        statusFrom: record.status, statusTo: record.status, amountMinor: next.amountMinor,
        before, after: { title: updated.title, amountMinor: updated.amountMinor, details: updated.details },
      }], { session });
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'Another record already has that reference or unit number.' });
    throw error;
  }
  if (updated.kind === 'property_unit') {
    // Queue the existing website synchronization after the edit has committed.
    try { await queuePropertySync(updated._id, 'updated', { deliver: false }); }
    catch (error) { console.error('Could not queue property update', error?.code || error?.name); return res.json({ record: updated, warning: 'Record saved. Website synchronization could not be queued; retry from the inventory sync workflow.' }); }
  }
  res.json({ record: updated });
});

router.post('/:id/reserve', requireRole('admin', 'manager', 'rep'), async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid property unit id' });
  const parsed = z.object({ leadId: idField, opportunityId: idField.optional(), expiresAt: dateField }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid reservation', details: parsed.error.issues });
  const expiresAt = toDate(parsed.data.expiresAt);
  const now = new Date();
  if (expiresAt <= now || expiresAt > new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)) {
    return res.status(422).json({ error: 'Reservation expiry must be within the next 30 days' });
  }
  const [leadExists, opportunityExists] = await Promise.all([
    Lead.exists({ _id: parsed.data.leadId }),
    parsed.data.opportunityId ? Opportunity.exists({ _id: parsed.data.opportunityId }) : Promise.resolve(true),
  ]);
  if (!leadExists) return res.status(404).json({ error: 'CRM lead not found' });
  if (!opportunityExists) return res.status(404).json({ error: 'CRM opportunity not found' });
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'property_unit', status: 'available', 'details.availability': 'available' },
    { $set: {
      status: 'reserved',
      'details.availability': 'reserved',
      'details.reservation': { leadId: parsed.data.leadId, opportunityId: parsed.data.opportunityId || null, agentId: req.user.id, expiresAt, reservedAt: now },
      linkedLead: parsed.data.leadId,
      linkedOpportunity: parsed.data.opportunityId || null,
      updatedBy: req.user.id,
    } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'This property unit is no longer available' });
  await EnterpriseAudit.create({ recordId: record._id, kind: record.kind, action: 'status_changed', actor: req.user.id, statusFrom: 'available', statusTo: 'reserved', expiresAt });
  await queuePropertySync(record._id, 'availability_changed');
  res.status(201).json({ record });
});

router.post('/:id/reservation/extend', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid property unit id' });
  const parsed = z.object({ expiresAt: dateField, reason: z.string().trim().min(5).max(500) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A new expiry date and reason are required', details: parsed.error.issues });
  const expiresAt = toDate(parsed.data.expiresAt);
  const now = new Date();
  if (expiresAt <= now || expiresAt > new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)) {
    return res.status(422).json({ error: 'Reservation expiry must be within the next 30 days' });
  }
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'property_unit', status: 'reserved', 'details.reservation.expiresAt': { $lt: expiresAt } },
    { $set: { 'details.reservation.expiresAt': expiresAt, 'details.reservation.extendedAt': now, 'details.reservation.extendedBy': req.user.id, 'details.reservation.extensionReason': parsed.data.reason, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'Only an active reservation can be extended, and the new expiry must be later than its current expiry' });
  await EnterpriseAudit.create({ recordId: record._id, kind: record.kind, action: 'reservation_extended', actor: req.user.id, statusFrom: 'reserved', statusTo: 'reserved', reason: parsed.data.reason, expiresAt });
  res.json({ record });
});

router.post('/:id/allocate', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid property unit id' });
  const parsed = z.object({ leadId: idField, opportunityId: idField.optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A valid CRM lead is required for allocation', details: parsed.error.issues });
  const [leadExists, opportunityExists] = await Promise.all([
    Lead.exists({ _id: parsed.data.leadId }),
    parsed.data.opportunityId ? Opportunity.exists({ _id: parsed.data.opportunityId }) : Promise.resolve(true),
  ]);
  if (!leadExists) return res.status(404).json({ error: 'CRM lead not found' });
  if (!opportunityExists) return res.status(404).json({ error: 'CRM opportunity not found' });
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'property_unit', 'details.availability': 'available' },
    { $set: { status: 'allocated', 'details.availability': 'allocated', linkedLead: parsed.data.leadId, linkedOpportunity: parsed.data.opportunityId || null, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'This property unit is no longer available' });
  await EnterpriseAudit.create({ recordId: record._id, kind: record.kind, action: 'status_changed', actor: req.user.id, statusFrom: 'available', statusTo: 'allocated' });
  await queuePropertySync(record._id, 'availability_changed');
  res.json({ record });
});

router.post('/:id/receipts', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice id' });
  const parsed = detailSchemas.receipt.safeParse({ ...cleanObject(req.body), invoiceId: req.params.id });
  if (!parsed.success) return res.status(400).json({ error: 'Invalid receipt', details: parsed.error.issues });
  if (req.user.role !== 'admin' && !parsed.data.reference.trim()) return res.status(403).json({ error: 'A payment reference is required' });
  const invoice = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'invoice' });
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  if (!['issued', 'partially_paid'].includes(invoice.status)) return res.status(409).json({ error: 'Only issued invoices can receive a manual payment' });
  if (parsed.data.amountMinor > invoice.amountMinor - invoice.paidMinor) return res.status(422).json({ error: 'Payment exceeds the outstanding invoice balance' });
  const session = await mongoose.startSession();
  let receipt;
  try {
    await session.withTransaction(async () => {
      const currentInvoice = await EnterpriseRecord.findOne({ _id: invoice._id, kind: 'invoice' }).session(session);
      if (!currentInvoice || !['issued', 'partially_paid'].includes(currentInvoice.status)) throw new Error('INVOICE_BALANCE_CHANGED');
      if (parsed.data.amountMinor > currentInvoice.amountMinor - currentInvoice.paidMinor) throw new Error('INVOICE_BALANCE_CHANGED');
      const schedule = Array.isArray(currentInvoice.details?.schedule) && currentInvoice.details.schedule.length
        ? currentInvoice.details.schedule.map((item) => ({ ...item }))
        : [{ number: 1, label: 'Invoice balance', amountMinor: currentInvoice.amountMinor, paidMinor: currentInvoice.paidMinor, dueDate: currentInvoice.details?.dueDate || currentInvoice.dueAt, status: 'due' }];
      let remainingToApply = parsed.data.amountMinor;
      const allocations = [];
      for (const installment of schedule) {
        const unpaid = installment.amountMinor - installment.paidMinor;
        if (unpaid <= 0 || remainingToApply <= 0) continue;
        const applied = Math.min(unpaid, remainingToApply);
        installment.paidMinor += applied;
        installment.status = installment.paidMinor === installment.amountMinor ? 'paid' : 'partially_paid';
        allocations.push({ installmentNumber: installment.number, amountMinor: applied });
        remainingToApply -= applied;
      }
      if (remainingToApply > 0) throw new Error('PAYMENT_EXCEEDS_SCHEDULE');
      const updated = await EnterpriseRecord.findOneAndUpdate(
        { _id: invoice._id, kind: 'invoice', status: { $in: ['issued', 'partially_paid'] }, $expr: { $lte: [{ $add: ['$paidMinor', parsed.data.amountMinor] }, '$amountMinor'] } },
        { $inc: { paidMinor: parsed.data.amountMinor }, $set: { updatedBy: req.user.id, 'details.schedule': schedule } },
        { new: true, session },
      );
      if (!updated) throw new Error('INVOICE_BALANCE_CHANGED');
      updated.details.schedule = schedule;
      updated.status = updated.paidMinor === updated.amountMinor ? 'paid' : 'partially_paid';
      await updated.save({ session });
      [receipt] = await EnterpriseRecord.create([{
        kind: 'receipt', title: `Receipt — ${updated.title}`, status: 'recorded', amountMinor: parsed.data.amountMinor,
        details: { ...parsed.data, allocations }, linkedLead: updated.linkedLead, linkedOpportunity: updated.linkedOpportunity,
        createdBy: req.user.id, updatedBy: req.user.id,
      }], { session });
      await postInvoiceReceiptJournal({ invoice: updated, receipt, createdBy: req.user.id, session });
      await EnterpriseAudit.create([{ recordId: updated._id, kind: 'invoice', action: 'payment_recorded', actor: req.user.id, amountMinor: parsed.data.amountMinor }], { session });
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'That receipt reference has already been recorded' });
    if (error?.message === 'INVOICE_BALANCE_CHANGED') return res.status(409).json({ error: 'Invoice balance changed. Refresh and try again.' });
    if (error?.code === 20 || /transaction numbers are only allowed/i.test(error?.message || '')) return res.status(503).json({ error: 'This MongoDB deployment does not support the transaction required to record receipts safely' });
    throw error;
  } finally {
    await session.endSession();
  }
  res.status(201).json({ record: receipt });
});

router.post('/:id/reconcile-receipt', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid receipt id' });
  const parsed = z.object({ receiptReference: z.string().trim().min(1).max(120), bankStatementReference: z.string().trim().min(1).max(120), amountMinor: minor.refine((amount) => amount > 0), valueDate: dateField }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide the receipt reference, statement reference, amount and value date.', details: parsed.error.issues });
  const session = await mongoose.startSession();
  let receipt;
  try {
    await session.withTransaction(async () => {
      receipt = await EnterpriseRecord.findOneAndUpdate(
        { _id: req.params.id, kind: 'receipt', status: 'recorded', amountMinor: parsed.data.amountMinor, 'details.reference': parsed.data.receiptReference, 'details.reconciliationStatus': { $ne: 'reconciled' } },
        { $set: { 'details.reconciliationStatus': 'reconciled', 'details.bankStatementReference': parsed.data.bankStatementReference, 'details.bankValueDate': toDate(parsed.data.valueDate), 'details.reconciledAt': new Date(), 'details.reconciledBy': req.user.id, updatedBy: req.user.id } },
        { new: true, runValidators: true, session },
      );
      if (!receipt) throw new Error('RECEIPT_NOT_MATCHED');
      await EnterpriseAudit.create([{ recordId: receipt._id, kind: 'receipt', action: 'receipt_reconciled', actor: req.user.id, amountMinor: receipt.amountMinor, reason: parsed.data.bankStatementReference }], { session });
    });
  } catch (error) {
    if (error?.message === 'RECEIPT_NOT_MATCHED') return res.status(409).json({ error: 'Receipt not found, already reconciled, or its reference and amount do not match the bank statement.' });
    if (error?.code === 20 || /transaction numbers are only allowed/i.test(error?.message || '')) return res.status(503).json({ error: 'Receipt reconciliation requires MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.json({ record: receipt });
});

router.post('/:id/commission/pay', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid commission id' });
  const parsed = z.object({ paymentReference: z.string().trim().min(3).max(120), paidAt: dateField }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A payout reference and date are required', details: parsed.error.issues });
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'commission', status: 'approved' },
    { $set: { status: 'paid', 'details.payoutStatus': 'paid', 'details.payoutReference': parsed.data.paymentReference, 'details.paidAt': toDate(parsed.data.paidAt), 'details.paidBy': req.user.id, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'Only an approved commission can be paid; refresh and try again.' });
  await EnterpriseAudit.create({ recordId: record._id, kind: record.kind, action: 'commission_paid', actor: req.user.id, statusFrom: 'approved', statusTo: 'paid', amountMinor: record.amountMinor, reason: parsed.data.paymentReference });
  res.json({ record });
});

router.post('/:id/commission/clawback', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid commission id' });
  const parsed = z.object({ reason: z.string().trim().min(5).max(500) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A clawback reason is required.' });
  const current = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'commission', status: { $in: ['approved', 'paid'] } }).select('amountMinor status');
  if (!current) return res.status(409).json({ error: 'Only an approved or paid commission can be clawed back.' });
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: current._id, kind: 'commission', status: current.status },
    { $set: { status: 'clawback', 'details.payoutStatus': 'clawback', 'details.clawbackMinor': current.amountMinor, 'details.clawbackReason': parsed.data.reason, 'details.clawedBackAt': new Date(), 'details.clawedBackBy': req.user.id, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'Commission status changed. Refresh and try again.' });
  await EnterpriseAudit.create({ recordId: record._id, kind: record.kind, action: 'commission_clawed_back', actor: req.user.id, statusFrom: current.status, statusTo: 'clawback', amountMinor: record.amountMinor, reason: parsed.data.reason });
  res.json({ record });
});

router.post('/:id/legal/reject', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid legal document id' });
  const parsed = z.object({ reason: z.string().trim().min(5).max(500) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A rejection reason is required.' });
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'legal_document', status: 'pending' },
    { $set: { status: 'rejected', 'details.verificationStatus': 'rejected', 'details.rejectionReason': parsed.data.reason, 'details.rejectedAt': new Date(), 'details.rejectedBy': req.user.id, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'Only a pending legal record can be rejected.' });
  await EnterpriseAudit.create({ recordId: record._id, kind: record.kind, action: 'legal_rejected', actor: req.user.id, statusFrom: 'pending', statusTo: 'rejected', reason: parsed.data.reason });
  res.json({ record });
});

router.post('/:id/legal/verify', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid legal document id' });
  const parsed = z.object({ verificationReference: z.string().trim().min(3).max(180), checklist: z.object({ titleMatches: z.literal(true), ownerMatches: z.literal(true), parcelMatches: z.literal(true) }).strict() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Confirm title, owner and parcel checks and provide a verification reference.', details: parsed.error.issues });
  const now = new Date();
  const record = await EnterpriseRecord.findOneAndUpdate(
    { _id: req.params.id, kind: 'legal_document', status: { $in: ['pending', 'rejected'] } },
    { $set: { status: 'verified', 'details.verificationStatus': 'verified', 'details.verificationReference': parsed.data.verificationReference, 'details.verificationChecklist': parsed.data.checklist, 'details.verifiedAt': now, 'details.verifiedBy': req.user.id, updatedBy: req.user.id } },
    { new: true, runValidators: true },
  );
  if (!record) return res.status(409).json({ error: 'This legal record is not awaiting verification.' });
  await EnterpriseAudit.create({ recordId: record._id, kind: record.kind, action: 'legal_verified', actor: req.user.id, statusFrom: 'pending', statusTo: 'verified', reason: parsed.data.verificationReference });
  res.json({ record });
});

router.post('/:id/refunds', requireRole('admin'), async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid invoice id' });
  const parsed = z.object({ amountMinor: minor.refine((amount) => amount > 0), method: z.enum(['bank_transfer', 'cash', 'pos', 'cheque']), reference: z.string().trim().min(3).max(120), refundedAt: dateField, reason: z.string().trim().min(5).max(500) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid refund amount, reference, date and reason.', details: parsed.error.issues });
  const session = await mongoose.startSession();
  let refund;
  try {
    await session.withTransaction(async () => {
      const invoice = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'invoice', status: { $in: ['issued', 'partially_paid', 'paid'] } }).session(session);
      if (!invoice || parsed.data.amountMinor > invoice.paidMinor) throw new Error('REFUND_EXCEEDS_PAID');
      const schedule = Array.isArray(invoice.details?.schedule) ? invoice.details.schedule.map((item) => ({ ...item })) : [];
      let remaining = parsed.data.amountMinor;
      for (let index = schedule.length - 1; index >= 0 && remaining > 0; index -= 1) {
        const reversed = Math.min(schedule[index].paidMinor || 0, remaining);
        schedule[index].paidMinor -= reversed;
        remaining -= reversed;
        schedule[index].status = schedule[index].paidMinor === schedule[index].amountMinor ? 'paid' : schedule[index].paidMinor > 0 ? 'partially_paid' : 'due';
      }
      if (remaining > 0) throw new Error('REFUND_EXCEEDS_ALLOCATIONS');
      invoice.paidMinor -= parsed.data.amountMinor;
      invoice.status = invoice.paidMinor === invoice.amountMinor ? 'paid' : invoice.paidMinor > 0 ? 'partially_paid' : 'issued';
      invoice.details = { ...invoice.details, schedule };
      invoice.updatedBy = req.user.id;
      await invoice.save({ session });
      [refund] = await EnterpriseRecord.create([{
        kind: 'refund', title: `Refund — ${invoice.title}`, status: 'recorded', amountMinor: parsed.data.amountMinor,
        details: { invoiceId: invoice._id, method: parsed.data.method, reference: parsed.data.reference, refundedAt: toDate(parsed.data.refundedAt), reason: parsed.data.reason },
        linkedLead: invoice.linkedLead, linkedOpportunity: invoice.linkedOpportunity, createdBy: req.user.id, updatedBy: req.user.id,
      }], { session });
      await postInvoiceRefundJournal({ invoice, refund, createdBy: req.user.id, session });
      await EnterpriseAudit.create([{ recordId: invoice._id, kind: 'invoice', action: 'refund_issued', actor: req.user.id, amountMinor: parsed.data.amountMinor, reason: parsed.data.reason }], { session });
    });
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ error: 'That refund reference has already been recorded.' });
    if (error?.message === 'REFUND_EXCEEDS_PAID' || error?.message === 'REFUND_EXCEEDS_ALLOCATIONS') return res.status(422).json({ error: 'Refund cannot exceed recorded payments and their installment allocations.' });
    if (error?.code === 20 || /transaction numbers are only allowed/i.test(error?.message || '')) return res.status(503).json({ error: 'Refunds require MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  res.status(201).json({ record: refund });
});

router.post('/:id/cancel-sale', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid property unit id' });
  const parsed = z.object({ reason: z.string().trim().min(5).max(500) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A cancellation reason is required.' });
  const session = await mongoose.startSession();
  let unit;
  try {
    await session.withTransaction(async () => {
      unit = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'property_unit', status: { $in: ['reserved', 'allocated', 'sold'] } }).session(session);
      if (!unit) throw new Error('SALE_NOT_ACTIVE');
      if (unit.linkedLead) {
        const invoices = await EnterpriseRecord.find({ kind: 'invoice', ...(unit.linkedOpportunity ? { linkedOpportunity: unit.linkedOpportunity } : { linkedLead: unit.linkedLead }), status: { $ne: 'void' } }).session(session);
        if (invoices.some((invoice) => invoice.paidMinor > 0 || ['issued', 'partially_paid'].includes(invoice.status))) throw new Error('REFUND_OR_VOID_INVOICES_FIRST');
        await EnterpriseRecord.updateMany({ _id: { $in: invoices.map((invoice) => invoice._id) }, status: 'draft' }, { $set: { status: 'void', updatedBy: req.user.id } }, { session });
      }
      const previousStatus = unit.status;
      unit.status = 'available';
      unit.details = { ...unit.details, availability: 'available', lastCancellationReason: parsed.data.reason, cancelledAt: new Date(), cancelledBy: req.user.id };
      delete unit.details.reservation;
      unit.linkedLead = null;
      unit.linkedOpportunity = null;
      unit.updatedBy = req.user.id;
      await unit.save({ session });
      await EnterpriseAudit.create([{ recordId: unit._id, kind: unit.kind, action: 'sale_cancelled', actor: req.user.id, statusFrom: previousStatus, statusTo: 'available', reason: parsed.data.reason }], { session });
    });
  } catch (error) {
    if (error?.message === 'SALE_NOT_ACTIVE') return res.status(409).json({ error: 'Only an active reservation or allocation can be cancelled.' });
    if (error?.message === 'REFUND_OR_VOID_INVOICES_FIRST') return res.status(409).json({ error: 'Refund recorded payments first; issued invoices must be settled or voided before cancelling this sale.' });
    if (error?.code === 20 || /transaction numbers are only allowed/i.test(error?.message || '')) return res.status(503).json({ error: 'Sale cancellation requires MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  await queuePropertySync(unit._id, 'availability_changed');
  res.json({ record: unit });
});

router.post('/:id/transfer-sale', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid property unit id' });
  const parsed = z.object({ newLeadId: idField, opportunityId: idField.optional(), reason: z.string().trim().min(5).max(500) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid new buyer and transfer reason.' });
  const [lead, opportunity] = await Promise.all([
    Lead.findById(parsed.data.newLeadId).select('_id').lean(),
    parsed.data.opportunityId ? Opportunity.exists({ _id: parsed.data.opportunityId }) : Promise.resolve(true),
  ]);
  if (!lead) return res.status(404).json({ error: 'New buyer lead not found.' });
  if (!opportunity) return res.status(404).json({ error: 'Linked opportunity not found.' });
  const session = await mongoose.startSession();
  let unit;
  try {
    await session.withTransaction(async () => {
      unit = await EnterpriseRecord.findOne({ _id: req.params.id, kind: 'property_unit', status: { $in: ['allocated', 'sold'] }, linkedLead: { $ne: parsed.data.newLeadId } }).session(session);
      if (!unit?.linkedLead) throw new Error('SALE_NOT_TRANSFERABLE');
      const invoices = await EnterpriseRecord.find({ kind: 'invoice', ...(unit.linkedOpportunity ? { linkedOpportunity: unit.linkedOpportunity } : { linkedLead: unit.linkedLead }), status: { $ne: 'void' } }).session(session);
      if (invoices.some((invoice) => invoice.paidMinor > 0 || ['issued', 'partially_paid'].includes(invoice.status))) throw new Error('OPEN_FINANCIALS');
      const previousLead = unit.linkedLead;
      unit.details = { ...unit.details, previousBuyerLeadId: previousLead, transferredAt: new Date(), transferredBy: req.user.id, transferReason: parsed.data.reason };
      unit.linkedLead = parsed.data.newLeadId;
      unit.linkedOpportunity = parsed.data.opportunityId || null;
      unit.updatedBy = req.user.id;
      await unit.save({ session });
      await EnterpriseAudit.create([{ recordId: unit._id, kind: unit.kind, action: 'sale_transferred', actor: req.user.id, reason: parsed.data.reason }], { session });
    });
  } catch (error) {
    if (error?.message === 'SALE_NOT_TRANSFERABLE') return res.status(409).json({ error: 'Only an allocated or sold property with a current buyer can be transferred.' });
    if (error?.message === 'OPEN_FINANCIALS') return res.status(409).json({ error: 'Refund recorded payments and settle or void open invoices before transferring this sale.' });
    if (error?.code === 20 || /transaction numbers are only allowed/i.test(error?.message || '')) return res.status(503).json({ error: 'Sale transfer requires MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally { await session.endSession(); }
  await queuePropertySync(unit._id, 'availability_changed');
  res.json({ record: unit });
});

router.patch('/:id/status', managers, async (req, res) => {
  if (!isId(req.params.id)) return res.status(400).json({ error: 'Invalid record id' });
  const parsed = z.object({ status: z.string().trim().min(1).max(40) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid status' });
  const record = await EnterpriseRecord.findById(req.params.id);
  if (!record) return res.status(404).json({ error: 'Record not found' });
  if (adminOnly.has(record.kind) && req.user.role !== 'admin') return res.status(403).json({ error: 'Administrator access is required' });
  if (record.kind === 'commission' && ['paid', 'clawback'].includes(parsed.data.status)) return res.status(409).json({ error: 'Use the commission payout or clawback workflow with its required reference.' });
  if (record.kind === 'legal_document' && ['verified', 'rejected'].includes(parsed.data.status)) return res.status(409).json({ error: 'Use the legal verification or rejection workflow with its required evidence.' });
  const transitions = {
    invoice: { draft: ['issued', 'void'], issued: ['void'] },
    procurement: { requested: ['approved', 'rejected'], approved: ['ordered', 'rejected'], ordered: ['received'] },
    legal_document: { pending: ['verified', 'rejected'], rejected: ['pending', 'verified'] },
    contract: { draft: ['review', 'void'], review: ['signed', 'void'] },
    commission: { pending: ['approved', 'clawback'], approved: ['paid', 'clawback'] },
    agro_investment: { active: ['matured', 'paused'], paused: ['active'], matured: ['paid'] },
    rental: { current: ['due', 'ended'], due: ['overdue', 'current', 'ended'], overdue: ['current', 'ended'] },
  };
  const nextStatuses = transitions[record.kind]?.[record.status];
  if (!nextStatuses || !nextStatuses.includes(parsed.data.status)) return res.status(409).json({ error: 'That status transition is not allowed' });
  if (record.kind === 'invoice' && parsed.data.status === 'issued') {
    let issued;
    await runInTransaction(async (session) => {
      const invoice = await EnterpriseRecord.findOne({ _id: record._id, kind: 'invoice', status: 'draft' }).session(session);
      if (!invoice) throw new DomainError(409, 'Invoice has already been issued or changed. Refresh and try again.');
      invoice.status = 'issued'; invoice.updatedBy = req.user.id;
      await invoice.save({ session });
      await postInvoiceIssueJournal({ invoice, createdBy: req.user.id, session });
      await EnterpriseAudit.create([{ recordId: invoice._id, kind: 'invoice', action: 'status_changed', actor: req.user.id, statusFrom: 'draft', statusTo: 'issued', amountMinor: invoice.amountMinor }], { session });
      issued = invoice;
    });
    return res.json({ record: issued });
  }
  const previousStatus = record.status;
  const detailStatusField = { contract: 'status', commission: 'payoutStatus', legal_document: 'verificationStatus', procurement: 'approvalStatus', agro_investment: 'payoutStatus', rental: 'rentStatus' }[record.kind];
  // Do not overwrite the details from a concurrently saved record edit.
  const updated = await EnterpriseRecord.findOneAndUpdate(
    { _id: record._id, status: previousStatus, updatedAt: record.updatedAt },
    { $set: { status: parsed.data.status, updatedBy: req.user.id, ...(detailStatusField ? { [`details.${detailStatusField}`]: parsed.data.status } : {}) } },
    { new: true, runValidators: true },
  );
  if (!updated) return res.status(409).json({ error: 'This record changed. Refresh and try again.' });
  await EnterpriseAudit.create({ recordId: updated._id, kind: updated.kind, action: 'status_changed', actor: req.user.id, statusFrom: previousStatus, statusTo: updated.status });
  res.json({ record: updated });
});

router.get('/audit/recent', managers, async (req, res) => {
  const filter = req.user.role === 'admin' ? {} : { kind: { $nin: ['employee'] } };
  const events = await EnterpriseAudit.find(filter).populate('actor', 'name').sort({ createdAt: -1 }).limit(100).lean();
  res.json({ events });
});

export default router;
