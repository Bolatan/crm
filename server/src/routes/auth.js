import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { connectDB } from '../db.js';
import User from '../models/User.js';
import { clearSession, issueSession, requireAuth } from '../middleware/session.js';

const router = Router();
const loginBody = z.object({ email: z.string().trim().email(), password: z.string().min(1).max(200) });

// Compared against when the email is unknown so timing doesn't reveal which accounts exist.
const DUMMY_HASH = bcrypt.hashSync('not-the-password', 10);

router.post('/login', async (req, res) => {
  const parsed = loginBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Email and password are required' });

  await connectDB();
  const user = await User.findOne({ email: parsed.data.email.toLowerCase(), active: true }).select('+passwordHash');
  const ok = await bcrypt.compare(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) return res.status(401).json({ error: 'Invalid email or password' });

  issueSession(res, req, user);
  res.json({ user });
});

router.post('/logout', (_req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req, res) => {
  await connectDB();
  const user = await User.findOne({ _id: req.user.id, active: true });
  if (!user) {
    clearSession(res);
    return res.status(401).json({ error: 'Authentication required' });
  }
  res.json({ user });
});

export default router;
