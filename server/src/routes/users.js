import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { connectDB } from '../db.js';
import User, { ROLES } from '../models/User.js';
import { requireRole } from '../middleware/session.js';

const router = Router();
const roleSchema = z.enum(ROLES);
const userIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const createUser = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(320),
  password: z.string().min(12).max(200),
  role: roleSchema,
  supervisorId: userIdSchema.nullable().optional(),
});
const updateUser = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  role: roleSchema.optional(),
  active: z.boolean().optional(),
  supervisorId: userIdSchema.nullable().optional(),
}).refine((value) => Object.keys(value).length > 0);

router.use(requireRole('admin'), async (req, res, next) => {
  try {
    await connectDB();
    const actor = await User.findOne({ _id: req.user.id, active: true }).select('role');
    if (!actor || actor.role !== 'admin') return res.status(403).json({ error: 'Administrator access required' });
    next();
  } catch (error) {
    next(error);
  }
});

router.get('/', async (_req, res) => {
  const users = await User.find({}).select('name email role active supervisorId createdAt').populate({ path: 'supervisorId', select: 'name active' }).sort({ name: 1 }).lean();
  res.json({ users });
});

async function validateSupervisor(supervisorId) {
  if (!supervisorId) return true;
  return Boolean(await User.exists({ _id: supervisorId, role: 'manager', active: true }));
}

router.post('/', async (req, res) => {
  const parsed = createUser.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a name, valid email, password (at least 12 characters), role, and valid supervisor assignment' });
  const data = parsed.data;
  if (data.supervisorId && data.role !== 'rep') return res.status(400).json({ error: 'Only sales representatives can be assigned a supervisor' });
  if (data.supervisorId && !(await validateSupervisor(data.supervisorId))) return res.status(400).json({ error: 'Choose an active sales manager as supervisor' });
  const email = data.email.toLowerCase();
  if (await User.exists({ email })) return res.status(409).json({ error: 'A user with this email already exists' });
  const passwordHash = await bcrypt.hash(data.password, 12);
  const user = await User.create({ name: data.name, email, passwordHash, role: data.role, supervisorId: data.role === 'rep' ? data.supervisorId ?? null : null, active: true });
  res.status(201).json({ user });
});

router.patch('/:id', async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid user id' });
  const parsed = updateUser.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid name, role, active status, or supervisor assignment' });
  const target = await User.findById(req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  const nextRole = parsed.data.role ?? target.role;
  const nextActive = parsed.data.active ?? target.active;
  if (target.role === 'admin' && target.active && (nextRole !== 'admin' || !nextActive)) {
    const activeAdmins = await User.countDocuments({ role: 'admin', active: true });
    if (activeAdmins <= 1) return res.status(409).json({ error: 'The last active administrator cannot be removed or demoted' });
  }
  if (target.role === 'manager' && nextRole !== 'manager' && await User.exists({ supervisorId: target._id })) {
    return res.status(409).json({ error: 'Reassign this manager’s sales representatives before changing their role' });
  }
  if (parsed.data.supervisorId && nextRole !== 'rep') return res.status(400).json({ error: 'Only sales representatives can be assigned a supervisor' });
  const unchangedSupervisor = parsed.data.supervisorId && String(target.supervisorId || '') === parsed.data.supervisorId;
  if (parsed.data.supervisorId && !unchangedSupervisor && !(await validateSupervisor(parsed.data.supervisorId))) return res.status(400).json({ error: 'Choose an active sales manager as supervisor' });
  if (parsed.data.name !== undefined) target.name = parsed.data.name;
  if (parsed.data.role !== undefined) target.role = parsed.data.role;
  if (parsed.data.active !== undefined) target.active = parsed.data.active;
  if (nextRole !== 'rep') target.supervisorId = null;
  else if (parsed.data.supervisorId !== undefined) target.supervisorId = parsed.data.supervisorId;
  await target.save();
  await target.populate({ path: 'supervisorId', select: 'name active' });
  res.json({ user: target });
});

export default router;
