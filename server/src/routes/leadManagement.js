import { Router } from 'express';
import { connectDB } from '../db.js';
import mongoose from 'mongoose';
import { z } from 'zod';
import Lead, { LEAD_STATUSES } from '../models/Lead.js';
import User from '../models/User.js';
import Alert from '../models/Alert.js';
import LeadActivity from '../models/LeadActivity.js';
import CRMRecord from '../models/CRMRecord.js';
import Conversation from '../models/Conversation.js';
import WorkflowTask from '../models/WorkflowTask.js';
import { requireRole } from '../middleware/session.js';
import { findDuplicate } from '../services/duplicates.js';

const router = Router();
router.use(async (_req, _res, next) => { try { await connectDB(); next(); } catch (error) { next(error); } });
const objectId = (v) => mongoose.isValidObjectId(v);
const idParam = (req, res, next) => objectId(req.params.id) ? next() : res.status(400).json({ error: 'Invalid lead id' });
const writeActivity = (lead, actor, type, details = {}) =>
  LeadActivity.create({ lead: lead._id, actor: actor?.id ?? null, type, details });
const leadVisibility = (req) => ['admin', 'manager'].includes(req.user?.role) ? {} : { owner: req.user.id };

const scoreLead = (lead) => {
  const breakdown = {
    email: lead.email ? 15 : 0,
    phone: lead.normalised_phone ? 15 : 0,
    company: lead.company ? 10 : 0,
    campaign: lead.campaign ? 10 : 0,
    formAnswers: lead.answers && Object.keys(lead.answers).length ? 15 : 0,
    engagement: Math.min(lead.conversation_ids?.length ?? 0, 3) * 10,
    marketingConsent: lead.consent_marketing ? 5 : 0,
  };
  return { score: Math.min(100, Object.values(breakdown).reduce((a, b) => a + b, 0)), breakdown };
};

function withinWorkingHours(user, now = new Date()) {
  const hours = user.workingHours;
  if (!hours) return true;
  const timezone = hours.timezone || 'UTC';
  const local = new Date(now.toLocaleString('en-US', { timeZone: timezone }));
  const day = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][local.getDay()];
  if (Array.isArray(hours.days) && !hours.days.includes(day)) return false;
  const [startHour, startMinute] = String(hours.start || '00:00').split(':').map(Number);
  const [endHour, endMinute] = String(hours.end || '23:59').split(':').map(Number);
  const current = local.getHours() * 60 + local.getMinutes();
  return current >= startHour * 60 + startMinute && current <= endHour * 60 + endMinute;
}

async function chooseOwner(lead, strategy = 'round_robin', exclude = []) {
  const filter = { active: true, role: { $in: ['rep', 'manager'] }, _id: { $nin: exclude.filter(objectId) } };
  if (strategy === 'territory' && lead.territory) filter.territories = lead.territory;
  if (strategy === 'language' && lead.language) filter.languages = lead.language;
  if (strategy === 'campaign' && (lead.campaign_id || lead.campaign)) filter.campaigns = lead.campaign_id || lead.campaign;
  if (strategy === 'form' && lead.form_id) filter.forms = lead.form_id;
  const users = await User.find(filter).select('_id name email role maxOpenLeads territories languages campaigns forms available workingHours').lean();
  if (!users.length) return null;
  const eligible = users.filter((u) => u.available !== false && withinWorkingHours(u));
  if (!eligible.length) return null;
  if (strategy === 'workload') {
    const ids = eligible.map((u) => u._id);
    const counts = await Lead.aggregate([
      { $match: { owner: { $in: ids }, status: { $nin: ['converted', 'disqualified', 'won', 'lost'] } } },
      { $group: { _id: '$owner', count: { $sum: 1 } } },
    ]);
    const countMap = new Map(counts.map((x) => [String(x._id), x.count]));
    const underCapacity = eligible.filter((u) => (countMap.get(String(u._id)) ?? 0) < (u.maxOpenLeads ?? 100));
    underCapacity.sort((a, b) => (countMap.get(String(a._id)) ?? 0) - (countMap.get(String(b._id)) ?? 0));
    return underCapacity[0] ?? null;
  }
  if (strategy === 'territory' || strategy === 'language') return eligible[0];
  const last = await Lead.findOne({ owner: { $in: eligible.map((u) => u._id) } }).sort({ assigned_at: -1 }).select('owner').lean();
  const index = eligible.findIndex((u) => String(u._id) === String(last?.owner));
  return eligible[(index + 1) % eligible.length];
}

router.get('/assignees', async (_req, res) => {
  const users = await User.find({ active: true }).select('name email role territories languages campaigns forms available maxOpenLeads workingHours').sort({ name: 1 }).lean();
  res.json({ users });
});

router.patch('/assignees/:userId/routing', requireRole('admin', 'manager'), async (req, res) => {
  if (!objectId(req.params.userId)) return res.status(400).json({ error: 'Invalid user id' });
  const parsed = z.object({
    available: z.boolean(),
    maxOpenLeads: z.number().int().min(1).max(10000),
    territories: z.array(z.string().trim().min(1).max(100)).max(100),
    languages: z.array(z.string().trim().min(2).max(40)).max(50),
    campaigns: z.array(z.string().trim().min(1).max(200)).max(200),
    forms: z.array(z.string().trim().min(1).max(200)).max(200),
    workingHours: z.object({
      timezone: z.string().trim().min(1).max(80),
      days: z.array(z.enum(['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'])).max(7),
      start: z.string().refine((v) => { const [h, m] = v.split(':').map(Number); return v.length === 5 && v[2] === ':' && Number.isInteger(h) && h >= 0 && h <= 23 && Number.isInteger(m) && m >= 0 && m <= 59; }),
      end: z.string().refine((v) => { const [h, m] = v.split(':').map(Number); return v.length === 5 && v[2] === ':' && Number.isInteger(h) && h >= 0 && h <= 23 && Number.isInteger(m) && m >= 0 && m <= 59; }),
    }).nullable(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid routing configuration', details: parsed.error.issues });
  const user = await User.findOneAndUpdate(
    { _id: req.params.userId, active: true, role: { $in: ['rep', 'manager'] } },
    { $set: parsed.data },
    { new: true, runValidators: true, select: 'name email role territories languages campaigns forms available maxOpenLeads workingHours' },
  );
  if (!user) return res.status(404).json({ error: 'Active team member not found' });
  res.json({ user });
});

router.get('/notifications', async (req, res) => {
  const alerts = await Alert.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(100);
  res.json({ alerts });
});

router.patch('/notifications/:alertId/acknowledge', async (req, res) => {
  if (!objectId(req.params.alertId)) return res.status(400).json({ error: 'Invalid notification id' });
  const alert = await Alert.findOneAndUpdate({ _id: req.params.alertId, userId: req.user.id }, { $set: { acknowledged: true, acknowledgedAt: new Date(), acknowledgedBy: req.user.id } }, { new: true });
  if (!alert) return res.status(404).json({ error: 'Notification not found' });
  res.json({ alert });
});

router.get('/views', async (req, res) => {
  const user = await User.findById(req.user.id).select('savedLeadViews').lean();
  res.json({ views: user?.savedLeadViews ?? [] });
});

router.post('/views', async (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(1).max(80), filters: z.record(z.string(), z.any()) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid saved view' });
  await User.updateOne({ _id: req.user.id }, { $push: { savedLeadViews: { ...parsed.data, createdAt: new Date() } } });
  res.status(201).json({ ok: true });
});

router.get('/export', requireRole('admin', 'manager'), async (req, res) => {
  const filter = {};
  for (const key of ['status', 'source', 'campaign', 'owner']) if (req.query[key]) filter[key] = String(req.query[key]);
  if (filter.owner === 'unassigned') filter.owner = null;
  const term = String(req.query.search || '').trim();
  if (term) {
    const rx = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { company: rx }, { campaign: rx }];
  }
  if (req.query.minScore !== undefined || req.query.maxScore !== undefined) {
    filter.score = {};
    if (req.query.minScore !== undefined) filter.score.$gte = Number(req.query.minScore);
    if (req.query.maxScore !== undefined) filter.score.$lte = Number(req.query.maxScore);
  }
  if (req.query.from || req.query.to) {
    filter.created_at = {};
    if (req.query.from) filter.created_at.$gte = new Date(String(req.query.from));
    if (req.query.to) filter.created_at.$lte = new Date(String(req.query.to));
  }
  const leads = await Lead.find(filter).sort({ created_at: -1 }).limit(10000).lean();
  const columns = ['name', 'email', 'phone', 'company', 'status', 'source', 'campaign', 'owner', 'score', 'created_at'];
  const escape = (value) => '"' + String(value ?? '').replace(/"/g, '""') + '"';
  const lines = [columns.join(','), ...leads.map((lead) => columns.map((key) => escape(key === 'owner' ? lead.owner : lead[key])).join(','))];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="crm-leads.csv"');
  res.send(lines.join('\r\n'));
});

router.post('/bulk', requireRole('admin', 'manager'), async (req, res) => {
  const parsed = z.object({
    ids: z.array(z.string().refine(objectId)).min(1).max(500),
    action: z.enum(['assign', 'tag', 'status', 'delete']),
    ownerId: z.string().optional(),
    tag: z.string().trim().min(1).max(40).optional(),
    status: z.enum(LEAD_STATUSES).optional(),
    reason: z.string().trim().max(500).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid bulk action', details: parsed.error.issues });
  const { ids, action } = parsed.data;
  if (action === 'assign' && !objectId(parsed.data.ownerId)) return res.status(400).json({ error: 'A valid ownerId is required' });
  if (action === 'tag' && !parsed.data.tag) return res.status(400).json({ error: 'A tag is required' });
  if (action === 'status' && !parsed.data.status) return res.status(400).json({ error: 'A status is required' });
  if (action === 'status' && parsed.data.status === 'disqualified' && !parsed.data.reason) return res.status(400).json({ error: 'A disqualification reason is required' });
  if (action === 'assign') {
    const owner = await User.findOne({ _id: parsed.data.ownerId, active: true });
    if (!owner) return res.status(404).json({ error: 'Active owner not found' });
    await Lead.updateMany({ _id: { $in: ids } }, { $set: { owner: owner._id, assigned_at: new Date(), assignment_method: 'bulk', assignment_queue: null } });
    await LeadActivity.insertMany(ids.map((lead) => ({ lead, actor: req.user.id, type: 'assigned', details: { ownerId: owner.id, method: 'bulk' } })));
    await Alert.insertMany(ids.map((leadId) => ({ type: 'lead_assigned', severity: 'info', userId: owner._id, leadId, title: 'New leads assigned', message: 'One or more leads have been assigned to you.', actionUrl: '/lead-management' })));
  } else if (action === 'tag') {
    await Lead.updateMany({ _id: { $in: ids } }, { $addToSet: { tags: parsed.data.tag.toLowerCase() } });
    await LeadActivity.insertMany(ids.map((lead) => ({ lead, actor: req.user.id, type: 'tagged', details: { tag: parsed.data.tag } })));
  } else if (action === 'status') {
    await Lead.updateMany({ _id: { $in: ids } }, { $set: { status: parsed.data.status, ...(parsed.data.status === 'disqualified' ? { disqualified_reason: parsed.data.reason } : {}) } });
    await LeadActivity.insertMany(ids.map((lead) => ({ lead, actor: req.user.id, type: 'status_changed', details: { status: parsed.data.status, reason: parsed.data.reason } })));
  } else {
    await Lead.deleteMany({ _id: { $in: ids } });
  }
  res.json({ ok: true, affected: ids.length });
});

router.post('/:id/assign', idParam, requireRole('admin', 'manager'), async (req, res) => {
  const parsed = z.object({ ownerId: z.string().optional(), strategy: z.enum(['round_robin', 'workload', 'territory', 'campaign', 'form', 'language']).default('round_robin') }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid assignment request' });
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) });
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const owner = parsed.data.ownerId
    ? await User.findOne({ _id: parsed.data.ownerId, active: true, role: { $in: ['rep', 'manager'] } })
    : await chooseOwner(lead, parsed.data.strategy);
  if (!owner) return res.status(409).json({ error: 'No eligible owner is available; lead remains unassigned in the fallback queue' });
  lead.owner = owner._id;
  lead.assigned_at = new Date();
  lead.assignment_method = parsed.data.ownerId ? 'manual' : parsed.data.strategy;
  lead.assignment_queue = null;
  await lead.save();
  await writeActivity(lead, req.user, 'assigned', { ownerId: owner.id, method: lead.assignment_method });
  const alert = await Alert.create({
    type: 'lead_assigned', severity: 'info', userId: owner._id,
    title: 'New lead assigned', message: `${lead.name} has been assigned to you.`,
    actionUrl: `/?lead=${lead.id}`,
  });
  if (process.env.LEAD_NOTIFICATION_WEBHOOK_URL) {
    fetch(process.env.LEAD_NOTIFICATION_WEBHOOK_URL, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'lead.assigned', leadId: lead.id, ownerId: owner.id, ownerEmail: owner.email }),
      signal: AbortSignal.timeout(4000),
    }).catch((err) => console.error('Lead notification webhook failed:', err?.message ?? err));
  }
  res.json({ lead, notification: { inApp: true, webhookConfigured: Boolean(process.env.LEAD_NOTIFICATION_WEBHOOK_URL), alertId: alert.id } });
});

router.get('/:id/activities', idParam, async (req, res) => {
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) }).select('_id').lean();
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const activities = await LeadActivity.find({ lead: lead._id }).sort({ created_at: -1 }).limit(500).populate('actor', 'name email');
  res.json({ activities });
});

router.post('/:id/activities', idParam, async (req, res) => {
  const parsed = z.object({
    type: z.enum(['call', 'email', 'meeting', 'note']),
    subject: z.string().trim().min(1).max(200),
    body: z.string().trim().max(5000).optional().default(''),
    occurredAt: z.string().datetime().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid activity details', details: parsed.error.issues });
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) });
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const occurredAt = parsed.data.occurredAt ? new Date(parsed.data.occurredAt) : new Date();
  const activity = await LeadActivity.create({
    lead: lead._id,
    actor: req.user.id,
    type: parsed.data.type,
    details: { subject: parsed.data.subject, body: parsed.data.body, occurredAt },
    created_at: occurredAt,
  });
  if (['call', 'email'].includes(parsed.data.type) && !lead.first_response_at) {
    lead.first_response_at = occurredAt;
    lead.first_contacted_at = occurredAt;
    lead.sla_breached = false;
    await lead.save();
  }
  await activity.populate('actor', 'name email');
  res.status(201).json({ activity });
});

router.get('/:id/tasks', idParam, async (req, res) => {
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) }).select('_id').lean();
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const filter = { lead: lead._id };
  if (!['admin', 'manager'].includes(req.user?.role)) filter.assignedTo = req.user.id;
  const tasks = await WorkflowTask.find(filter).sort({ dueAt: 1, createdAt: -1 }).populate('assignedTo', 'name email').lean();
  res.json({ tasks });
});

router.post('/:id/tasks', idParam, async (req, res) => {
  const parsed = z.object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000).optional().default(''),
    dueAt: z.string().datetime().nullable().optional(),
    assignedTo: z.string().refine(objectId).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid task details', details: parsed.error.issues });
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) });
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const canAssign = ['admin', 'manager'].includes(req.user?.role);
  if (parsed.data.assignedTo && !canAssign && parsed.data.assignedTo !== String(req.user.id)) {
    return res.status(403).json({ error: 'Only managers can assign tasks to another team member' });
  }
  const assigneeId = parsed.data.assignedTo || req.user.id;
  if (canAssign || parsed.data.assignedTo) {
    const assignee = await User.findOne({ _id: assigneeId, active: true, role: { $in: ['rep', 'manager', 'admin'] } }).select('_id');
    if (!assignee) return res.status(400).json({ error: 'Assignee must be an active team member' });
  }
  const task = await WorkflowTask.create({
    title: parsed.data.title,
    description: parsed.data.description,
    lead: lead._id,
    assignedTo: assigneeId,
    dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : null,
    source: 'manual',
  });
  await writeActivity(lead, req.user, 'task_created', { taskId: String(task._id), title: task.title, dueAt: task.dueAt });
  await task.populate('assignedTo', 'name email');
  res.status(201).json({ task });
});

router.patch('/:id/tasks/:taskId', idParam, async (req, res) => {
  if (!objectId(req.params.taskId)) return res.status(400).json({ error: 'Invalid task id' });
  const parsed = z.object({ status: z.enum(['open', 'in_progress', 'completed', 'cancelled']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid task status', details: parsed.error.issues });
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) }).select('_id').lean();
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const taskFilter = { _id: req.params.taskId, lead: lead._id };
  if (!['admin', 'manager'].includes(req.user?.role)) taskFilter.assignedTo = req.user.id;
  const task = await WorkflowTask.findOneAndUpdate(taskFilter, { $set: { status: parsed.data.status } }, { new: true, runValidators: true }).populate('assignedTo', 'name email');
  if (!task) return res.status(404).json({ error: 'Task not found' });
  await writeActivity(lead, req.user, 'task_status_changed', { taskId: String(task._id), title: task.title, status: task.status });
  res.json({ task });
});

router.post('/:id/duplicate-action', idParam, requireRole('admin', 'manager'), async (req, res) => {
  const parsed = z.object({
    action: z.enum(['flag', 'link', 'merge', 'dismiss']),
    targetLeadId: z.string().refine(objectId).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid duplicate action' });
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) });
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const target = parsed.data.targetLeadId ? await Lead.findById(parsed.data.targetLeadId) : await findDuplicate({ email: lead.normalised_email, phone: lead.normalised_phone, name: lead.name, company: lead.company, includeNameCompany: true, excludeId: lead._id });
  if (parsed.data.action !== 'flag' && parsed.data.action !== 'dismiss' && !target) return res.status(404).json({ error: 'Target duplicate not found' });
  if (target && String(target._id) === String(lead._id)) return res.status(400).json({ error: 'A lead cannot be linked to itself' });
  if (parsed.data.action === 'merge') {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        target.email = target.email || lead.email;
        target.phone = target.phone || lead.phone;
        target.company = target.company || lead.company;
        target.normalised_email = target.normalised_email || lead.normalised_email;
        target.normalised_phone = target.normalised_phone || lead.normalised_phone;
        target.message = target.message || lead.message;
        target.notes = [target.notes, lead.notes].filter(Boolean).join('\n\n--- Merged lead notes ---\n\n') || null;
        target.tags = [...new Set([...(target.tags ?? []), ...(lead.tags ?? [])])];
        target.conversation_ids = [...new Set([...(target.conversation_ids ?? []).map(String), ...(lead.conversation_ids ?? []).map(String)])];
        target.primary_conversation_id = target.primary_conversation_id || lead.primary_conversation_id;
        target.is_duplicate = false;
        target.duplicate_resolution = null;
        await target.save({ session });
        await LeadActivity.updateMany({ lead: lead._id }, { $set: { lead: target._id } }, { session });
        await Conversation.updateMany({ leadId: lead._id }, { $set: { leadId: target._id } }, { session });
        await LeadActivity.create([{ lead: target._id, actor: req.user.id, type: 'duplicate_merged', details: { mergedLeadId: lead.id, mergedName: lead.name, source: lead.source, campaign: lead.campaign, sourceMeta: lead.source_meta, createdAt: lead.created_at } }], { session });
        await Lead.deleteOne({ _id: lead._id }, { session });
      });
    } finally { await session.endSession(); }
    return res.json({ ok: true, action: 'merge', survivingLeadId: target.id });
  }
  lead.is_duplicate = parsed.data.action === 'flag' || parsed.data.action === 'link';
  lead.duplicate_of = parsed.data.action === 'link' ? target?._id ?? null : null;
  lead.duplicate_resolution = parsed.data.action === 'dismiss' ? 'dismissed' : parsed.data.action === 'flag' ? 'pending' : 'linked';
  await lead.save();
  await writeActivity(lead, req.user, `duplicate_${parsed.data.action}`, { targetLeadId: target?.id ?? null });
  res.json({ lead });
});

router.post('/:id/convert', idParam, async (req, res) => {
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) });
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  if (lead.status === 'disqualified') return res.status(409).json({ error: 'Disqualified leads cannot be converted' });
  const existing = await CRMRecord.findOne({ kind: 'contact', sourceLead: lead._id });
  if (existing) return res.status(409).json({ error: 'Lead has already been converted', records: await CRMRecord.find({ sourceLead: lead._id }) });
  const snapshot = {
    source: lead.source, campaign: lead.campaign, source_meta: lead.source_meta,
    utm_source: lead.utm_source, utm_medium: lead.utm_medium, utm_campaign: lead.utm_campaign,
    platform: lead.platform, platform_lead_id: lead.platform_lead_id,
  };
  const docs = [
    { kind: 'contact', sourceLead: lead._id, name: lead.name, email: lead.email, phone: lead.phone, company: lead.company, owner: lead.owner, sourceSnapshot: snapshot },
    { kind: 'account', sourceLead: lead._id, name: lead.company || lead.name, company: lead.company, owner: lead.owner, sourceSnapshot: snapshot },
    { kind: 'opportunity', sourceLead: lead._id, name: lead.company ? `${lead.company} opportunity` : `${lead.name} opportunity`, company: lead.company, value: lead.value, owner: lead.owner, source: lead.source, campaign: lead.campaign, sourceSnapshot: snapshot },
  ];
  const records = await CRMRecord.create(docs);
  lead.status = 'converted';
  lead.converted_at = new Date();
  lead.first_response_at = lead.first_response_at || new Date();
  lead.first_contacted_at = lead.first_contacted_at || new Date();
  lead.conversion = { recordIds: records.map((r) => r.id), convertedBy: req.user.id };
  await lead.save();
  await writeActivity(lead, req.user, 'converted', { recordIds: records.map((r) => r.id), source: snapshot });
  res.status(201).json({ lead, records });
});

router.get('/sla/breaches', requireRole('admin', 'manager'), async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const leads = await Lead.find({ status: { $nin: ['contacted', 'qualified', 'nurturing', 'converted', 'won', 'lost', 'disqualified'] }, first_response_at: null, sla_due_at: { $lte: new Date() } }).sort({ sla_due_at: 1 }).limit(limit);
  res.json({ leads });
});

router.post('/:id/score', idParam, requireRole('admin', 'manager'), async (req, res) => {
  const lead = await Lead.findOne({ _id: req.params.id, ...leadVisibility(req) });
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  const result = scoreLead(lead);
  lead.score = result.score;
  lead.score_breakdown = result.breakdown;
  await lead.save();
  await writeActivity(lead, req.user, 'scored', result);
  res.json({ lead, scoring: result });
});

export default router;
