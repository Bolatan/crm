import { Router } from 'express';
import { connectDB } from '../db.js';
import Conversation from '../models/Conversation.js';

const router = Router();

router.get('/', async (req, res) => {
  await connectDB();
  const filter = {};
  if (req.query.leadId) filter.leadId = req.query.leadId;
  if (req.query.channel) filter.channel = String(req.query.channel);
  const conversations = await Conversation.find(filter).sort({ lastMessageAt: -1 }).limit(100);
  res.json({ conversations });
});

export default router;
