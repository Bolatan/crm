import { Router } from 'express';
import { connectDB } from '../db.js';
import WebhookEvent from '../models/WebhookEvent.js';
import Alert from '../models/Alert.js';
import { requireRole } from '../middleware/session.js';
import { processWebhookEvent } from '../services/ingestion.js';

const router = Router();
const validId = (req, res, next) =>
  /^[a-f\d]{24}$/i.test(req.params.id) ? next() : res.status(400).json({ error: 'Invalid id' });

router.get('/events', async (req, res) => {
  await connectDB();
  const filter = {};
  if (req.query.status) filter.status = String(req.query.status);
  if (req.query.provider) filter.provider = String(req.query.provider).toLowerCase();
  if (req.query.deadLetter === 'true') filter.deadLetter = true;

  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const events = await WebhookEvent.find(filter).sort({ updatedAt: -1 }).limit(limit);
  res.json({ events });
});

router.post('/events/:id/retry', validId, requireRole('admin', 'manager'), async (req, res) => {
  await connectDB();
  const event = await WebhookEvent.findById(req.params.id);
  if (!event) return res.status(404).json({ error: 'Ingestion event not found' });

  const { event: updated, lead } = await processWebhookEvent(event);
  if (updated.status === 'processed') {
    await Alert.updateMany(
      { eventId: updated._id, acknowledged: false },
      { $set: { acknowledged: true, acknowledgedAt: new Date(), acknowledgedBy: req.user.id } },
    );
  }
  res.json({ ok: updated.status === 'processed', event: updated, leadId: lead?.id ?? updated.leadId ?? null });
});

router.post('/retry-all', requireRole('admin', 'manager'), async (req, res) => {
  await connectDB();
  const events = await WebhookEvent.find({ status: { $in: ['received', 'failed'] } })
    .sort({ updatedAt: 1 })
    .limit(50);

  let processed = 0;
  for (const event of events) {
    const { event: updated } = await processWebhookEvent(event);
    if (updated.status === 'processed') {
      processed += 1;
      await Alert.updateMany(
        { eventId: updated._id, acknowledged: false },
        { $set: { acknowledged: true, acknowledgedAt: new Date(), acknowledgedBy: req.user.id } },
      );
    }
  }
  res.json({ picked: events.length, processed, failed: events.length - processed });
});

router.get('/alerts', async (req, res) => {
  await connectDB();
  const filter = {};
  if (req.query.acknowledged === 'false') filter.acknowledged = false;
  if (req.query.acknowledged === 'true') filter.acknowledged = true;
  const alerts = await Alert.find(filter).sort({ acknowledged: 1, createdAt: -1 }).limit(100);
  res.json({ alerts });
});

router.post('/alerts/:id/ack', validId, requireRole('admin', 'manager'), async (req, res) => {
  await connectDB();
  const alert = await Alert.findByIdAndUpdate(
    req.params.id,
    { $set: { acknowledged: true, acknowledgedAt: new Date(), acknowledgedBy: req.user.id } },
    { new: true },
  );
  if (!alert) return res.status(404).json({ error: 'Alert not found' });
  res.json({ alert });
});

export default router;
