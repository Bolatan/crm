import { Router } from 'express';
import { connectDB } from '../db.js';
import { requireCronSecret } from '../middleware/auth.js';
import WebhookEvent from '../models/WebhookEvent.js';
import Connector from '../models/Connector.js';
import { MAX_ATTEMPTS, processWebhookEvent, runConnectorPoll } from '../services/ingestion.js';
import { checkAllConnectorsHealth } from '../services/connectorHealth.js';

const router = Router();

// Retries lead notifications across all providers with exponential backoff (FR-SC-06).
router.get('/retry-failed', requireCronSecret, async (_req, res) => {
  await connectDB();
  const now = new Date();
  const events = await WebhookEvent.find({
    status: { $in: ['received', 'failed'] },
    deadLetter: { $ne: true },
    attempts: { $lt: MAX_ATTEMPTS },
    $or: [
      { nextRetryAt: { $lte: now } },
      { nextRetryAt: null, updatedAt: { $lt: new Date(Date.now() - 60_000) } },
    ],
  })
    .sort({ updatedAt: 1 })
    .limit(50);

  let processed = 0;
  for (const event of events) {
    await processWebhookEvent(event);
    if (event.status === 'processed') processed += 1;
  }
  res.json({ picked: events.length, processed, failed: events.length - processed });
});

// Scheduled polling every 5 minutes to recover missed leads (FR-SC-02, FR-SC-09).
router.get('/poll-connectors', requireCronSecret, async (_req, res) => {
  await connectDB();
  const connectors = await Connector.find({
    status: { $in: ['connected', 'expiring'] },
    provider: { $in: ['meta', 'linkedin', 'tiktok'] },
  });

  const results = [];
  for (const connector of connectors) {
    try {
      const stats = await runConnectorPoll(connector);
      results.push({ id: connector.id, provider: connector.provider, ...stats });
    } catch (err) {
      results.push({
        id: connector.id,
        provider: connector.provider,
        error: String(err?.message ?? err),
      });
    }
  }
  res.json({ connectors: results.length, results });
});

// Periodic connector health monitoring (FR-SC-07).
router.get('/check-health', requireCronSecret, async (_req, res) => {
  await connectDB();
  const checked = await checkAllConnectorsHealth();
  res.json({
    checked: checked.length,
    results: checked.map(({ connector, health }) => ({
      id: connector.id,
      provider: connector.provider,
      ...health,
    })),
  });
});

export default router;
