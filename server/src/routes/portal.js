import { Router } from 'express';
import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { z } from 'zod';
import { connectDB } from '../db.js';
import Lead from '../models/Lead.js';
import PortalAccount from '../models/PortalAccount.js';
import PortalInvite from '../models/PortalInvite.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import Sale from '../models/Sale.js';
import Payment from '../models/Payment.js';
import { STAGE_LABELS, outstandingMinor } from '../services/salesFinance.js';
import { renderReceiptPdf } from '../services/simplePdf.js';
import { clearBuyerSession, issueBuyerSession, requireBuyer } from '../middleware/buyerSession.js';

const router = Router();
const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
const loginSchema = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(200) }).strict();

router.post('/accept', async (req, res) => {
  const parsed = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/i), password: z.string().min(12).max(200) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Use your invitation and a password of at least 12 characters.' });
  await connectDB();
  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  const session = await mongoose.startSession();
  let account;
  try {
    await session.withTransaction(async () => {
      const invite = await PortalInvite.findOneAndUpdate(
        { tokenHash: tokenHash(parsed.data.token), usedAt: null, expiresAt: { $gt: new Date() } },
        { $set: { usedAt: new Date() } },
        { new: true, session },
      );
      if (!invite) throw new Error('INVITE_INVALID');
      const lead = await Lead.findOne({ _id: invite.lead, email: invite.email }).select('_id email').session(session);
      if (!lead) throw new Error('INVITE_LEAD_MISMATCH');
      [account] = await PortalAccount.create([{ lead: lead._id, email: invite.email, passwordHash }], { session });
    });
  } catch (error) {
    if (error?.message === 'INVITE_INVALID') return res.status(400).json({ error: 'Invitation is invalid, expired, or already used.' });
    if (error?.message === 'INVITE_LEAD_MISMATCH') return res.status(409).json({ error: 'The CRM contact no longer matches this invitation.' });
    if (error?.code === 11000) return res.status(409).json({ error: 'A buyer account already exists for this invitation.' });
    if (error?.code === 20 || /transaction numbers are only allowed/i.test(error?.message || '')) return res.status(503).json({ error: 'Buyer registration requires MongoDB transactions, which are not enabled on this database.' });
    throw error;
  } finally {
    await session.endSession();
  }
  issueBuyerSession(res, req, account);
  res.status(201).json({ user: { email: account.email } });
});

router.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email and password.' });
  await connectDB();
  const account = await PortalAccount.findOne({ email: parsed.data.email.toLowerCase(), active: true }).select('+passwordHash');
  if (!account) return res.status(401).json({ error: 'Email or password is incorrect.' });
  if (account.lockedUntil && account.lockedUntil > new Date()) return res.status(429).json({ error: 'Sign-in is temporarily locked. Try again later.' });
  const valid = await bcrypt.compare(parsed.data.password, account.passwordHash);
  if (!valid) {
    account.failedLoginCount += 1;
    if (account.failedLoginCount >= 10) {
      account.failedLoginCount = 0;
      account.lockedUntil = new Date(Date.now() + 15 * 60 * 1000);
    }
    await account.save();
    return res.status(account.lockedUntil ? 429 : 401).json({ error: account.lockedUntil ? 'Sign-in is temporarily locked. Try again later.' : 'Email or password is incorrect.' });
  }
  account.failedLoginCount = 0;
  account.lockedUntil = null;
  await account.save();
  issueBuyerSession(res, req, account);
  res.json({ user: { email: account.email } });
});

router.post('/logout', (_req, res) => { clearBuyerSession(res); res.json({ ok: true }); });

router.get('/me', requireBuyer, async (req, res) => {
  const lead = await Lead.findById(req.buyer.leadId).select('name email company').lean();
  if (!lead) return res.status(404).json({ error: 'Linked CRM account not found' });
  res.json({ user: { email: req.buyer.email, name: lead.name, company: lead.company || null } });
});

router.get('/records', requireBuyer, async (req, res) => {
  const records = await EnterpriseRecord.find({
    linkedLead: req.buyer.leadId,
    kind: { $in: ['property_unit', 'invoice', 'receipt', 'refund', 'contract', 'legal_document'] },
  }).select('kind title status amountMinor paidMinor dueAt details createdAt updatedAt').sort({ updatedAt: -1 }).limit(200).lean();
  res.json({ records: records.map((record) => ({
    id: String(record._id), kind: record.kind, title: record.title, status: record.status,
    amountMinor: record.amountMinor, paidMinor: record.paidMinor, dueAt: record.dueAt,
    createdAt: record.createdAt,
    details: record.kind === 'invoice' ? { invoiceNumber: record.details?.invoiceNumber, issueDate: record.details?.issueDate, dueDate: record.details?.dueDate } :
      record.kind === 'property_unit' ? { estateName: record.details?.estateName, unitNumber: record.details?.unitNumber, assetType: record.details?.assetType, availability: record.details?.availability } :
        record.kind === 'legal_document' ? { documentType: record.details?.documentType, documentName: record.details?.documentName, verificationStatus: record.details?.verificationStatus, documentReference: record.details?.documentReference } :
          record.kind === 'contract' ? { contractType: record.details?.contractType, effectiveDate: record.details?.effectiveDate, expiryDate: record.details?.expiryDate } :
            record.kind === 'refund' ? { method: record.details?.method, reference: record.details?.reference, refundedAt: record.details?.refundedAt, reason: record.details?.reason } : { method: record.details?.method, reference: record.details?.reference, receivedAt: record.details?.receivedAt },
  })) });
});

// US-POR-02 / US-POR-04: what I bought, what I have paid, what I owe, and where the purchase stands.
router.get('/sales', requireBuyer, async (req, res) => {
  const sales = await Sale.find({ lead: req.buyer.leadId, status: 'active' }).sort({ createdAt: -1 }).limit(50).lean();
  const payments = await Payment.find({ sale: { $in: sales.map((s) => s._id) } }).sort({ receivedAt: -1, _id: -1 }).lean();
  res.json({ sales: sales.map((sale) => {
    const next = sale.installments.filter((i) => i.paidMinor < i.amountMinor).sort((a, b) => a.seq - b.seq)[0];
    const reached = [...sale.stageHistory].reverse().find((h) => h.stage === sale.stage);
    return {
      id: String(sale._id), saleNumber: sale.saleNumber, property: sale.unitLabel,
      priceMinor: sale.netPriceMinor, paidMinor: sale.paidMinor, balanceMinor: sale.netPriceMinor - sale.paidMinor,
      stage: sale.stage, stageLabel: STAGE_LABELS[sale.stage], stageReachedAt: reached?.at ?? null,
      nextDue: next ? { label: next.label, dueDate: next.dueDate, amountMinor: next.amountMinor - next.paidMinor } : null,
      overdueMinor: outstandingMinor(sale.installments.filter((i) => new Date(i.dueDate) < new Date(new Date().toISOString().slice(0, 10)))),
      installments: sale.installments.map(({ seq, label, dueDate, amountMinor, paidMinor, status }) => ({ seq, label, dueDate, amountMinor, paidMinor, status })),
      payments: payments.filter((p) => String(p.sale) === String(sale._id)).map((p) => ({ id: String(p._id), receiptNumber: p.receiptNumber, amountMinor: p.amountMinor, method: p.method, receivedAt: p.receivedAt })),
    };
  }) });
});

// A buyer can download only receipts for their own purchases.
router.get('/sales/:saleId/payments/:paymentId/receipt.pdf', requireBuyer, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.saleId) || !mongoose.isValidObjectId(req.params.paymentId)) return res.status(400).json({ error: 'Invalid receipt' });
  const sale = await Sale.findOne({ _id: req.params.saleId, lead: req.buyer.leadId });
  const payment = sale && await Payment.findOne({ _id: req.params.paymentId, sale: sale._id });
  if (!payment) return res.status(404).json({ error: 'Receipt not found' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${payment.receiptNumber}.pdf"`);
  res.send(renderReceiptPdf({ receipt: payment, sale }));
});

export default router;
