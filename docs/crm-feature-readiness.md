# CRM feature readiness audit

This audit refers to the controlled OiK workspace and the marketing feature list. Code presence is not proof of a configured or functioning production provider.

| Capability | Controlled CRM implementation |
|---|---|
| Lead capture | Signed website intake; controlled Meta and LinkedIn lead-form webhooks, discovered form enablement, manual sync and bounded polling/backfill. |
| Social publishing | Approval and scheduling, Facebook, Instagram, LinkedIn and supported WhatsApp template delivery; TikTok publishing remains subject to provider approval and creator controls; channels have different media restrictions. |
| Email marketing | Nodemailer campaigns/templates, verified opt-in, segments, approvals, scheduler, unsubscribe, delivery reports. Delayed bounces require adapter. |
| Sales pipeline and performance | OiK opportunities, property transactions, team-scoped sales executive charts and reporting. Property-specific workflow controls remain enforced. |
| Customer conversations | Existing Botpress connector, transcripts, Desk integration and replies where provider configuration supports them. |
| Workflow automation | Controlled round-robin assignment pool and due follow-up dashboard/staff email notices, existing approval flows, operational reminders and escalation. Not an unrestricted automation builder. |
| Financial management | Payment plans, receipt verification, allocation, arrears and renewal reminders in the controlled property workflow. |
| Digital signatures and documents | Existing signed agreement workflow and encrypted MongoDB evidence storage, including lead consent evidence. |
| Consent and security | Separate marketing consent, unsubscribe, lawful-basis evidence, role ceilings, MFA and audit. |

## Setup and limitations

- Social Connections → Advertising lead forms: connect the authorized Meta or LinkedIn account, discover forms, enable them, register webhooks, then sync. Existing callback routes are `/backend/webhooks/meta` and `/backend/webhooks/linkedin`. Provider verification/signature secrets and authorized lead retrieval permissions are mandatory. Meta app dashboard must subscribe the app to Page leadgen; Meta permissions include leads_retrieval, pages_manage_metadata, pages_show_list and relevant ads access. Use META_OAUTH_SCOPES to request only permissions supported by the app; optional publishing permissions depend on approved use cases.
- A signed batch is durably persisted before processing. Only connected, enabled discovered forms are accepted. Unknown/disabled assets are ignored. Retries are bounded, and manual sync can retry failed entries. Lead identity is deduplicated and inbound leads never imply promotional consent.
- Initial sync checks the last 24 hours, overlapping the prior successful cursor by 5 minutes; select 90-day backfill for historical leads. Provider pagination, network and hosting limits can leave a batch incomplete; rerun or narrow the provider dataset. All accepted response identifiers are durably queued before the cursor advances; processing may continue asynchronously. No cursor is advanced on partial failure. The controlled path supports Meta and LinkedIn; other provider lead ingestion is not asserted as live.
- Dashboard → Lead automation: admin selects eligible active sales executives and enables round robin; the scheduler assigns new unassigned inbound leads. Due next actions trigger internal dashboard and staff email reminders; sends recheck owner, status and schedule. This is not an arbitrary no-code workflow engine.
- Use MongoDB Atlas/replica set, existing unique indexes and configured SMTP/encryption/MFA credentials as appropriate. No production test messages, live social leads or tokens were used for this implementation.
- Existing Vercel Hobby cron frequency remains daily. Set an external scheduler with the existing Bearer CRON_SECRET for /backend/jobs/oik-lead-sync, /backend/jobs/oik-lead-automation, /backend/jobs/oik-social-publish, /backend/jobs/oik-email and /backend/jobs/oik-email-marketing at appropriate intervals. The current daily poll-connectors and daily ERP jobs run the corresponding controlled workers. Scheduling is not exact without an appropriately frequent scheduler.
