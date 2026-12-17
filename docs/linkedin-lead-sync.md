# LinkedIn Sponsored Lead Gen Forms

## Prerequisites

- A LinkedIn developer application associated with a verified Company Page.
- Approved Lead Sync API access (separate from Advertising API access).
- Approved ad-account read access and a LinkedIn member with access to the relevant sponsored account and its leads.
- An internet-reachable HTTPS production CRM, with the legacy connector routes enabled.

Configure the following server-side Vercel variables, then redeploy:

```dotenv
LINKEDIN_CLIENT_ID=<developer application client ID>
LINKEDIN_CLIENT_SECRET=<developer application client secret>
LINKEDIN_REDIRECT_URI=https://crm-eight-sigma-12.vercel.app/backend/v1/connectors/linkedin/oauth/callback
LINKEDIN_OAUTH_SCOPES=r_ads r_marketing_leadgen_automation
LINKEDIN_API_VERSION=202611
# Optional if the webhook is not at the standard path on the redirect URI's origin:
# LINKEDIN_WEBHOOK_URL=https://crm-eight-sigma-12.vercel.app/backend/webhooks/linkedin
```

Use the exact redirect URI in the LinkedIn application Auth settings. Keep secrets out of browser code, Git and logs. A legacy `r_ads_leadgen_automation` setting is translated to `r_marketing_leadgen_automation`; additional explicitly configured scopes must be approved. Marketing endpoints use member-authorized OAuth, not client-credentials tokens. Reconnect old integrations to grant the new scope.

## Connect and verify

1. Open CRM **Connectors & Health** and connect LinkedIn via OAuth.
2. LinkedIn ad accounts and lead forms are discovered, including pagination. Each enabled account receives an owner-level SPONSORED subscription only if an equivalent subscription for this CRM's callback does not exist.
3. The callback `GET /backend/webhooks/linkedin?challengeCode=...` responds to LinkedIn's recurring HMAC ownership challenges using the app secret. POST requests verify LinkedIn's signature over the exact raw body. The callback is public, but forged notifications are rejected.
4. If the provider rejects registration, the card displays the actual error and **Register Webhooks** retries without recreating the connector or overwriting saved form mappings. **Discover** also registers newly discovered enabled accounts. Health Check reads LinkedIn subscriptions rather than trusting previously stored flags.
5. Submit a test lead in LinkedIn Campaign Manager, then check **Ingestion & Alerts** and **Lead Management**. Compare the ad account and form IDs. Use **Poll Now** or **Backfill 90d** to recover missed submissions. Polling uses the deployed cron frequency (the checked-in Vercel Hobby-compatible schedule is daily).
6. Confirm names/email/phone/company field mappings; custom answers remain available for mapping. Test leads are imported and flagged in source metadata. Consent responses are preserved as individually named answers; map only the appropriate marketing-consent response explicitly with the Boolean transform.

Notifications are scoped to enabled accounts/forms. Newly created forms on an enabled account can receive leads before the next discovery; use Discover to display them and set custom mappings. Lead deletion/non-sponsored notifications are not imported as sales leads. Disabling an account stops CRM ingestion, but does not remove the provider's existing subscription. Historical responses for an older form version retain raw answers; if the matching question version is unavailable, ambiguous numeric questions are not automatically assigned to contact fields.

References:
- https://learn.microsoft.com/en-us/linkedin/marketing/lead-sync/leadsync
- https://learn.microsoft.com/en-us/linkedin/shared/api-guide/webhook-validation
