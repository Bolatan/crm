import { Router } from 'express';
import { randomBytes, createHash } from 'node:crypto';
import { z } from 'zod';
import { connectDB } from '../db.js';
import Lead from '../models/Lead.js';
import PortalAccount from '../models/PortalAccount.js';
import PortalInvite from '../models/PortalInvite.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import { requireAuth, requireRole } from '../middleware/session.js';

const router = Router();
router.use(requireAuth, requireRole('admin', 'manager'));
router.use(async (_req, _res, next) => { try { await connectDB(); next(); } catch (error) { next(error); } });

router.post('/', async (req, res) => {
  const parsed = z.object({ leadId: z.string().refine((value) => /^[a-f\d]{24}$/i.test(value)), expiresInDays: z.number().int().min(1).max(7).default(3) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Provide a valid CRM lead ID.' });
  const lead = await Lead.findById(parsed.data.leadId).select('_id name email');
  if (!lead?.email) return res.status(404).json({ error: 'A CRM lead with an email address is required.' });
  if (await PortalAccount.exists({ lead: lead._id })) return res.status(409).json({ error: 'This lead already has a buyer portal account.' });
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000);
  await PortalInvite.create({ lead: lead._id, email: lead.email, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt, createdBy: req.user.id });
  await EnterpriseAudit.create({ recordId: lead._id, kind: 'portal_access', action: 'portal_invite_created', actor: req.user.id });
  res.status(201).json({ invite: { leadName: lead.name, email: lead.email, token, expiresAt } });
});

export default router;
