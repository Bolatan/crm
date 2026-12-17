import { Router } from 'express';
import { reconcileRecentChats } from '../services/botpressChat.js';
import { connectDB } from '../db.js';
import { requireCronSecret } from '../middleware/auth.js';
import WebhookEvent from '../models/WebhookEvent.js';
import Connector from '../models/Connector.js';
import { MAX_ATTEMPTS, processWebhookEvent, runConnectorPoll } from '../services/ingestion.js';
import { checkAllConnectorsHealth } from '../services/connectorHealth.js';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import Alert from '../models/Alert.js';
import { runInactivityWorkflows, runNurtureSequences } from '../services/automation.js';
import EnterpriseRecord from '../models/EnterpriseRecord.js';
import EnterpriseAudit from '../models/EnterpriseAudit.js';
import { runPaymentReminders } from '../services/paymentReminders.js';
import { processPropertySyncEvents, queueFullPropertySync } from '../services/propertyInventorySync.js';
import MarketingPost from '../models/MarketingPost.js';
import { publishMarketingPost } from '../routes/marketing.js';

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

// First-response SLA monitor. Configure this endpoint in the deployment scheduler.
router.get('/check-lead-sla', requireCronSecret, async (_req, res) => {
  await connectDB();
  const now = new Date();
  const breached = await Lead.find({
    status: 'new',
    first_response_at: null,
    sla_due_at: { $lte: now },
    sla_breached: { $ne: true },
  }).select('_id name owner sla_due_at');
  if (!breached.length) return res.json({ checked: 0, breached: 0, escalated: 0 });
  await Lead.updateMany({ _id: { $in: breached.map((lead) => lead._id) } }, { $set: { sla_breached: true, sla_escalated_at: now } });
  const managers = await User.find({ active: true, role: { $in: ['admin', 'manager'] } }).select('_id');
  const alerts = [];
  for (const lead of breached) {
    for (const manager of managers) {
      alerts.push({
        type: 'lead_sla_breached',
        severity: 'critical',
        userId: manager._id,
        leadId: lead._id,
        title: 'Lead first-response SLA breached',
        message: `No first response has been recorded for ${lead.name} before the SLA deadline.`,
        actionUrl: `/?lead=${lead._id}`,
      });
    }
  }
  if (alerts.length) await Alert.insertMany(alerts);
  const webhookUrl = process.env.LEAD_NOTIFICATION_WEBHOOK_URL;
  if (webhookUrl) {
    fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'lead.sla_breached', leads: breached.map((lead) => ({ id: String(lead._id), name: lead.name })) }),
      signal: AbortSignal.timeout(4000),
    }).catch((err) => console.error('Lead SLA webhook failed:', err?.message ?? err));
  }
  res.json({ checked: breached.length, breached: breached.length, escalated: alerts.length });
});

// Expire reserved property units from the deployment scheduler (run daily).
router.get('/expire-reservations', requireCronSecret, async (_req, res) => {
  await connectDB();
  const now = new Date();
  const candidates = await EnterpriseRecord.find({
    kind: 'property_unit',
    status: 'reserved',
    'details.reservation.expiresAt': { $lte: now },
  }).limit(500).lean();

  let expired = 0;
  for (const candidate of candidates) {
    const reservation = candidate.details?.reservation || {};
    const agentId = reservation.agentId || candidate.createdBy;
    const result = await EnterpriseRecord.updateOne(
      { _id: candidate._id, kind: 'property_unit', status: 'reserved', 'details.reservation.expiresAt': { $lte: now } },
      {
        $set: { status: 'available', 'details.availability': 'available', 'details.reservation.status': 'expired', 'details.reservation.expiredAt': now, updatedBy: agentId },
        $unset: { linkedLead: '', linkedOpportunity: '' },
      },
    );
    if (!result.modifiedCount) continue;
    expired += 1;
    await EnterpriseAudit.create({
      recordId: candidate._id,
      kind: 'property_unit',
      action: 'reservation_expired',
      actor: agentId,
      statusFrom: 'reserved',
      statusTo: 'available',
      expiresAt: reservation.expiresAt,
    });
    if (reservation.agentId) {
      await Alert.create({
        type: 'reservation_expired',
        severity: 'warning',
        userId: reservation.agentId,
        leadId: reservation.leadId || null,
        title: 'Property reservation expired',
        message: `The reservation for ${candidate.title} expired and the unit is available again.`,
        actionUrl: '/enterprise',
      });
    }
  }
  res.json({ checked: candidates.length, expired });
});

// Publish posts whose scheduled time has arrived. Call from an external scheduler every 1-5 minutes.
router.get('/publish-scheduled', requireCronSecret, async (_req, res) => {
  await connectDB();
  const now = new Date();
  const due = await MarketingPost.find({ $or: [{ status: 'scheduled', scheduledAt: { $lte: now } }, { status: 'failed', attempts: { $lt: 4 }, nextRetryAt: { $lte: now } }] }).sort({ scheduledAt: 1, updatedAt: 1 }).limit(20);
  const results = [];
  for (const candidate of due) {
    const locked = await MarketingPost.findOneAndUpdate({ _id: candidate._id, status: candidate.status, updatedAt: candidate.updatedAt }, { $set: { status: 'publishing' } }, { new: true });
    if (!locked) continue;
    try { results.push({ id: String(locked._id), outcomes: await publishMarketingPost(locked) }); }
    catch (error) { locked.status = 'failed'; locked.lastError = error.message; await locked.save(); results.push({ id: String(locked._id), error: error.message }); }
  }
  res.json({ checked: due.length, processed: results.length, results });
});

// Push property availability and price changes to the connected property website.
router.get('/sync-property-inventory', requireCronSecret, async (_req,res)=>{
 await connectDB();
 const queued=await queueFullPropertySync();
 const delivery=await processPropertySyncEvents({limit:500});
 res.json({queued,delivery});
});

// Payment reminders, overdue notices and manager escalations (run daily).
router.get('/send-payment-reminders', requireCronSecret, async (_req, res) => {
  await connectDB();
  res.json(await runPaymentReminders());
});

// Consolidated once-daily ERP operations for deployments with daily-only cron limits.
router.get('/daily-erp-operations', requireCronSecret, async (_req,res)=>{
 await connectDB();
 const reminders=await runPaymentReminders();
 const queued=await queueFullPropertySync();
 const propertySync=await processPropertySyncEvents({limit:500});
 res.json({reminders,queued,propertySync,botpress:await reconcileRecentChats()});
});

// Run inactivity-triggered workflows from the deployment scheduler (recommended every minute).
router.get('/run-automation', requireCronSecret, async (_req, res) => {
  await connectDB();
  const inactivity = await runInactivityWorkflows();
  const nurture = await runNurtureSequences();
  res.json({ ok: true, inactivity, nurture });
});

export default router;
