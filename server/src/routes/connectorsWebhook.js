import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { connectDB } from '../db.js';
import Connector from '../models/Connector.js';
import { getConnectorAdapter } from '../connectors/registry.js';
import { linkedinChallenge } from '../connectors/linkedin.js';
import { processWebhookEvent, recordWebhookEvent } from '../services/ingestion.js';

const router = Router();

async function handleGenericWebhook(req, res) {
  await connectDB();
  const adapter = getConnectorAdapter('generic');
  const webhookKey = req.params.webhookKey || null;
  const connector = webhookKey
    ? await Connector.findOne({ provider: 'generic', webhookKey })
    : await Connector.findOne({ provider: 'generic' }).sort({ createdAt: 1 });

  if (webhookKey && !connector) {
    return res.status(404).json({ error: 'Unknown generic webhook connector key' });
  }
  if (!adapter.verifyWebhook(req, connector)) {
    return res.sendStatus(401);
  }

  const payload = req.body && typeof req.body === 'object' ? req.body : {};
  const externalId = String(
    payload.platform_lead_id || payload.lead_id || payload.external_id || payload.id || randomUUID(),
  );

  const event = await recordWebhookEvent({
    provider: 'generic',
    externalId,
    payload,
    eventType: 'generic',
    connectorId: connector?._id ?? null,
    formId: payload.form_id ? String(payload.form_id) : null,
  });

  if (event.status === 'processed' && event.leadId) {
    return res.json({ ok: true, idempotent: true, eventId: event.id, leadId: event.leadId });
  }

  const { event: processed, lead } = await processWebhookEvent(event, { rawOverride: payload });
  if (!lead) {
    return res.status(202).json({ ok: false, queuedForRetry: true, eventId: processed.id, error: processed.error });
  }
  res.status(201).json({ ok: true, eventId: processed.id, lead });
}

router.post('/generic', handleGenericWebhook);
router.post('/generic/:webhookKey', handleGenericWebhook);

// LinkedIn challenges the public URL on registration and periodically thereafter.
router.get('/linkedin', (req, res) => {
  const { challengeCode, applicationId } = req.query;
  const response = linkedinChallenge(challengeCode, applicationId);
  if (!response) return res.status(400).json({ error: 'Invalid LinkedIn challenge or application' });
  return res.json(response);
});

// Select the actual connected advertising account, not the most recent provider connector.
async function handleLinkedInWebhook(req, res) {
  const adapter = getConnectorAdapter('linkedin');
  if (!adapter.verifyWebhook(req)) return res.sendStatus(401);
  const events = adapter.parseWebhookEvents(req.body);
  if (!events.length) return res.sendStatus(200);
  await connectDB();
  const results = [];
  for (const item of events) {
    const connector = await Connector.findOne({
      provider: 'linkedin', status: { $ne: 'disconnected' },
      pages: { $elemMatch: { pageId: item.pageId, enabled: true } },
    }).sort({ updatedAt: -1 });
    if (!connector) continue;
    const page = connector.pages.find(p => p.pageId === item.pageId && p.enabled);
    if (!page || page.forms.some(f => f.formId === item.formId && !f.enabled)) continue;
    const event = await recordWebhookEvent({
      provider: 'linkedin', externalId: item.externalId, payload: item.payload,
      eventType: 'lead', connectorId: connector._id, formId: item.formId,
    });
    if (event.status !== 'processed') {
      const { lead } = await processWebhookEvent(event);
      results.push({ externalId: item.externalId, status: event.status, leadId: lead?.id ?? null });
    } else {
      results.push({ externalId: item.externalId, status: 'processed', idempotent: true, leadId: event.leadId });
    }
  }
  return res.status(200).json({ ok: true, processed: results.length, results });
}
router.post('/linkedin', handleLinkedInWebhook);

// Unified webhook endpoint for any connector adapter registered in the framework (LinkedIn, TikTok, X, etc.)
router.post('/:provider', async (req, res) => {
  const provider = String(req.params.provider || '').toLowerCase();
  const adapter = getConnectorAdapter(provider);
  if (!adapter) return res.status(404).json({ error: `Unknown connector provider: ${provider}` });

  // Verify signature before touching DB when possible
  if (!adapter.verifyWebhook(req)) {
    return res.sendStatus(401);
  }

  const parsedEvents = adapter.parseWebhookEvents(req.body);
  if (!parsedEvents.length) return res.sendStatus(200);

  await connectDB();
  const connector = await Connector.findOne({ provider, status: { $ne: 'disconnected' } }).sort({ updatedAt: -1 });
  const results = [];

  for (const item of parsedEvents) {
    const event = await recordWebhookEvent({
      provider,
      externalId: item.externalId,
      payload: item.payload,
      eventType: 'lead',
      connectorId: connector?._id ?? null,
      formId: item.formId ?? null,
    });
    if (event.status !== 'processed') {
      const { lead } = await processWebhookEvent(event);
      results.push({ externalId: item.externalId, status: event.status, leadId: lead?.id ?? null });
    } else {
      results.push({ externalId: item.externalId, status: 'processed', idempotent: true, leadId: event.leadId });
    }
  }

  res.status(200).json({ ok: true, processed: results.length, results });
});

export default router;
