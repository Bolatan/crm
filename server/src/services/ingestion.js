import Lead from '../models/Lead.js';
import WebhookEvent from '../models/WebhookEvent.js';
import Connector from '../models/Connector.js';
import FieldMapping from '../models/FieldMapping.js';
import { getConnectorAdapter } from '../connectors/registry.js';
import { findDuplicate } from './duplicates.js';
import { normaliseEmail, normalisePhone } from './normalize.js';
import { raiseAlert } from './alerts.js';

export const MAX_ATTEMPTS = 5;
export const BASE_BACKOFF_MS = 60_000;
export const MAX_BACKOFF_MS = 3_600_000;

export function computeBackoffMs(attempts) {
  const exp = Math.max(0, Number(attempts || 1) - 1);
  return Math.min(BASE_BACKOFF_MS * 2 ** exp, MAX_BACKOFF_MS);
}

export async function recordWebhookEvent({
  provider,
  externalId,
  payload,
  eventType = 'lead',
  connectorId = null,
  formId = null,
  awaitingFormDiscovery=false,
}) {
  const filter = { provider, externalId: String(externalId) };
  try {
    return await WebhookEvent.findOneAndUpdate(
      filter,
      {
        $setOnInsert: {
          payload,
          eventType,
          connectorId,
          formId: formId ? String(formId) : null,
          status: 'received',
          awaitingFormDiscovery,
        },
      },
      { upsert: true, new: true },
    );
  } catch (err) {
    if (err?.code !== 11000) throw err;
    return WebhookEvent.findOne(filter);
  }
}

async function resolveConnectorAndMapping(event) {
  let connector = null;
  if (event.connectorId) {
    connector = await Connector.findById(event.connectorId);
  }
  if (!connector && event.provider === 'linkedin') {
    const pageId = event.payload?.pageId || event.payload?.owner?.sponsoredAccount?.split(':').pop();
    if (pageId) connector = await Connector.findOne({ provider: 'linkedin', status: { $ne: 'disconnected' },
      pages: { $elemMatch: { pageId: String(pageId), enabled: true } } }).sort({ updatedAt: -1 });
  }
  if (!connector && event.provider !== 'linkedin') {
    connector = await Connector.findOne({ provider: event.provider, status: { $ne: 'disconnected' } }).sort({
      updatedAt: -1,
    });
  }

  let mapping = null;
  let formMeta = {};
  const formId = event.formId ?? event.payload?.form_id ?? event.payload?.formId ?? null;

  if (connector && formId) {
    for (const page of connector.pages ?? []) {
      const foundForm = (page.forms ?? []).find((f) => f.formId === String(formId));
      if (foundForm) {
        formMeta = {
          pageId: page.pageId,
          pageName: page.pageName,
          formId: foundForm.formId,
          formName: foundForm.formName,
        };
        if (foundForm.mappingId) {
          mapping = await FieldMapping.findById(foundForm.mappingId);
        }
        break;
      }
    }
  }

  if (!mapping && formId) {
    mapping = await FieldMapping.findOne({ provider: event.provider, formId: String(formId) });
  }
  if (!mapping && connector?.defaultMappingId) {
    mapping = await FieldMapping.findById(connector.defaultMappingId);
  }

  return { connector, mapping, formMeta };
}

export async function upsertLeadFromMapped(mapped, rawPayload) {
  const platformLeadId = mapped.platform_lead_id ? String(mapped.platform_lead_id) : null;
  const filter = platformLeadId ? { platform: mapped.platform, platform_lead_id: platformLeadId } : null;

  if (filter) {
    const existing = await Lead.findOne(filter).select('_id');
    if (existing) return { lead: existing, idempotentHit: true };
  }

  const email = mapped.email ? String(mapped.email).trim().toLowerCase() : null;
  const normalised_email = normaliseEmail(email);
  const normalised_phone = normalisePhone(mapped.phone);
  const validation_flags = [];
  if (email && !normalised_email) validation_flags.push('invalid_email');
  if (mapped.phone && !normalised_phone) validation_flags.push('invalid_phone');
  const duplicate = await findDuplicate({ email: normalised_email, phone: normalised_phone });

  try {
    const lead = await Lead.create({
      ...mapped,
      email,
      phone: normalised_phone || mapped.phone || null,
      platform_lead_id: platformLeadId,
      normalised_email,
      normalised_phone,
      validation_flags,
      is_duplicate: Boolean(duplicate),
      duplicate_of: duplicate?._id ?? null,
      raw_payload: rawPayload,
    });
    return { lead, idempotentHit: false };
  } catch (err) {
    if (err?.code === 11000 && filter) {
      const existing = await Lead.findOne(filter).select('_id');
      if (existing) return { lead: existing, idempotentHit: true };
    }
    throw err;
  }
}

export async function processWebhookEvent(event, { rawOverride = null, hookOverride = null } = {}) {
  const adapter = getConnectorAdapter(event.provider);
  const attemptNumber = (event.attempts || 0) + 1;

  try {
    if (!adapter) {
      throw new Error(`No connector adapter registered for provider "${event.provider}"`);
    }

    const { connector, mapping, formMeta } = await resolveConnectorAndMapping(event);
    if (event.provider === 'linkedin' && (!connector || connector.status === 'disconnected')) {
      throw new Error('LinkedIn advertising account is no longer connected');
    }
    const raw =
      rawOverride ??
      (await adapter.fetchLead({
        externalId: event.externalId,
        connector,
        payload: event.payload,
      }));

    const hook = {
      externalId: event.externalId,
      ...formMeta,
      ...(event.payload || {}),
      ...(hookOverride || {}),
    };

    const mapped = adapter.mapLead(raw, { hook, mapping });
    const { lead, idempotentHit } = await upsertLeadFromMapped(mapped, raw);

    event.status = 'processed';
    event.leadId = lead._id;
    event.error = undefined;
    event.deadLetter = false;
    event.nextRetryAt = null;
    event.processedAt = new Date();
    event.lastAttemptAt = new Date();
    event.attempts = attemptNumber;
    event.logs.push({ at: new Date(), status: 'processed', attempt: attemptNumber, error: null });
    await event.save();
    return { event, lead, idempotentHit };
  } catch (err) {
    const message = String(err?.message ?? err).slice(0, 500);
    const deadLetter = attemptNumber >= MAX_ATTEMPTS;
    const nextRetryAt = deadLetter ? null : new Date(Date.now() + computeBackoffMs(attemptNumber));

    event.status = 'failed';
    event.error = message;
    event.attempts = attemptNumber;
    event.lastAttemptAt = new Date();
    event.nextRetryAt = nextRetryAt;
    event.deadLetter = deadLetter;
    event.logs.push({ at: new Date(), status: 'failed', attempt: attemptNumber, error: message });

    if (!event.alertedAt || deadLetter) {
      event.alertedAt = new Date();
      await raiseAlert({
        type: deadLetter ? 'ingestion_dead_letter' : 'ingestion_failed',
        severity: deadLetter ? 'critical' : 'warning',
        provider: event.provider,
        connectorId: event.connectorId,
        eventId: event._id,
        title: deadLetter
          ? `${event.provider} lead ${event.externalId} exhausted retries`
          : `${event.provider} lead ${event.externalId} ingestion failed`,
        message,
        actionUrl: '/connectors?tab=ingestion',
        dedupeOpen: false,
      });
    }

    await event.save();
    return { event, lead: null };
  }
}

export async function runConnectorPoll(connector, { since = null, formIds = null, isBackfill = false } = {}) {
  const adapter = getConnectorAdapter(connector.provider);
  if (!adapter || !adapter.capabilities.polling) {
    return { fetched: 0, created: 0, skippedIdempotent: 0, failed: 0 };
  }

  const effectiveSince =
    since ??
    connector.lastPollAt ??
    new Date(Date.now() - Math.max(connector.pollIntervalMinutes || 5, 5) * 2 * 60_000);

  const stats = { fetched: 0, created: 0, skippedIdempotent: 0, failed: 0 };
  const allowedForms = formIds?.length ? new Set(formIds.map(String)) : null;
  const pollCache = new Map();

  for (const page of connector.pages ?? []) {
    if (!page.enabled) continue;
    for (const form of page.forms ?? []) {
      if (!form.enabled) continue;
      if (allowedForms && !allowedForms.has(String(form.formId))) continue;

      const items = await adapter.pollLeads({
        connector,
        page,
        form,
        since: effectiveSince,
        pollCache,
      });

      for (const item of items) {
        stats.fetched += 1;
        const event = await recordWebhookEvent({
          provider: connector.provider,
          externalId: item.externalId,
          payload: item.raw ?? item.hook ?? {},
          eventType: 'lead',
          connectorId: connector._id,
          formId: item.formId ?? form.formId,
        });

        if (event.status === 'processed' && event.leadId) {
          stats.skippedIdempotent += 1;
          continue;
        }

        const { lead, idempotentHit } = await processWebhookEvent(event, {
          rawOverride: item.raw,
          hookOverride: item.hook,
        });
        if (lead) {
          if (idempotentHit) stats.skippedIdempotent += 1;
          else stats.created += 1;
        } else {
          stats.failed += 1;
        }
      }

      if (isBackfill) form.lastBackfillAt = new Date();
      form.lastSyncedAt = new Date();
    }
  }

  if (!isBackfill) connector.lastPollAt = new Date();
  await connector.save();
  return stats;
}
