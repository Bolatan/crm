import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { connectDB } from '../db.js';
import User from '../models/User.js';
import { enabled } from '../oik/policy.js';
import { loginOik, acceptInvite, changePassword } from '../oik/auth.js';
import {requestPasswordRecovery,completePasswordRecovery} from '../oik/passwordRecovery.js';
import { OikSession } from '../oik/models.js';
import { clearSession, issueSession, requireAuth } from '../middleware/session.js';

const router = Router();
router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
const loginBody = z.object({ email: z.string().trim().email(), password: z.string().min(1).max(200) });

// Compared against when the email is unknown so timing doesn't reveal which accounts exist.
const DUMMY_HASH = bcrypt.hashSync('not-the-password', 10);

router.post('/login', async (req, res) => {
  if(enabled()){await connectDB();return loginOik(req,res);}
  const parsed = loginBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Email and password are required' });

  await connectDB();
  const user = await User.findOne({ email: parsed.data.email.toLowerCase(), active: true }).select('+passwordHash');
  const ok = await bcrypt.compare(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok || user.mustSetPassword || user.passwordResetRequired || user.mustChangePassword || !['admin','manager','rep'].includes(user.role)) return res.status(401).json({ error: 'Invalid email or password' });

  await issueSession(res, req, user);
  res.json({ user });
});

router.post('/accept-invite',async(req,res)=>{if(!enabled())return res.sendStatus(404);await connectDB();return acceptInvite(req,res);});
router.post('/forgot-password',async(req,res)=>{if(!enabled())return res.sendStatus(404);await connectDB();return requestPasswordRecovery(req,res);});
router.post('/reset-password',async(req,res)=>{if(!enabled())return res.sendStatus(404);await connectDB();return completePasswordRecovery(req,res);});
router.post('/change-password',requireAuth,async(req,res)=>{if(!enabled())return res.sendStatus(404);return changePassword(req,res);});
router.post('/logout', async (req, res) => {
  if(enabled()){return requireAuth(req,res,async()=>{await OikSession.deleteOne({_id:req.user.sid,user:req.user.id});clearSession(res);res.json({ok:true});});}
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
  res.json({ user, oikMode:enabled() });
});

export default router;
