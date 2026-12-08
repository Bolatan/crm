import { Router } from 'express';
import { z } from 'zod';
import { connectDB } from '../db.js';
import Lead, { LEAD_STATUSES, LEAD_SOURCES } from '../models/Lead.js';
import Conversation from '../models/Conversation.js';
import LeadActivity from '../models/LeadActivity.js';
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
  company: text(200),
  country: z.string().trim().length(2).default('NG'),
  language: text(40),
  territory: text(100),
  message: text(),
  source: z.enum(LEAD_SOURCES).default('manual'),
  campaign: text(300),
  campaign_id: text(200),
  form_id: text(200),
  form_name: text(200),
  platform: text(80),
  platform_lead_id: text(200),
  utm_source: text(200),
  utm_medium: text(200),
  utm_campaign: text(200),
  utm_content: text(200),
  utm_term: text(200),
  answers: z.record(z.string(), z.unknown()).optional(),
  custom_fields: z.record(z.string(), z.unknown()).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  value: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).nullable()),
  notes: text(),
  consent_marketing: z.boolean().optional(),
  consent_email: z.boolean().optional(),
  consent_sms: z.boolean().optional(),
  consent_whatsapp: z.boolean().optional(),
  consent_phone: z.boolean().optional(),
});
const update = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  notes: z.string().max(5000).nullable().optional(),
  value: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(0).nullable()).optional(),
  disqualified_reason: z.string().trim().max(500).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  consent_marketing: z.boolean().optional(),
  consent_email: z.boolean().optional(),
  consent_sms: z.boolean().optional(),
  consent_whatsapp: z.boolean().optional(),
  consent_phone: z.boolean().optional(),
  meeting_booked: z.boolean().optional(),
}).refine((v) => Object.values(v).some((x) => x !== undefined));
const id = (req, res, next) =>
  /^[a-f\d]{24}$/i.test(req.params.id) ? next() : res.status(400).json({ error: 'Invalid lead id' });
const titleCase = (value) => String(value ?? '').trim().replace(/\s+/g, ' ').replace(/(^|[\s'-])([a-z])/g, (_, p, c) => p + c.toUpperCase());
const leadVisibility = (req) => ['admin', 'manager'].includes(req.user?.role) ? {} : { owner: req.user.id };

router.get('/', async (req, res) => {
  const term = String(req.query.search || req.query.q || '').trim();
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 1000);
  await connectDB();
  const f = {};
  const filters = ['status', 'source', 'campaign', 'owner'];
  for (const key of filters) {
    if (req.query[key]) f[key] = String(req.query[key]);
  }
  if (f.owner === 'unassigned') f.owner = null;
  if (f.status && !LEAD_STATUSES.includes(f.status)) return res.status(400).json({ error: 'Invalid status' });
  if (req.query.minScore !== undefined || req.query.maxScore !== undefined) {
    f.score = {};
    if (req.query.minScore !== undefined) f.score.$gte = Number(req.query.minScore);
    if (req.query.maxScore !== undefined) f.score.$lte = Number(req.query.maxScore);
  }
  if (req.query.from || req.query.to) {
    f.created_at = {};
    if (req.query.from) f.created_at.$gte = new Date(String(req.query.from));
    if (req.query.to) f.created_at.$lte = new Date(String(req.query.to));
    if (Object.values(f.created_at).some((d) => Number.isNaN(d.getTime()))) return res.status(400).json({ error: 'Invalid date filter' });
  }
  if (term) {
    const rx = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    f.$or = [{ name: rx }, { email: rx }, { campaign: rx }, { phone: rx }, { company: rx }];
  }
  const scopedFilter = { ...f, ...leadVisibility(req) };
  const leads = await Lead.find(scopedFilter).sort({ created_at: -1 }).limit(limit).populate('owner', 'name email');
  res.json({ leads, total: await Lead.countDocuments(scopedFilter) });
});

router.post('/', async (req, res) => {
  const p = create.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Invalid lead details', details: p.error.issues });
  await connectDB();
  const d = p.data;
  const email = d.email ? String(d.email).trim().toLowerCase() : null;
  const normalised_email = normaliseEmail(email);
  const normalised_phone = normalisePhone(d.phone);
  const validation_flags = [];
  if (email && !normalised_email) validation_flags.push('invalid_email');
  if (d.phone && !normalised_phone) validation_flags.push('invalid_phone');
  const duplicate = await findDuplicate({ email: normalised_email, phone: normalised_phone, name: titleCase(d.name), company: d.company ? titleCase(d.company) : null, includeNameCompany: true });
  const now = new Date();
  const lead = await Lead.create({
    ...d,
    name: titleCase(d.name),
    company: d.company ? titleCase(d.company) : null,
    country: String(d.country || 'NG').toUpperCase(),
    email,
    phone: normalised_phone || d.phone || null,
    status: 'new',
    normalised_email,
    normalised_phone,
    validation_flags,
    sla_due_at: new Date(now.getTime() + Math.max(1, Number(process.env.LEAD_FIRST_RESPONSE_SLA_MINUTES) || 15) * 60_000),
    is_duplicate: Boolean(duplicate),
    duplicate_of: duplicate?._id ?? null,
    duplicate_resolution: duplicate ? 'pending' : null,
  });
  await LeadActivity.create({ lead: lead._id, actor: req.user.id, type: 'created', details: { source: lead.source, duplicateOf: duplicate?._id ?? null, validationFlags: validation_flags } });
  res.status(201).json({ lead });
});

// CSV import for sources without a native connector.
router.post('/import', async (req, res) => {
  const { csvText, rows, mappingId, rules, source, campaign } = req.body || {};
  if (!csvText && !Array.isArray(rows)) return res.status(400).json({ error: 'csvText or rows array is required' });
  await connectDB();
  const summary = await importCsvLeads({ csvText, rows, mappingId, rules, defaultSource: source || 'website', defaultCampaign: campaign || null });
  res.json({ ok: true, summary });
});

router.get('/:id', id, async (req, res) => {
  await connectDB();
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) }).populate('owner', 'name email');
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.json({ lead });
});

router.get('/:id/conversations', id, async (req, res) => {
  await connectDB();
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) }).select('_id').lean();
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const conversations = await Conversation.find({ leadId: lead._id }).sort({ lastMessageAt: -1 });
  res.json({ conversations });
});

router.patch('/:id', id, async (req, res) => {
  const p = update.safeParse(req.body);
  if (!p.success) return res.status(400).json({ error: 'Invalid update', details: p.error.issues });
  await connectDB();
  const current = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) });
  if (!current) return res.status(404).json({ error: 'Lead not found' });
  const d = { ...p.data };
  if (d.status === 'disqualified' && !d.disqualified_reason?.trim() && !current.disqualified_reason) {
    return res.status(400).json({ error: 'A disqualification reason is required' });
  }
  if (d.status && ['contacted', 'qualified', 'nurturing', 'converted', 'won', 'lost'].includes(d.status) && !current.first_contacted_at) {
    d.first_contacted_at = new Date();
    d.first_response_at = new Date();
    d.sla_breached = false;
  }
  if (d.meeting_booked !== undefined) {
    current.custom_fields = { ...(current.custom_fields || {}), meeting_booked: d.meeting_booked };
    current.$locals.automationChangedFields = ['meeting_booked'];
    delete d.meeting_booked;
  }
  current.set(d);
  await current.save();
  const lead = await Lead.findById(current._id).populate('owner', 'name email');
  if (d.status && d.status !== current.status) {
    await LeadActivity.create({ lead: lead._id, actor: req.user.id, type: 'status_changed', details: { from: current.status, to: d.status, reason: d.disqualified_reason ?? null } });
  }
  res.json({ lead });
});

router.delete('/:id', id, requireRole('admin', 'manager'), async (req, res) => {
  await connectDB();
  const lead = await Lead.findOneAndDelete({ _id: req.params.id, ...leadVisibility(req) });
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.json({ ok: true });
});

export default router;
