import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { connectDB } from '../db.js';
import Workflow from '../models/Workflow.js';
import WorkflowRun from '../models/WorkflowRun.js';
import Lead from '../models/Lead.js';
import { Opportunity } from '../models/Opportunity.js';
import { requireRole } from '../middleware/session.js';
import { runWorkflow } from '../services/automation.js';

const router = Router();
router.use(async (_req, _res, next) => { try { await connectDB(); next(); } catch (error) { next(error); } });
const id = (value) => mongoose.isValidObjectId(value);
const triggerSchema = z.object({
  type: z.enum(['lead_created','field_changed','stage_changed','inactivity']),
  field: z.string().trim().max(100).nullable().optional(),
  minutes: z.preprocess((v) => v == null || v === '' ? null : Number(v), z.number().int().min(1).max(525600).nullable()).optional(),
});
const workflowSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional().default(''),
  trigger: triggerSchema,
  conditions: z.array(z.object({
    field: z.string().trim().min(1).max(100),
    operator: z.enum(['equals','not_equals','contains','not_contains','greater_than','less_than','exists','not_exists']),
    value: z.unknown().optional(),
  })).max(20).default([]),
  actions: z.array(z.object({
    type: z.enum(['assign','message','create_task','update_field','webhook','nurture_sequence']),
    config: z.record(z.string(), z.unknown()).default({}),
  })).min(1).max(20),
  active: z.boolean().default(true),
});

router.get('/workflows', async (req, res) => {
  const workflows = await Workflow.find().sort({ updatedAt: -1 }).lean();
  res.json({ workflows, canManage: ['admin','manager'].includes(req.user.role) });
});
router.post('/workflows', requireRole('admin','manager'), async (req, res) => {
  const parsed = workflowSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid workflow', details: parsed.error.issues });
  const workflow = await Workflow.create({ ...parsed.data, createdBy: req.user.id, updatedBy: req.user.id });
  res.status(201).json({ workflow });
});
router.patch('/workflows/:id', requireRole('admin','manager'), async (req, res) => {
  if (!id(req.params.id)) return res.status(400).json({ error: 'Invalid workflow id' });
  const current = await Workflow.findById(req.params.id);
  if (!current) return res.status(404).json({ error: 'Workflow not found' });
  const parsed = workflowSchema.partial().safeParse(req.body);
  if (!parsed.success || !Object.keys(parsed.data || {}).length) return res.status(400).json({ error: 'Invalid workflow update', details: parsed.error?.issues });
  current.versionHistory.push({
    version: current.version,
    snapshot: { name: current.name, description: current.description, trigger: current.trigger, conditions: current.conditions, actions: current.actions, active: current.active },
    changedBy: req.user.id,
    changedAt: new Date(),
  });
  Object.assign(current, parsed.data);
  current.version += 1;
  current.updatedBy = req.user.id;
  await current.save();
  res.json({ workflow: current });
});
router.post('/workflows/:id/toggle', requireRole('admin','manager'), async (req, res) => {
  if (!id(req.params.id)) return res.status(400).json({ error: 'Invalid workflow id' });
  const workflow = await Workflow.findById(req.params.id);
  if (!workflow) return res.status(404).json({ error: 'Workflow not found' });
  workflow.versionHistory.push({ version: workflow.version, snapshot: { name: workflow.name, trigger: workflow.trigger, conditions: workflow.conditions, actions: workflow.actions, active: workflow.active }, changedBy: req.user.id });
  workflow.active = !workflow.active;
  workflow.version += 1;
  workflow.updatedBy = req.user.id;
  await workflow.save();
  res.json({ workflow });
});
router.get('/runs', async (req, res) => {
  const filter = {};
  if (['running','succeeded','failed','skipped'].includes(String(req.query.status))) filter.status = String(req.query.status);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  const runs = await WorkflowRun.find(filter).sort({ createdAt: -1 }).limit(limit).populate('lead', 'name email status').populate('opportunity', 'name stageName status').lean();
  res.json({ runs, total: await WorkflowRun.countDocuments(filter), canManage: ['admin','manager'].includes(req.user.role) });
});
router.post('/runs/:id/retry', requireRole('admin','manager'), async (req, res) => {
  if (!id(req.params.id)) return res.status(400).json({ error: 'Invalid run id' });
  const previous = await WorkflowRun.findById(req.params.id);
  if (!previous) return res.status(404).json({ error: 'Workflow run not found' });
  if (previous.status !== 'failed') return res.status(409).json({ error: 'Only failed runs can be retried' });
  if (previous.trigger === 'nurture_sequence_step') return res.status(409).json({ error: 'Nurture steps are retried automatically by the scheduler.' });
  const workflow = await Workflow.findById(previous.workflow);
  if (!workflow) return res.status(404).json({ error: 'Workflow no longer exists' });
  const lead = previous.lead ? await Lead.findById(previous.lead) : previous.opportunity ? await Opportunity.findById(previous.opportunity) : null;
  if (!lead) return res.status(409).json({ error: 'The original lead or opportunity is no longer available' });
  const run = await runWorkflow(workflow, lead, previous.trigger, previous.opportunity ? 'opportunity' : 'lead');
  res.status(201).json({ run });
});
export default router;
