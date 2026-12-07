import { Router } from 'express';
import { z } from 'zod';
import { connectDB } from '../db.js';
import Lead, { LEAD_STATUSES, LEAD_SOURCES } from '../models/Lead.js';
import Conversation from '../models/Conversation.js';
import { requireRole } from '../middleware/session.js';
import { findDuplicate } from '../services/duplicates.js';
import { normaliseEmail, normalisePhone } from '../services/normalize.js';
import { importCsvLeads } from '../services/csvImport.js';

const router = Router();
const text = (max = 5000) =>
  z.preprocess((v) => (v === '' || v === null ? null : v), z.string().trim().max(max).nullable().optional());
const create = z.object({
  name: z.string().trim().min(1).max(200),
  email: text(320),
  phone: text(40),
  message: text(),
  source: z.enum(LEAD_SOURCES).default('manual'),
  campaign: text(300),
  status: z.enum(LEAD_STATUSES).default('new'),
  value: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).nullable()),
  notes: text(),
});
const update = z
  .object({
    status: z.enum(LEAD_STATUSES).optional(),
    notes: z.string().max(5000).nullable().optional(),
    value: z
      .preprocess((v) => (v === '' ? null : v), z.coerce.number().min(0).nullable())
      .optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined));
const id = (req, res, next) =>
  /^[a-f\d]{24}$/i.test(req.params.id) ? next() : res.status(400).json({ error: 'Invalid lead id' });

router.get('/', async (req, res) => {
  const status = req.query.status;
  const term = String(req.query.search || req.query.q || '').trim();
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 1000);
  await connectDB();
  const f = {};
  if (status) {
    if (!LEAD_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' });
    f.status = status;
  }
  if (term) {
    const rx = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    f.$or = [{ name: rx }, { email: rx }, { campaign: rx }, { phone: rx }];
  }
  const leads = await Lead.find(f).sort({ created_at: -1 }).limit(limit);
  res.json({ leads });
});

router.post('/', async (req, res) => {
  const p = create.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Invalid lead details', details: p.error.issues });
  await connectDB();
  const d = p.data;
  const normalised_email = normaliseEmail(d.email);
  const normalised_phone = normalisePhone(d.phone);
  const duplicate = await findDuplicate({ email: normalised_email, phone: normalised_phone });
  const lead = await Lead.create({
    ...d,
    normalised_email,
    normalised_phone,
    is_duplicate: Boolean(duplicate),
    duplicate_of: duplicate?._id ?? null,
  });
  res.status(201).json({ lead });
});

// CSV import for sources without a native connector (FR-SC-08).
router.post('/import', async (req, res) => {
  const { csvText, rows, mappingId, rules, source, campaign } = req.body || {};
  if (!csvText && !Array.isArray(rows)) {
    return res.status(400).json({ error: 'csvText or rows array is required' });
  }
  await connectDB();
  const summary = await importCsvLeads({
    csvText,
    rows,
    mappingId,
    rules,
    defaultSource: source || 'website',
    defaultCampaign: campaign || null,
  });
  res.json({ ok: true, summary });
});

router.get('/:id', id, async (req, res) => {
  await connectDB();
  const lead = await Lead.findById(req.params.id);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.json({ lead });
});

router.get('/:id/conversations', id, async (req, res) => {
  await connectDB();
  const conversations = await Conversation.find({ leadId: req.params.id }).sort({ lastMessageAt: -1 });
  res.json({ conversations });
});

router.patch('/:id', id, async (req, res) => {
  const p = update.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Invalid update' });
  await connectDB();
  const d = { ...p.data };
  if (d.status && d.status !== 'new') {
    const current = await Lead.findById(req.params.id).select('first_contacted_at');
    if (!current) return res.status(404).json({ error: 'Lead not found' });
    if (!current.first_contacted_at) {
      d.first_contacted_at = new Date();
      d.sla_breached = false;
    }
  }
  const lead = await Lead.findByIdAndUpdate(req.params.id, { $set: d }, { new: true, runValidators: true });
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.json({ lead });
});

router.delete('/:id', id, requireRole('admin', 'manager'), async (req, res) => {
  await connectDB();
  const lead = await Lead.findByIdAndDelete(req.params.id);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.json({ ok: true });
});

export default router;
