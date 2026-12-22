# OiK Email Marketing
Open **OiK → Service & Compliance → Email Marketing** after deployment. Administrators/super administrators can create, approve and send; Head of Sales & Marketing creates and schedules approved campaigns; Compliance reviews and approves/rejects. Existing permission overrides can restrict access further. Property advertisements require a linked estate and pass title due diligence at submission, approval, scheduling and delivery. General campaigns must not contain property-specific claims.

## Configure
Use the existing SMTP variables (no second mail service required):
- `OIK_SMTP_ENABLED=true`, `SMTP_HOST`, `SMTP_PORT` (587 or 465 recommended), `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`.
- `OIK_APP_URL=https://<your CRM origin>` (required to point unsubscribe links at the correct live CRM).
- `OIK_EMAIL_UNSUBSCRIBE_SECRET`: a stable, random secret of at least 32 characters; if absent the existing JWT_SECRET of sufficient length is used. Set a separate secret and keep it stable so old unsubscribe links remain valid.
- `OIK_MARKETING_EMAILS_PER_DAY` (default 100, maximum 2000, UTC day); `OIK_MARKETING_BATCH_SIZE` (default 8, maximum 20 per invocation).
- `OIK_MAIL_MESSAGE_DOMAIN`: optional sender-owned domain for message IDs.
- Configure verified sender domain, SPF, DKIM and DMARC with your SMTP provider. Provider quotas may be lower than the app limit.
- MongoDB Atlas/replica set is required. Run the existing server indexes script after deployment to ensure unique campaign delivery and suppression indexes.

## Workflow
1. Search for leads under Promotional email consent and record verified consent date and evidence, or a withdrawal. General enquiry/privacy consent or existing flags alone do not authorize promotional email. Consent is bound to the actual email address. Unsubscribes suppress all duplicate leads; a new opt-in must be after the suppression date.
2. Create a draft, select category and estate for property-specific offers, compose subject/body, property details, HTTPS image and CTA, choose segment filters or explicitly select all verified opt-ins. Save or reuse content templates. Use {{name}}, {{interest}}, {{estate}} for personalization.
3. Preview unique eligible addresses (2,000 recipients maximum per campaign; narrow large segments). Submit the draft. Compliance or authorized administrator reviews it and approves/rejects. Only approved campaigns can send. Rejected drafts can be edited and resubmitted.
4. Send now attempts a bounded first batch; Schedule send queues the campaign for future time. The audience is snapshotted at scheduling; each send rechecks lead preferences, current audience, staff permissions and suppression. A cancellation stops pending sends, but cannot retract an in-flight message. A crash with uncertain SMTP outcome is surfaced as a failure and not retried automatically.
5. Refresh the reports for pending, accepted by SMTP, failed, bounced, skipped, cancelled and unsubscribe counts. Authorized all-lead users can inspect paginated recipient delivery details and safe failure reasons. No open/click tracking is used.
6. Recipients can unsubscribe via a signed link in the message; GET displays a confirmation form, POST withdraws. List-Unsubscribe headers are included (provider must support DKIM signing and one-click handling). Transactional notifications are not affected.

## Scheduler
The existing daily ERP cron drains a marketing batch separately from operational email. For timely sends and multi-batch campaigns, configure an external scheduler (e.g. every 1–5 minutes as permitted by hosting/provider limits) to GET `/backend/jobs/oik-email-marketing` with the existing `Authorization: Bearer <CRON_SECRET>` header. The worker processes due recipients only; no new Vercel cron schedule is added.

## Bounce integration
Immediate SMTP permanent recipient rejection is classified as a hard bounce. For delayed bounce notifications, configure a provider adapter to POST JSON `{"messageId":"<original-message-id>","kind":"hard"}` (or `"soft"`) to `/backend/v1/oik/public/email-bounce` with `x-email-bounce-secret` matching `OIK_EMAIL_BOUNCE_WEBHOOK_SECRET` (at least 32 characters). This is an authenticated generic adapter endpoint, not an automatically registered provider webhook. Hard bounces suppress future promotional emails; soft bounces are reported. SMTP acceptance is not guaranteed inbox delivery.
