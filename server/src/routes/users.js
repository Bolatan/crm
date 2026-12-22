import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { connectDB } from '../db.js';
import User from '../models/User.js';
import { requireRole } from '../middleware/session.js';

const router = Router();
const roleSchema = z.enum(['admin','manager','rep']);
const createUser = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(320),
  password: z.string().min(12).max(200),
  role: roleSchema,
});
const updateUser = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  role: roleSchema.optional(),
  active: z.boolean().optional(),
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
  const users = await User.find({deletedAt:null}).select('name email role active createdAt').sort({ name: 1 }).lean();
  res.json({ users });
});

router.post('/', async (req, res) => {
  const parsed = createUser.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a name, valid email, password (at least 12 characters), and role' });
  const data = parsed.data;
  const email = data.email.toLowerCase();
  if (await User.exists({ email })) return res.status(409).json({ error: 'A user with this email already exists' });
  const passwordHash = await bcrypt.hash(data.password, 12);
  const user = await User.create({ name: data.name, email, passwordHash, role: data.role, active: true });
  res.status(201).json({ user });
});

router.patch('/:id', async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return res.status(400).json({ error: 'Invalid user id' });
  const parsed = updateUser.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid name, role, or active status' });
  const target = await User.findOne({_id:req.params.id,deletedAt:null});
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (target.role === 'super_admin') return res.status(403).json({ error: 'Super Administrators must be managed in the MFA-controlled OiK workspace' });
  const nextRole = parsed.data.role ?? target.role;
  const nextActive = parsed.data.active ?? target.active;
  if (target.role === 'admin' && target.active && (nextRole !== 'admin' || !nextActive)) {
    const activeAdmins = await User.countDocuments({ role: 'admin', active: true });
    if (activeAdmins <= 1) return res.status(409).json({ error: 'The last active administrator cannot be removed or demoted' });
  }
  if (parsed.data.name !== undefined) target.name = parsed.data.name;
  if (parsed.data.role !== undefined) {target.role = parsed.data.role;target.assignedRoles=undefined;}
  if (parsed.data.active !== undefined) target.active = parsed.data.active;
  if(parsed.data.active!==undefined||parsed.data.role!==undefined)target.sessionVersion=(target.sessionVersion||0)+1;
  await target.save();
  res.json({ user: target });
});

export default router;
