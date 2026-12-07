import { Router } from 'express';
import { z } from 'zod';
import { connectDB } from '../db.js';
import Lead, { LEAD_STATUSES } from '../models/Lead.js';
import { findDuplicate } from '../services/duplicates.js';

const router = Router();

// Forms often send "" for empty inputs, so treat "" and null as "not provided".
const optional = (schema) =>
  z.preprocess((v) => (v === '' || v === null ? undefined : v), schema.optional());

const fields = {
  name: optional(z.string().trim().max(200)),
  email: optional(z.string().trim().toLowerCase().email().max(320)),
  phone: optional(z.string().trim().max(40)),
  company: optional(z.string().trim().max(200)),
  status: optional(z.enum(LEAD_STATUSES)),
  owner: optional(z.string().trim().max(100)),
  notes: optional(z.string().max(5000)),
};

const createSchema = z
  .object(fields)
  .refine((d) => d.name || d.email || d.phone, {
    message: 'Provide at least a name, email or phone number',
  });

const updateSchema = z
  .object(fields)
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: 'Provide at least one field to update',
  });

const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(LEAD_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
});

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function validId(req, res, next) {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
  next();
}

router.get('/', async (req, res) => {
  const { page, limit, status, q } = listSchema.parse(req.query);
  await connectDB();

  const filter = {};
  if (status) filter.status = status;
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { company: rx }];
  }

  const [data, total] = await Promise.all([
    Lead.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Lead.countDocuments(filter),
  ]);
  res.json({ data, total, page, limit });
});

router.post('/', async (req, res) => {
  const data = createSchema.parse(req.body);
  await connectDB();

  const duplicate = await findDuplicate(data);
  const lead = await Lead.create({
    ...data,
    source: { provider: 'manual' },
    duplicateOf: duplicate?._id,
  });
  res.status(201).json(lead);
});

router.get('/:id', validId, async (req, res) => {
  await connectDB();
  const lead = await Lead.findById(req.params.id);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.json(lead);
});

async function update(req, res) {
  const data = updateSchema.parse(req.body);
  await connectDB();
  const lead = await Lead.findByIdAndUpdate(
    req.params.id,
    { $set: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) },
    { new: true, runValidators: true },
  );
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.json(lead);
}
router.put('/:id', validId, update);
router.patch('/:id', validId, update);

router.delete('/:id', validId, async (req, res) => {
  await connectDB();
  const lead = await Lead.findByIdAndDelete(req.params.id);
  if (!lead) return res.status(404).json({ error: 'Lead not found' });
  res.status(204).end();
});

export default router;
