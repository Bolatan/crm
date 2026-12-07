import { Router } from 'express';
import { z } from 'zod';
import { connectDB } from '../db.js';
import FieldMapping, { MAPPING_TRANSFORMS } from '../models/FieldMapping.js';
import { requireRole } from '../middleware/session.js';
import { CORE_TARGET_FIELDS } from '../services/mapping.js';

const router = Router();
const validId = (req, res, next) =>
  /^[a-f\d]{24}$/i.test(req.params.id) ? next() : res.status(400).json({ error: 'Invalid mapping id' });

const ruleSchema = z.object({
  sourceKey: z.string().trim().min(1).max(200),
  sourceLabel: z.string().trim().max(200).optional().default(''),
  targetField: z.string().trim().min(1).max(200),
  transform: z.enum(MAPPING_TRANSFORMS).optional().default('none'),
});

const mappingSchema = z.object({
  name: z.string().trim().min(1).max(160),
  provider: z.string().trim().min(1).max(40),
  formId: z.string().trim().max(200).nullable().optional().default(null),
  formName: z.string().trim().max(200).nullable().optional().default(null),
  isTemplate: z.boolean().optional().default(false),
  rules: z.array(ruleSchema).default([]),
});

router.get('/targets', (_req, res) => {
  res.json({ targets: CORE_TARGET_FIELDS, transforms: MAPPING_TRANSFORMS });
});

router.get('/', async (req, res) => {
  await connectDB();
  const filter = {};
  if (req.query.provider) filter.provider = String(req.query.provider).toLowerCase();
  const mappings = await FieldMapping.find(filter).sort({ updatedAt: -1 });
  res.json({ mappings });
});

router.post('/', requireRole('admin', 'manager'), async (req, res) => {
  const parsed = mappingSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid field mapping', details: parsed.error.issues });
  }
  await connectDB();
  const mapping = await FieldMapping.create({
    ...parsed.data,
    provider: parsed.data.provider.toLowerCase(),
    createdBy: req.user.id,
  });
  res.status(201).json({ mapping });
});

router.patch('/:id', validId, requireRole('admin', 'manager'), async (req, res) => {
  const parsed = mappingSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid mapping update', details: parsed.error.issues });
  }
  await connectDB();
  const update = { ...parsed.data };
  if (update.provider) update.provider = update.provider.toLowerCase();
  const mapping = await FieldMapping.findByIdAndUpdate(
    req.params.id,
    { $set: update },
    { new: true, runValidators: true },
  );
  if (!mapping) return res.status(404).json({ error: 'Mapping not found' });
  res.json({ mapping });
});

// Reuse a saved mapping template across another form (FR-SC-03).
router.post('/:id/clone', validId, requireRole('admin', 'manager'), async (req, res) => {
  await connectDB();
  const source = await FieldMapping.findById(req.params.id);
  if (!source) return res.status(404).json({ error: 'Mapping not found' });

  const { name, provider, formId = null, formName = null } = req.body || {};
  const cloned = await FieldMapping.create({
    name: name || `${source.name} (Copy)`,
    provider: String(provider || source.provider).toLowerCase(),
    formId,
    formName,
    isTemplate: false,
    rules: source.rules.map((r) => ({
      sourceKey: r.sourceKey,
      sourceLabel: r.sourceLabel,
      targetField: r.targetField,
      transform: r.transform,
    })),
    createdBy: req.user.id,
  });
  res.status(201).json({ mapping: cloned });
});

router.delete('/:id', validId, requireRole('admin', 'manager'), async (req, res) => {
  await connectDB();
  const deleted = await FieldMapping.findByIdAndDelete(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Mapping not found' });
  res.json({ ok: true });
});

export default router;
