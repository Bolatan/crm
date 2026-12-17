// Local development: `npm run dev`
import app from './app.js';
import { connectDB } from './db.js';
import Connector from './models/Connector.js';
import WebhookEvent from './models/WebhookEvent.js';
import { MAX_ATTEMPTS, processWebhookEvent, runConnectorPoll } from './services/ingestion.js';
import { checkAllConnectorsHealth } from './services/connectorHealth.js';
import MarketingPost from './models/MarketingPost.js';
import { publishMarketingPost } from './routes/marketing.js';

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
      const nowForPosts = new Date();
      const duePosts = await MarketingPost.find({ $or: [{ status: 'scheduled', scheduledAt: { $lte: nowForPosts } }, { status: 'failed', attempts: { $lt: 4 }, nextRetryAt: { $lte: nowForPosts } }] }).sort({ scheduledAt: 1, updatedAt: 1 }).limit(20);
      for (const post of duePosts) {
        const locked = await MarketingPost.findOneAndUpdate({ _id: post._id, status: post.status, updatedAt: post.updatedAt }, { $set: { status: 'publishing' } }, { new: true });
        if (locked) await publishMarketingPost(locked).catch((err) => { console.error('Scheduled marketing post failed:', err?.message ?? err); });
      }
    } catch (err) {
      console.error('Background scheduler tick failed:', err?.message ?? err);
    }
  }, FIVE_MINUTES_MS).unref();
}
