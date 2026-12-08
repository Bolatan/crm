import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { connectDB } from '../db.js';
import { Opportunity, Pipeline, Product } from '../models/Opportunity.js';
import User from '../models/User.js';
import { requireRole } from '../middleware/session.js';

const router = Router();
router.use(async (_req, _res, next) => { try { await connectDB(); next(); } catch (e) { next(e); } });
const validId = (v) => mongoose.isValidObjectId(v);
const idCheck = (req, res, next) => validId(req.params.id) ? next() : res.status(400).json({ error: 'Invalid id' });
const canManage = requireRole('admin', 'manager');
const opportunityVisibility = (req) => ['admin', 'manager'].includes(req.user?.role) ? {} : { owner: req.user.id };
const opportunityInput = z.object({
  name: z.string().trim().min(1).max(200), account: z.string().max(200).optional(), contact: z.string().max(200).optional(),
  pipelineId: z.string().refine(validId), stageId: z.string().refine(validId), value: z.coerce.number().min(0),
  currency: z.enum(['NGN','USD','GBP','EUR']).default('NGN'), expectedCloseDate: z.string().optional(),
  ownerId: z.string().optional(), nextStep: z.string().max(1000).optional(),
});
router.get('/pipelines', async (_req, res) => res.json({ pipelines: await Pipeline.find({ active: true }).sort({ createdAt: 1 }).lean() }));
router.post('/pipelines', canManage, async (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(1).max(100), stages: z.array(z.object({ name: z.string().trim().min(1), probability: z.number().min(0).max(100), requiredFields: z.array(z.string()).default([]) })).min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid pipeline', details: parsed.error.issues });
  const pipeline = await Pipeline.create(parsed.data); res.status(201).json({ pipeline });
});
router.patch('/pipelines/:id', canManage, async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid pipeline id' });
  const parsed = z.object({ name: z.string().trim().min(1).optional(), stages: z.array(z.object({ _id: z.string().optional(), name: z.string().trim().min(1), probability: z.number().min(0).max(100), requiredFields: z.array(z.string()).default([]) })).min(1).optional(), active: z.boolean().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid pipeline configuration' });
  const pipeline = await Pipeline.findByIdAndUpdate(req.params.id, { $set: parsed.data }, { new: true, runValidators: true });
  if (!pipeline) return res.status(404).json({ error: 'Pipeline not found' }); res.json({ pipeline });
});
router.get('/opportunities', async (req, res) => {
  const filter = {};
  if (req.query.pipeline && validId(req.query.pipeline)) filter.pipeline = req.query.pipeline;
  if (req.query.owner && validId(req.query.owner)) filter.owner = req.query.owner;
  if (req.query.stage && validId(req.query.stage)) filter.stage = req.query.stage;
  if (req.query.currency) filter.currency = String(req.query.currency);
  const scopedFilter = { ...filter, ...opportunityVisibility(req) };
  const opportunities = await Opportunity.find(scopedFilter).populate('owner', 'name email').sort({ updatedAt: -1 }).limit(1000).lean();
  res.json({ opportunities });
});
router.post('/opportunities', async (req, res) => {
  const parsed = opportunityInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid opportunity', details: parsed.error.issues });
  const data = parsed.data;
  const pipeline = await Pipeline.findById(data.pipelineId);
  const stage = pipeline?.stages.id(data.stageId);
  if (!pipeline || !stage) return res.status(400).json({ error: 'Select a valid pipeline stage' });
  if (stage.requiredFields.some((field) => !data[field] && !data[({expectedCloseDate:'expectedCloseDate',ownerId:'ownerId'}[field] || field)])) return res.status(400).json({ error: 'Required stage fields are missing', requiredFields: stage.requiredFields });
  if (data.ownerId && (!validId(data.ownerId) || !(await User.exists({ _id: data.ownerId, active: true })))) return res.status(400).json({ error: 'Invalid opportunity owner' });
  const ownerId = ['admin', 'manager'].includes(req.user.role) ? (data.ownerId || req.user.id) : req.user.id;
  if (ownerId && (!validId(ownerId) || !(await User.exists({ _id: ownerId, active: true })))) return res.status(400).json({ error: 'Invalid opportunity owner' });
  const opportunity = await Opportunity.create({ name:data.name, account:data.account, contact:data.contact, pipeline:pipeline._id, stage:stage._id, stageName:stage.name, probability:stage.probability, value:data.value, currency:data.currency, expectedCloseDate:data.expectedCloseDate || null, owner:ownerId, nextStep:data.nextStep, createdBy:req.user.id, stageHistory:[{ stageId:stage._id, stageName:stage.name, probability:stage.probability, changedBy:req.user.id }] });
  res.status(201).json({ opportunity });
});
router.patch('/opportunities/:id', idCheck, async (req, res) => {
  const opportunity = await Opportunity.findById(req.params.id);
  if (!opportunity) return res.status(404).json({ error: 'Opportunity not found' });
  const parsed = z.object({ name:z.string().trim().min(1).max(200).optional(), account:z.string().max(200).optional(), contact:z.string().max(200).optional(), value:z.coerce.number().min(0).optional(), currency:z.enum(['NGN','USD','GBP','EUR']).optional(), expectedCloseDate:z.string().nullable().optional(), ownerId:z.string().nullable().optional(), nextStep:z.string().max(1000).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Invalid opportunity update' });
  const d = parsed.data;
  if (d.ownerId !== undefined && !['admin', 'manager'].includes(req.user.role)) return res.status(403).json({ error:'Only managers can reassign opportunities' });
  if (d.ownerId && (!validId(d.ownerId) || !(await User.exists({ _id:d.ownerId, active:true })))) return res.status(400).json({ error:'Invalid owner' });
  for (const [key,value] of Object.entries(d)) opportunity[key === 'ownerId' ? 'owner' : key] = value === '' ? null : value;
  await opportunity.save(); res.json({ opportunity });
});
router.patch('/opportunities/:id/stage', idCheck, async (req, res) => {
  const opportunity = await Opportunity.findOne({ _id: req.params.id, ...opportunityVisibility(req) });
  if (!opportunity) return res.status(404).json({ error:'Opportunity not found' });
  const parsed = z.object({ stageId:z.string().refine(validId), lossReason:z.string().trim().max(500).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error:'Invalid stage change' });
  const pipeline = await Pipeline.findById(opportunity.pipeline);
  const stage = pipeline?.stages.id(parsed.data.stageId);
  if (!stage) return res.status(400).json({ error:'Stage does not belong to this pipeline' });
  const required = stage.requiredFields.filter((field) => {
    const value = field === 'owner' ? opportunity.owner : field === 'expectedCloseDate' ? opportunity.expectedCloseDate : opportunity[field];
    return value === undefined || value === null || value === '';
  });
  if (required.length) return res.status(422).json({ error:'Complete required fields before moving to this stage', requiredFields:required });
  if (/lost/i.test(stage.name) && !parsed.data.lossReason) return res.status(422).json({ error:'A loss reason is required when marking an opportunity lost' });
  opportunity.stage = stage._id; opportunity.stageName = stage.name; opportunity.probability = stage.probability;
  opportunity.lossReason = /lost/i.test(stage.name) ? parsed.data.lossReason : null;
  opportunity.closedAt = /won|lost/i.test(stage.name) ? new Date() : null;
  opportunity.stageHistory.push({ stageId:stage._id, stageName:stage.name, probability:stage.probability, changedAt:new Date(), changedBy:req.user.id, note:opportunity.lossReason || '' });
  await opportunity.save(); res.json({ opportunity });
});
router.get('/forecast', async (req, res) => {
  const match = {};
  if (req.query.pipeline && validId(req.query.pipeline)) match.pipeline = new mongoose.Types.ObjectId(req.query.pipeline);
  if (req.query.currency) match.currency = String(req.query.currency);
  if (req.query.from || req.query.to) { match.expectedCloseDate = {}; if (req.query.from) match.expectedCloseDate.$gte = new Date(String(req.query.from)); if (req.query.to) match.expectedCloseDate.$lte = new Date(String(req.query.to)); }
  if (!['admin', 'manager'].includes(req.user.role)) match.owner = new mongoose.Types.ObjectId(req.user.id);
  const rows = await Opportunity.aggregate([{ $match:match }, { $group:{ _id:{ owner:'$owner', currency:'$currency' }, count:{ $sum:1 }, total:{ $sum:'$value' }, weighted:{ $sum:{ $multiply:['$value',{ $divide:['$probability',100] }] } } } }]);
  res.json({ forecast:rows });
});
router.get('/products', async (_req, res) => res.json({ products:await Product.find({ active:true }).sort({ name:1 }).lean() }));
router.post('/products', canManage, async (req, res) => {
 const parsed=z.object({name:z.string().trim().min(1),sku:z.string().optional(),description:z.string().optional(),prices:z.array(z.object({currency:z.enum(['NGN','USD','GBP','EUR']),amount:z.number().min(0),priceBook:z.string().default('Default')})).default([])}).safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:'Invalid product'});
 const product=await Product.create(parsed.data);res.status(201).json({product});
});
export default router;
