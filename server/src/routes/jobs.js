import { Router } from 'express';
import { connectDB } from '../db.js';
import { requireCronSecret } from '../middleware/auth.js';
import WebhookEvent from '../models/WebhookEvent.js';
import { MAX_ATTEMPTS, processMetaEvent } from '../services/metaLeads.js';

const router = Router();

// Retries lead notifications that were stored but not turned into leads (FR-SC-06).
router.get('/retry-failed', requireCronSecret, async (_req, res) => {
  await connectDB();
  const events = await WebhookEvent.find({
    provider: 'meta',
    status: { $in: ['received', 'failed'] },
    attempts: { $lt: MAX_ATTEMPTS },
    updatedAt: { $lt: new Date(Date.now() - 60_000) },
  })
    .sort({ updatedAt: 1 })
    .limit(20);

  let processed = 0;
  for (const event of events) {
    await processMetaEvent(event);
    if (event.status === 'processed') processed += 1;
  }
  res.json({ picked: events.length, processed, failed: events.length - processed });
});

export default router;
