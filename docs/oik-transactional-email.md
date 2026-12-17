# OiK transactional notifications by email
Email replaces WhatsApp for operational notifications. WhatsApp social publishing/template campaigns remain unchanged. No WhatsApp credentials are required for transaction mail. Existing confirmed receipt and allocation PDFs, payment/rent reminders, signing requests, signature completion, account onboarding and password recovery continue to use the existing Nodemailer SMTP queue.

New messages are queued atomically with authorized workflow changes: inspection booking/rescheduling and a reminder 24 hours before the appointment (if booked more than 24 hours ahead); reservation creation/cancellation/expiry including expiry after rejected payment; payment plan creation, payment claim receipt (not Finance confirmation), rejection; document issuance; tenancy viewing, activation, renewal and vacancy; complaint acknowledgement, response and resolution. Inspection times are in Africa/Lagos. No detailed complaint, KYC, account information or bank evidence is emailed; issued documents are retrieved through the existing authorized portal. Inspection messages use the linked lead’s registered email, and other new messages use the linked client’s registered email. A recorded lawful basis, date and evidence are required at send time; website leads awaiting review are not eligible. Transactional emails are not marketing consent. Changes to the appointment, transaction state or recipient association invalidate obsolete notices. Historical notifications are not backfilled.

## Configuration
Use the existing production Vercel settings:
- OIK_SMTP_ENABLED=true
- SMTP_HOST, SMTP_PORT (587 or 465, as supported by provider), SMTP_USER, SMTP_PASS
- SMTP_FROM (a verified sender, or the existing configured fallback)
- OIK_APP_URL (for existing account links; trusted HTTPS origin)
No new credentials are needed if SMTP already works.

The existing daily ERP job processes queued mail. For timely delivery, use an authenticated external scheduler calling GET /backend/jobs/oik-email with Authorization: Bearer <CRON_SECRET>, e.g. every five minutes. The worker leases queued jobs, retries failures, suppresses stale notices and records SMTP acceptance; email delivery is not guaranteed, and daily-only execution may miss a short notice or reminder. No additional Vercel cron is added. Admin can monitor queue state and retry eligible failures from Dashboard > Email delivery queue. Ensure each recipient has a valid registered email; inspect skipped jobs and review consent before retrying.

## Acceptance tests
Run node --test server/test/oik-transaction-notices.test.js. In staging, use fictional leads/clients and a test mailbox; book, reschedule and attend an inspection, verify the old reminder is skipped and the future reminder is queued. Verify an unreviewed lead cannot receive mail. Record and reject a payment and independently confirm another; only confirmed receipts get PDFs. Exercise reservation expiry, tenancy transitions, document issuance and the complaint lifecycle, check queue keys, retry behavior, recipient scope and no WhatsApp dispatch. Test SMTP failure and actual inbox arrival; test concurrent transitions and rollbacks with a MongoDB replica set. Do not use actual customer addresses for testing.
