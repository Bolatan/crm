# Connector Framework Guide (FR-SC-12)

New ad and social lead platforms (such as **X**, **Snapchat**, or **Pinterest**) can be integrated without duplicating ingestion, idempotency, retry/backoff, alerting, health monitoring, or field-mapping logic.

## 1. Extend `BaseConnector`

Create a new file under `server/src/connectors/<provider>.js`:

```js
import { BaseConnector, BACKFILL_MAX_DAYS } from './base.js';
import { verifyHmacSignature } from '../services/crypto.js';

export class PinterestConnector extends BaseConnector {
  constructor() {
    super({
      provider: 'pinterest',
      displayName: 'Pinterest Lead Ads',
      description: 'OAuth integration for Pinterest Lead Forms.',
      capabilities: {
        oauth: true,
        webhooks: true,
        polling: true,
        backfillDays: BACKFILL_MAX_DAYS,
        messaging: false,
      },
    });
  }

  oauthConfigured() {
    return Boolean(process.env.PINTEREST_APP_ID && process.env.PINTEREST_APP_SECRET);
  }

  getOAuthUrl({ state, redirectUri }) { /* return provider OAuth URL */ }
  async exchangeOAuthCode({ code, redirectUri }) { /* return { accountId, accountName, accessToken, refreshToken, expiresAt, scopes } */ }
  async discoverAssets({ accessToken, connector }) { /* return [{ pageId, pageName, forms: [{ formId, formName, placement, questions }] }] */ }
  verifyWebhook(req, connector) { return verifyHmacSignature(req.rawBody, req.get('x-pinterest-signature'), process.env.PINTEREST_APP_SECRET); }
  parseWebhookEvents(body) { /* return [{ externalId, formId, pageId, payload }] */ }
  async fetchLead({ externalId, connector, payload }) { /* fetch full lead payload if webhook only sends an ID */ }
  extractAnswers(raw) { /* return flat { questionKey: value } object for FieldMapping */ }
  async pollLeads({ connector, page, form, since }) { /* return [{ externalId, formId, pageId, raw, hook }] */ }
}
```

## 2. Register the Adapter

Register your class once in `server/src/connectors/registry.js`:

```js
import { PinterestConnector } from './pinterest.js';
registerConnector(new PinterestConnector());
```

## 3. Automatic Capabilities Inherited

Once registered, the framework automatically provides:
- **OAuth Connect & Callback**: `POST /v1/connectors/:provider/oauth/start` and `GET /v1/connectors/:provider/oauth/callback`
- **Webhook Ingestion**: `POST /webhooks/:provider` (signature verification + event persistence)
- **Scheduled 5-Minute Polling & 90-Day Backfill**: `GET /jobs/poll-connectors` and `POST /v1/connectors/:id/backfill`
- **Field Mapping**: Form questions automatically appear in the Field Mapping UI and apply saved per-form or reusable rules
- **Idempotency & Deduplication**: Enforced via `(provider, externalId)` on `WebhookEvent` and `(platform, platform_lead_id)` on `Lead`
- **Exponential Backoff Retries & Alerts**: Failed ingestions retry automatically, log attempts, surface in the admin queue with manual retry, and raise alerts
- **Health Monitoring**: `GET /jobs/check-health` monitors token expiry, revoked permissions, and webhook status
