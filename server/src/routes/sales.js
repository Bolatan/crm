import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { connectDB } from '../db.js';
import Sale from '../models/Sale.js';
import Payment from '../models/Payment.js';
import RefundRequest from '../models/RefundRequest.js';
import CreditNote from '../models/CreditNote.js';
import Lead from '../models/Lead.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import { Opportunity } from '../models/Opportunity.js';
import { requireAuth, requireRole } from '../middleware/session.js';
import { DomainError } from '../services/domainError.js';
import { runInTransaction } from '../services/tx.js';
import { recordSalePayment } from '../services/recordSalePayment.js';
import { nextNumber } from '../services/numbering.js';
import { sendPaymentEvent } from '../services/paymentEvents.js';
import { renderReceiptPdf, renderCreditNotePdf, buildSimplePdf } from '../services/simplePdf.js';
import { formatNaira } from '../services/salesFinance.js';
import { postCustomerRefundJournal } from '../services/refundAccounting.js';
import { queuePropertySync } from '../services/propertyInventorySync.js';
import {
  SALE_STAGES, buildAgeingReport, buildSchedule, canApproveDiscount,
  evaluateDiscount, manualStageError, startOfUtcDay,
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
  await queuePropertySync(sale.unit, 'availability_changed');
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

  const { payment, sale: saleAfter } = await recordSalePayment({
    saleId: req.params.id, amountMinor: input.amountMinor, method: input.method, reference: input.reference,
    receivedAt, recordedBy: req.user.id, duplicateConfirmed: Boolean(previous),
  });
  void sendPaymentEvent('payment.received', {
    receiptNumber: payment.receiptNumber, saleNumber: saleAfter.saleNumber, amountMinor: payment.amountMinor, balanceAfterMinor: payment.balanceAfterMinor,
    buyer: { name: saleAfter.customerName, email: saleAfter.customerEmail, phone: saleAfter.customerPhone },
  });
  res.status(201).json({ payment, sale: saleAfter });
});


router.post('/:id/payments/:paymentId/refund-requests', managers, async (req,res)=>{
 if(!isId(req.params.paymentId))return res.status(400).json({error:'Invalid payment id'});
 const parsed=z.object({amountMinor:kobo.refine(v=>v>0),reason:z.string().trim().min(5).max(500)}).strict().safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:'Provide a refund amount and reason',details:parsed.error.issues});
 const sale=await loadSale(req);
 const payment=await Payment.findOne({_id:req.params.paymentId,sale:sale._id});
 if(!payment)return res.status(404).json({error:'Payment receipt not found'});
 if(['allocation_issued','deed_issued'].includes(sale.stage))return res.status(409).json({error:'A refund cannot be processed after allocation or deed issuance until the title/allocation has been formally reversed.'});
 if(parsed.data.amountMinor>payment.amountMinor-(payment.refundedMinor||0))return res.status(422).json({error:'Refund amount exceeds the unrefunded receipt balance'});
 const request=await RefundRequest.create({sale:sale._id,payment:payment._id,amountMinor:parsed.data.amountMinor,reason:parsed.data.reason,requestedBy:req.user.id});
 await audit({recordId:sale._id,action:'refund_requested',actor:req.user.id,amountMinor:request.amountMinor,reason:request.reason});
 res.status(201).json({refundRequest:request});
});
router.get('/:id/refund-requests',managers,async(req,res)=>{
 const sale=await loadSale(req);
 const refundRequests=await RefundRequest.find({sale:sale._id}).sort({createdAt:-1}).lean();
 res.json({refundRequests});
});
router.post('/refund-requests/:requestId/approve',requireRole('admin'),async(req,res)=>{
 if(!isId(req.params.requestId))return res.status(400).json({error:'Invalid refund request id'});
 const request=await RefundRequest.findOne({_id:req.params.requestId,status:'pending'});
 if(!request)return res.status(404).json({error:'Pending refund request not found'});
 if(String(request.requestedBy)===req.user.id)return res.status(403).json({error:'The requester cannot approve their own refund'});
 const updated=await RefundRequest.findOneAndUpdate({_id:request._id,status:'pending',requestedBy:{$ne:req.user.id}},{$set:{status:'approved',approvedBy:req.user.id,approvedAt:new Date()}},{new:true});
 if(!updated)return res.status(409).json({error:'Refund request has already been decided'});
 await audit({recordId:updated.sale,action:'refund_approved',actor:req.user.id,amountMinor:updated.amountMinor,reason:updated.reason});
 res.json({refundRequest:updated});
});
router.post('/refund-requests/:requestId/reject',requireRole('admin'),async(req,res)=>{
 if(!isId(req.params.requestId))return res.status(400).json({error:'Invalid refund request id'});
 const parsed=z.object({reason:z.string().trim().min(5).max(500)}).strict().safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:'A rejection reason is required'});
 const updated=await RefundRequest.findOneAndUpdate({_id:req.params.requestId,status:'pending',requestedBy:{$ne:req.user.id}},{$set:{status:'rejected',rejectedBy:req.user.id,rejectionReason:parsed.data.reason}},{new:true});
 if(!updated)return res.status(409).json({error:'Refund request not found, already decided, or cannot be self-approved'});
 await audit({recordId:updated.sale,action:'refund_rejected',actor:req.user.id,amountMinor:updated.amountMinor,reason:parsed.data.reason});
 res.json({refundRequest:updated});
});
router.post('/refund-requests/:requestId/process',requireRole('admin'),async(req,res)=>{
 if(!isId(req.params.requestId))return res.status(400).json({error:'Invalid refund request id'});
 const parsed=z.object({refundReference:z.string().trim().min(3).max(120)}).strict().safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:'Record the external bank/provider refund reference before completing this workflow'});
 let creditNote,saleAfter;
 await runInTransaction(async session=>{
  const request=await RefundRequest.findOne({_id:req.params.requestId,status:'approved'}).session(session);
  if(!request)throw new DomainError(409,'Only an approved refund can be processed');
  const payment=await Payment.findById(request.payment).session(session);
  const sale=await Sale.findById(request.sale).session(session);
  if(!payment||!sale)throw new DomainError(404,'Original payment or sale not found');
  if(request.amountMinor>payment.amountMinor-(payment.refundedMinor||0))throw new DomainError(422,'Refund exceeds the remaining unrefunded receipt amount');
  const installments=sale.installments.map(item=>item.toObject());
  let remaining=request.amountMinor;
  for(const allocation of [...payment.allocations].reverse()){
   if(remaining<=0)break;
   const item=installments.find(row=>row.seq===allocation.seq);
   if(!item)continue;
   const amount=Math.min(remaining,allocation.amountMinor,item.paidMinor||0);
   item.paidMinor-=amount;remaining-=amount;
   item.status=item.paidMinor===item.amountMinor?'paid':item.paidMinor>0?'partial':'pending';
   if(item.paidMinor===0)item.paidAt=null;
  }
  if(remaining>0)throw new DomainError(409,'The original payment allocations no longer support this refund. Review the installment ledger.');
  sale.installments=installments;sale.paidMinor-=request.amountMinor;
  if(sale.paidMinor<sale.netPriceMinor&&sale.stage==='fully_paid'){
   const hasSignedAgreement=sale.stageHistory.some(item=>item.stage==='agreement_signed');
   const previousStage=hasSignedAgreement?'agreement_signed':sale.paidMinor>0?'deposit_paid':'reserved';
   sale.stage=previousStage;sale.stageHistory.push({stage:previousStage,by:req.user.id,auto:true,note:'Stage reverted after approved customer refund'});
   await EnterpriseRecord.updateOne({_id:sale.unit,kind:'property_unit',status:'sold'},{$set:{status:'sold_pending','details.availability':'sold_pending',updatedBy:req.user.id}},{session});
  }
  await sale.save({session});
  payment.refundedMinor=(payment.refundedMinor||0)+request.amountMinor;await payment.save({session});
  const creditNoteNumber=await nextNumber('CRN',session);
  [creditNote]=await CreditNote.create([{creditNoteNumber,sale:sale._id,payment:payment._id,refundRequest:request._id,amountMinor:request.amountMinor,reason:request.reason,issuedAt:new Date(),issuedBy:req.user.id,refundReference:parsed.data.refundReference}],{session});
  await postCustomerRefundJournal({refund:creditNote,sale,createdBy:req.user.id,session});
  request.status='processed';request.processedBy=req.user.id;request.processedAt=new Date();request.refundReference=parsed.data.refundReference;request.creditNoteNumber=creditNoteNumber;await request.save({session});
  await EnterpriseAudit.create([{recordId:sale._id,kind:'sale',action:'refund_processed',actor:req.user.id,amountMinor:request.amountMinor,reason:request.reason,after:{creditNoteNumber,refundReference:parsed.data.refundReference}},{recordId:creditNote._id,kind:'credit_note',action:'credit_note_issued',actor:req.user.id,amountMinor:creditNote.amountMinor,after:{creditNoteNumber,paymentReceipt:payment.receiptNumber}}],{session});
  saleAfter=sale;
 });
 await queuePropertySync(saleAfter.unit,'availability_changed');
 res.status(201).json({creditNote,sale:saleAfter});
});
router.get('/refund-requests/:requestId/credit-note.pdf',managers,async(req,res)=>{
 if(!isId(req.params.requestId))return res.status(400).json({error:'Invalid refund request id'});
 const request=await RefundRequest.findOne({_id:req.params.requestId,status:'processed'});
 if(!request)return res.status(404).json({error:'Processed credit note not found'});
 const creditNote=await CreditNote.findOne({refundRequest:request._id});
 const sale=await Sale.findById(request.sale);
 const payment=await Payment.findById(request.payment);
 if(!creditNote||!sale||!payment)return res.status(404).json({error:'Credit note source records not found'});
 res.setHeader('Content-Type','application/pdf');
 res.setHeader('Content-Disposition',`attachment; filename="${creditNote.creditNoteNumber}.pdf"`);
 res.send(renderCreditNotePdf({creditNote,sale,payment}));
});
router.get('/:id/documents/agreement.pdf',async(req,res)=>{
 const sale=await loadSale(req);
 const payments=await Payment.find({sale:sale._id}).sort({receivedAt:1}).lean();
 const rows=[
  {text:process.env.COMPANY_NAME||'OiK Investments',size:12,bold:true},
  {text:'PROPERTY SALE AGREEMENT — DRAFT',size:18,bold:true,gap:34},
  {cols:[{x:50,text:'Sale reference',bold:true},{x:210,text:sale.saleNumber}]},
  {cols:[{x:50,text:'Buyer',bold:true},{x:210,text:sale.customerName}]},
  {cols:[{x:50,text:'Buyer email',bold:true},{x:210,text:sale.customerEmail||'Not supplied'}]},
  {cols:[{x:50,text:'Buyer phone',bold:true},{x:210,text:sale.customerPhone||'Not supplied'}]},
  {cols:[{x:50,text:'Property',bold:true},{x:210,text:sale.unitLabel}]},
  {cols:[{x:50,text:'Estate',bold:true},{x:210,text:sale.estateName||'Not specified'}]},
  {cols:[{x:50,text:'Agreed price',bold:true},{x:210,text:formatNaira(sale.netPriceMinor)}]},
  {cols:[{x:50,text:'Amount received',bold:true},{x:210,text:formatNaira(sale.paidMinor)}]},
  {cols:[{x:50,text:'Outstanding balance',bold:true},{x:210,text:formatNaira(sale.netPriceMinor-sale.paidMinor)}]},
  {text:'Payment schedule',bold:true,gap:26},
 ];
 for(const item of sale.installments.slice(0,12))rows.push({cols:[{x:55,text:`#${item.seq} ${item.label} — due ${new Date(item.dueDate).toISOString().slice(0,10)}`},{x:400,text:formatNaira(item.amountMinor)}]});
 if(sale.installments.length>12)rows.push({text:`Additional ${sale.installments.length-12} installments are listed in the signed payment schedule.`,size:8});
 rows.push({text:'Payments received',bold:true,gap:26});
 for(const item of payments.slice(0,12))rows.push({cols:[{x:55,text:`${item.receiptNumber} · ${new Date(item.receivedAt).toISOString().slice(0,10)}`},{x:400,text:formatNaira(item.amountMinor)}]});
 rows.push({text:'This document is a draft generated from ERP records. It is not an executed contract. The parties must review and complete the legal terms, title particulars, representations, default provisions, execution blocks and applicable Nigerian legal requirements before signing.',size:8,gap:24});
 rows.push({text:'Buyer signature: __________________________    Date: ______________',size:9,gap:28});
 rows.push({text:'For the Company: __________________________    Date: ______________',size:9});
 res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`attachment; filename="${sale.saleNumber}-agreement-draft.pdf"`);res.send(buildSimplePdf(rows));
});
router.post('/:id/documents/allocation-letter',managers,async(req,res)=>{
 const sale=await loadSale(req,{status:'active'});
 if(sale.paidMinor<sale.netPriceMinor)return res.status(409).json({error:'An allocation letter can only be issued after the sale is fully paid'});
 if(!sale.stageHistory.some(item=>item.stage==='agreement_signed'))return res.status(409).json({error:'A signed sales agreement must be recorded before the allocation letter can be issued'});
 if(!['allocation_issued','deed_issued'].includes(sale.stage)){
  sale.stage='allocation_issued';sale.stageHistory.push({stage:'allocation_issued',by:req.user.id,auto:false,note:'Allocation letter generated'});await sale.save();
  await audit({recordId:sale._id,action:'sale_stage_changed',actor:req.user.id,statusFrom:'fully_paid',statusTo:'allocation_issued',reason:'Allocation letter generated'});
 }
 await audit({recordId:sale._id,action:'document_generated',actor:req.user.id,after:{documentType:'allocation_letter'}});
 const rows=[
  {text:process.env.COMPANY_NAME||'OiK Investments',size:12,bold:true},
  {text:'PROPERTY ALLOCATION LETTER',size:20,bold:true,gap:38},
  {text:`Date: ${new Date().toISOString().slice(0,10)}`},
  {text:`Dear ${sale.customerName},`,gap:28},
  {text:'We confirm the allocation of the property described below following full settlement of the recorded purchase price.'},
  {cols:[{x:50,text:'Sale reference',bold:true},{x:220,text:sale.saleNumber}]},
  {cols:[{x:50,text:'Buyer',bold:true},{x:220,text:sale.customerName}]},
  {cols:[{x:50,text:'Estate / development',bold:true},{x:220,text:sale.estateName||'Not specified'}]},
  {cols:[{x:50,text:'Allocated property',bold:true},{x:220,text:sale.unitLabel}]},
  {cols:[{x:50,text:'Purchase price paid',bold:true},{x:220,text:formatNaira(sale.netPriceMinor)}]},
  {text:'This letter confirms the company allocation record only. It is not a deed of assignment, certificate of occupancy, title search, survey plan or other registrable title instrument. The final title and handover documents remain subject to legal verification and execution.',size:9,gap:28},
  {text:'Authorised signatory: __________________________',size:10,gap:38},
  {text:'Name / designation: __________________________',size:10},
 ];
 res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`attachment; filename="${sale.saleNumber}-allocation-letter.pdf"`);res.send(buildSimplePdf(rows));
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
  await queuePropertySync(sale.unit, 'availability_changed');
  res.json({ sale: await Sale.findById(sale._id) });
});

export default router;
