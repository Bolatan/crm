# Marketing module setup

The Marketing page is available at `/marketing`. It stores drafts and scheduled posts in MongoDB and publishes due posts through the Express API.

## Required deployment configuration

### LinkedIn Conversion API and publishing

Keep the existing `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, and `LINKEDIN_REDIRECT_URI` values. The OAuth flow now requests `rw_conversions`, `r_ads`, and `w_member_social` in addition to the existing lead-form scopes.

For company-page publishing, set `LINKEDIN_OAUTH_SCOPES` to include `w_organization_social` as well, for example:

```env
LINKEDIN_OAUTH_SCOPES=r_ads r_ads_leadgen_automation rw_conversions w_member_social w_organization_social
LINKEDIN_API_VERSION=202611
```

The LinkedIn application must have the corresponding products and permissions approved by LinkedIn. Reconnect LinkedIn from the CRM Connectors page after changing OAuth scopes. Create conversion rules in LinkedIn Campaign Manager, associate the rules with the relevant campaigns, then enter their IDs or URNs on the Marketing page. The CRM sends lead, qualified and converted events only for LinkedIn-attributed leads that have `consent_marketing=true`. Email and normalized E.164 phone identifiers are SHA-256 hashed before transmission; a LinkedIn first-party ads tracking ID is also sent when present.

### Meta: Facebook, Instagram and WhatsApp

The Meta OAuth request now includes `pages_manage_posts`, `instagram_content_publish`, `whatsapp_business_messaging`, and `whatsapp_business_management` in addition to the existing lead and page scopes. Ensure these permissions are approved for the Meta app, then reconnect Meta in Connectors so the Page tokens carry the new permissions.

For WhatsApp Cloud API, configure:

```env
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=
META_GRAPH_API_VERSION=v27.0
```

WhatsApp scheduling sends approved template messages only to E.164 numbers that match CRM leads with `consent_whatsapp=true`. It does not publish WhatsApp Status updates. The template must be approved in WhatsApp Manager.

### TikTok

The existing TikTok connector is for TikTok Ads lead generation. Content publishing uses TikTok's separate Content Posting API and requires an approved TikTok app with the `video.publish` scope. Configure its creator access token separately:

```env
TIKTOK_CONTENT_ACCESS_TOKEN=
```

The video URL must be publicly accessible from a verified domain or URL prefix. TikTok may restrict posts from unaudited applications to private visibility until the app passes TikTok's audit.

## Scheduled publishing on Vercel Hobby

The API exposes `GET /backend/jobs/publish-scheduled`, protected by `Authorization: Bearer <CRON_SECRET>`. To avoid Vercel Hobby's once-per-day Cron restriction, the repository includes a GitHub Actions workflow that calls this endpoint every five minutes.

Add these GitHub repository Actions secrets:

- `CRM_API_URL`: the deployed CRM origin, e.g. `https://your-crm-domain.example` (no path required).
- `CRON_SECRET`: the same value configured in the CRM deployment.

The local Express worker also publishes due posts every five minutes when `ENABLE_BACKGROUND_JOBS=true`.

## Publishing constraints

- Facebook publishing targets Pages, not personal profiles.
- Instagram publishing requires a connected professional account and a public image or video URL.
- LinkedIn publishing requires the correct member or organization author URN and the corresponding posting permission.
- TikTok Direct Post currently expects video content and a verified public video URL.
- WhatsApp uses approved template messaging to opted-in recipients, not feed or Status publishing.
- Each post stores per-platform success/failure results. A failed or partial platform result can be reviewed in the publishing queue.

### Choose a Facebook Page

When Facebook is selected in **Create and schedule a post**, choose an enabled Page from the connected Meta accounts. The selector displays Page names and IDs, deduplicates the same Page across connectors, and stores the selected Page ID in the post's existing `targets.facebook` field. The server validates the Page and its Page access token when saving and again before publishing; no personal/user-token or different-Page fallback is used. Older drafts and scheduled/failed posts with no destination can be edited in the publishing queue using **Save Page**. Scheduled posts with a missing/unavailable Page are held as failed without attempting any channel, and are not automatically retried until reviewed. Reconnect Meta if a Page is missing; only enabled Pages with stored Page tokens are listed. Existing successful posts retain their historical results. No new environment variables are required.
