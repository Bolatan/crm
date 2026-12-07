import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { connectDB } from '../db.js';
import WebhookEvent from '../models/WebhookEvent.js';
import { processMetaEvent } from '../services/metaLeads.js';

const router = Router();

export function validSignature(rawBody, header, secret) {
  if (!rawBody || !header || !header.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const given = header.slice('sha256='.length);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Meta calls this once when you save the webhook in the app dashboard.
router.get('/', (req, res) => {
  const expected = process.env.META_VERIFY_TOKEN;
  if (
    expected &&
    req.query['hub.mode'] === 'subscribe' &&
    req.query['hub.verify_token'] === expected
  ) {
    return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
  }
  res.sendStatus(403);
});

async function recordEvent(leadgenId, payload) {
  const filter = { provider: 'meta', externalId: leadgenId };
  try {
    return await WebhookEvent.findOneAndUpdate(
      filter,
      { $setOnInsert: { payload, status: 'received' } },
      { upsert: true, new: true },
    );
  } catch (err) {
    if (err?.code !== 11000) throw err; // two identical deliveries raced
    return WebhookEvent.findOne(filter);
  }
}

router.post('/', async (req, res) => {
  const secret = process.env.META_APP_SECRET;
  if (!secret) return res.status(500).json({ error: 'META_APP_SECRET is not configured' });
  if (!validSignature(req.rawBody, req.get('x-hub-signature-256'), secret)) {
    return res.sendStatus(401);
  }

  const leads = (req.body?.entry ?? [])
    .flatMap((entry) => entry.changes ?? [])
    .filter((change) => change.field === 'leadgen' && change.value?.leadgen_id)
    .map((change) => change.value);

  if (leads.length) {
    await connectDB(); // a database failure returns 500, so Meta redelivers
    for (const value of leads) {
      const event = await recordEvent(String(value.leadgen_id), value);
      if (event.status !== 'processed') await processMetaEvent(event);
    }
  }
  res.sendStatus(200);
});

export default router;
