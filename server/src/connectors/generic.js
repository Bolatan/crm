import { BaseConnector } from './base.js';
import { decryptSecret, verifyHmacSignature } from '../services/crypto.js';
import { safeKey } from '../services/mapping.js';

export class GenericWebhookConnector extends BaseConnector {
  constructor() {
    super({
      provider: 'generic',
      displayName: 'Generic Webhook / REST',
      description: 'Accepts signed JSON webhooks or REST lead submissions from any third-party form or ad platform.',
      capabilities: {
        oauth: false,
        webhooks: true,
        polling: false,
        backfillDays: 0,
        messaging: false,
      },
    });
  }

  verifyWebhook(req, connector) {
    const storedSecret = connector?.webhookSecret ? decryptSecret(connector.webhookSecret) : null;
    const expected = storedSecret || process.env.GENERIC_WEBHOOK_SECRET;
    if (!expected) return true; // open if connector has no secret configured
    const headerSecret = req.get('x-webhook-secret');
    if (headerSecret && headerSecret === expected) return true;
    return verifyHmacSignature(req.rawBody, req.get('x-webhook-signature'), expected);
  }

  extractAnswers(raw) {
    const out = {};
    const skip = new Set(['answers', 'custom_fields', 'raw_payload']);
    for (const [k, v] of Object.entries(raw ?? {})) {
      if (skip.has(k)) continue;
      if (v !== null && typeof v !== 'object') {
        out[safeKey(k)] = v;
      }
    }
    if (raw?.answers && typeof raw.answers === 'object') {
      for (const [k, v] of Object.entries(raw.answers)) {
        out[safeKey(k)] = v;
      }
    }
    return out;
  }

  mapLead(raw, context = {}) {
    const base = super.mapLead(raw, context);
    const platform = raw.platform || raw.source || 'generic';
    return {
      ...base,
      source: ['facebook', 'instagram', 'tiktok', 'google', 'website', 'manual', 'linkedin', 'whatsapp', 'messenger', 'x', 'snapchat', 'pinterest', 'generic'].includes(platform)
        ? platform
        : 'generic',
      platform: String(platform),
    };
  }
}
