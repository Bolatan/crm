// Local development: `npm run dev`
import app from './app.js';
import { connectDB } from './db.js';
import Connector from './models/Connector.js';
import WebhookEvent from './models/WebhookEvent.js';
import { MAX_ATTEMPTS, processWebhookEvent, runConnectorPoll } from './services/ingestion.js';
import { checkAllConnectorsHealth } from './services/connectorHealth.js';

const port = process.env.PORT ?? 4000;
app.listen(port, () => console.log(`CRM API listening on http://localhost:${port}`));

if (process.env.ENABLE_BACKGROUND_JOBS === 'true') {
  const FIVE_MINUTES_MS = 5 * 60 * 1000;
  setInterval(async () => {
    try {
      await connectDB();
      const connectors = await Connector.find({
        status: { $in: ['connected', 'expiring'] },
        provider: { $in: ['meta', 'linkedin', 'tiktok'] },
      });
      for (const c of connectors) {
        await runConnectorPoll(c).catch((err) => console.error(`Poll failed (${c.provider}):`, err?.message ?? err));
      }
      const now = new Date();
      const failedEvents = await WebhookEvent.find({
        status: { $in: ['received', 'failed'] },
        deadLetter: { $ne: true },
        attempts: { $lt: MAX_ATTEMPTS },
        $or: [{ nextRetryAt: { $lte: now } }, { nextRetryAt: null }],
      }).limit(50);
      for (const ev of failedEvents) {
        await processWebhookEvent(ev).catch(() => undefined);
      }
      await checkAllConnectorsHealth().catch(() => undefined);
    } catch (err) {
      console.error('Background scheduler tick failed:', err?.message ?? err);
    }
  }, FIVE_MINUTES_MS).unref();
}
