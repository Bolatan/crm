import { Router } from 'express';
import { connectDB } from '../db.js';
import Connector from '../models/Connector.js';
import { verifyHmacSignature } from '../services/crypto.js';
import { processWebhookEvent, recordWebhookEvent } from '../services/ingestion.js';
import { extractMessagingEvents, processInboundConversationEvent } from '../services/conversations.js';

const router = Router();

export function validSignature(rawBody, header, secret) {
  return verifyHmacSignature(rawBody, header, secret, { prefix: 'sha256=' });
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

async function isFormSyncEnabled(pageId, formId) {
  if (!pageId && !formId) return true;
  const connector = await Connector.findOne({ provider: 'meta', status: { $ne: 'disconnected' } }).select('pages');
  if (!connector || !connector.pages?.length) return true; // env-only mode: accept all
  const page = pageId ? connector.pages.find((p) => p.pageId === String(pageId)) : null;
  if (page && !page.enabled) return false;
  if (page && formId && page.forms?.length) {
    const form = page.forms.find((f) => f.formId === String(formId));
    if (form && !form.enabled) return false;
  }
  return true;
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

  const messagingEvents = extractMessagingEvents(req.body);

  if (leads.length || messagingEvents.length) {
    await connectDB(); // a database failure returns 500, so Meta redelivers

    for (const value of leads) {
      const allowed = await isFormSyncEnabled(value.page_id, value.form_id);
      if (!allowed) continue;
      const event = await recordWebhookEvent({
        provider: 'meta',
        externalId: String(value.leadgen_id),
        payload: value,
        eventType: 'lead',
        formId: value.form_id ? String(value.form_id) : null,
      });
      if (event.status !== 'processed') await processWebhookEvent(event);
    }

    for (const msgEvent of messagingEvents) {
      await processInboundConversationEvent(msgEvent);
    }
  }

  res.sendStatus(200);
});

export default router;
