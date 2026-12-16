# OiK CRM configuration blueprint — controlled-mode rollout

This branch implements the supplied OiK blueprint as a controlled, responsive Next.js/Express/MongoDB workspace at `/oik`. It deliberately does **not** copy existing units or fabricate bank accounts, client records, title checks or historical confirmations. The legacy CRM remains the default until the company completes a staging pilot and sets the feature flag. This is a staged implementation, not a production acceptance certificate.

## Configuration on a staging deployment

1. Back up MongoDB and create a separate, access-controlled staging replica set or Atlas database. Use transactions; do not bypass this requirement on a standalone server. Review existing MongoDB index conflicts and run `cd server && npm run indexes` against staging first, with the correct environment.
2. Configure a random 32+ character `JWT_SECRET`, a securely stored `CONNECTOR_ENCRYPTION_KEY` (for TOTP encryption), and `CRON_SECRET`. Never commit the actual values. Preserve the encryption key across deploys.
3. Set `OIK_BLUEPRINT_MODE=true` on the **staging environment only**. Without that flag the existing CRM remains active. The controlled mode rejects legacy CRM APIs, payment/marketing side-effect endpoints, old portal endpoints and jobs to prevent them bypassing the new controls. Do not turn it on in production until replacement integrations and migration are approved.
4. Set `OIK_COMPANY_BANK_ACCOUNTS` to a JSON array of records with stable `id` and display `label`; use ONLY Finance-approved corporate accounts. Example shape (placeholders, not actual accounts): `[{"id":"corporate-account-id","label":"Verified corporate account name / bank / approved account number"}]`. No account may be added through a payment request. Empty configuration intentionally prevents payment recording.
5. Set `OIK_PRIVACY_NOTICE_URL` to the company's approved HTTPS privacy notice; the public intake form at `/oik/enquiry` fails closed until configured.
6. Existing admin signs in, enrolls a TOTP authenticator (manual setup key), and invites named staff. Each new invite has a one-time token expiring after 24 hours and user sets a private password. Existing manager/rep roles map to sales head/telesales. Reset invitations must be shared securely after identity verification. Review existing passwords and revoke legacy sessions; do not allow unattended first login enrollment on compromised accounts.
7. Use the Migration Readiness module to review estate codes, link existing inventory to a verified estate, and identify historical sales, rentals, receipts and leads without consent. Reconcile each actual payment to bank statements, each inventory record to registered layouts, and each customer identity before importing any historical ownership. No bulk fabricated status or historical evidence is created.
8. Review default permissions for the twelve staff/partner roles (plus the client-portal role) and reduce the scope/action cells if necessary. Some actions require the designated department even when a role cell grants access. Two different people must perform the relevant maker/checker transitions; plan staffing accordingly.
9. Enter verified title checks for each estate. Missing, pending and NOT CLEAR results all lock purchase/marketing actions; no override is exposed.
10. Schedule the existing protected `/backend/jobs/daily-erp-operations` job. In controlled mode it expires unpaid reservations and writes payment, renewal, arrears and complaint notices, then drains the SMTP outbox. Daily timing means jobs may run after the exact due instant; use an approved external scheduler for shorter intervals, particularly SLA-sensitive workflows. Transactions serialize stock changes. Claims lodged before expiry remain held until Finance confirms or rejects them, so a genuinely paid reservation cannot be released while still under review.

## Blueprint coverage

| Requirement | Implementation / caveat |
|---|---|
| Sections 1, 4, 5: estates, blocks, stock, people, transactions, service | Existing EnterpriseRecord stock/estates and Lead records; typed validated data entry for new OiK transaction entities, property details, clients, companies, referral partners, inspections, subscriptions, allocations, payment plans and receipts, title/client documents, opportunities, resale, tenancy, maintenance, tickets, marketing approvals and privacy requests. Scoped dashboard, records, export and audit routes. Legacy data relationships need migration/reconciliation. |
| Section 2: one truth, role separation, no erasure | Unique estate/unit/client identifiers, conditional transaction writes, finance-only confirmation, protected legal workflow, admin-only limited soft archive. Audit append-only at application level; database access must enforce append-only as well. |
| Section 6: role grid | Server applies database-backed role caps, effective access matrix with none/own/team/all, separate create/edit/delete/export/approve, membership assignment, active-account/session validation and revocation. External agent sees referred lead metadata and eligible public inventory; buyer sees linked own records. Existing administrator bootstrap stays outside regular invite and suspension operations. |
| Section 7.1: purchase | Enquiry → attended inspection → disclosure → 14-day hold → claimed receipt → Finance confirmation → Sales Head allocation with KYC → Legal signed deed issue. Gated against current six checks. Separate receipt confirmation/rejection and locked signed documents. |
| Sections 7.2–7.5: letting/service/marketing | Viewing, offer with KYC/references, Finance-confirmed deposit, active lease, renewal dates and rent schedule, 7/14/30-day arrears, vacancy condition/reconciliation record, maintenance hold, first response deadline, 48h complaint escalation, approved/rejected marketing reference and publish-state gate. In-app notices and queued SMTP notifications; WhatsApp remains a separate integration. |
| Section 9: security and portals | Named users, TOTP, replay protection, login throttling, 15-minute admin/finance vs 60-minute other inactivity, absolute eight-hour lifetime, invitation password policy and authenticated self-service password change with history, administrator reset invitation. Responsive web access, client and agent scopes. |
| Sections 10–13: compliance and go-live | Consent/evidence and privacy notice collection, Encrypted KYC and evidence storage, compliance/privacy requests and deadline, audit and migration readiness. The company must approve retention periods, DPO, transfer assessment/DPA, regulatory registration and compliance procedures, and complete migration and sign-off. |

## Twelve control acceptance checks (staging, with actual separate accounts)

1. Try submitting a free-text bank account rather than the configured ID: reject.
2. Sales, admin and the receipt maker must not confirm money. Finance can confirm another department's claim against evidence.
3. Allocation without confirmed receipt is refused.
4. With any missing or PENDING / NOT CLEAR check, attempts to disclose, reserve, confirm first receipt, allocate or publish marketing are refused.
5. Even admin cannot override a negative title result; only a new evidenced Legal check can change the latest result.
6. Only admin, board and finance can export (and only within their allowed module scope); rep, agent and buyer exports fail.
7. New leads and clients cannot be created without recorded lawful basis, date and evidence; public intake must affirm consent.
8. KYC incomplete blocks allocation.
9. Marketing publication state requires an approval from Compliance and a current title clearance.
10. Suspend/reassign a user while that user has two sessions; both are refused on the next request.
11. Archive an eligible record as admin; it remains in MongoDB and audit. Non-admin attempts fail; legal/financial ownership history cannot be archived by the ordinary UI.
12. No controlled session is issued without a valid authenticator code; a reused code is rejected.

Also race two purchases for the same available unit; exactly one must reserve it, validate the resulting unit and subscription history, then test simultaneous Finance confirmation and Legal title recheck. Verify two buyers cannot view each other's records and external agents cannot access client contacts, held units, non-public estates or private exports. Test every direct API URL, not just rendered buttons.

## Remaining implementation and go-live work

The controlled workspace is a substantial implementation foundation, **not complete parity with every requirement**. The legacy social connectors, marketing publishing engine, portal, payment gateway and accounting endpoints are intentionally isolated in this mode until controlled adapters are integrated and tested. Existing CRM mode is unchanged by default. Resale records support owner/title verification and listing but need a complete resale/buy-back settlement and transfer workflow. Native iOS/Android applications and mobile screenshot/device controls, antivirus scanning, general legal-document template generation and third-party certified PDF signing, WhatsApp delivery, bank-feed/GL posting, historic transaction migration, complete detailed reports and full live provider integration are not supplied by this branch. Reports currently give scoped metrics rather than every detailed analytics report from the specification. Forgotten-password recovery uses a verified administrator invitation rather than email self-service. A daily scheduler has limited precision. The regulatory decisions and data migration in the blueprint require OiK inputs and operational sign-off; implementation of a field or control does not constitute legal compliance certification.

Before production, run the full existing suite, the new OiK tests, native dependency build, MongoDB integration/concurrency tests, browser tests for each role and all twelve acceptance cases. Keep controlled mode in staging until all critical issues and the integration gaps are resolved.

## Tests

- `node --test server/test/oik-policy.test.js`: pure permission, title, timing and TOTP tests.
- `cd server && npm test`: existing and new route tests (dependencies required).
- `npm run typecheck && npm run build`: full frontend validation.
- New route tests exercise legacy path isolation and pre-database rejection of old/invalid sessions.

## SMTP email, MongoDB file storage, and electronic agreements

Set the following additional environment variables in staging. These are placeholders, not secrets:

```dotenv
OIK_SMTP_ENABLED=true
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
OIK_FILE_ENCRYPTION_KEY=
OIK_SIGNATURE_SEAL_KEY=
```

- Generate **two independent** 32-byte Base64 keys, for example by running `openssl rand -base64 32` twice. Store both securely in your host's environment settings and secure backups; losing the file key makes encrypted documents unreadable and losing the seal key prevents verification of existing signatures. This implementation has no automatic key rotation or key recovery.
- Set a verified sender and SMTP credentials from your email provider. TLS is required. SMTP remains disabled unless explicitly enabled; queued jobs remain available. Audit the registered customer email address and lawful basis before enabling live delivery. The queue does not itself verify mailbox ownership; receipt/allocation attachments are emailed to the registered address, not an address supplied by the request.
- The existing protected daily job queues due notices and drains up to eight emails per invocation within a limited processing window. For prompt receipts, signature requests and retries, schedule `GET /backend/jobs/oik-email` using an approved external scheduler with `Authorization: Bearer <CRON_SECRET>`. Do not add frequent Vercel cron entries on a Hobby deployment. Verify the hosting provider allows outbound SMTP, and use a scheduler/runtime long enough for TLS send timeouts. A successful SMTP submission means accepted by the SMTP server, not confirmed inbox delivery.
- Notification records are uniquely keyed, leased to workers, retried with backoff up to six attempts, and visible to administrators under Dashboard → Email delivery queue. Manual retries are available for failed/skipped jobs. SMTP is at-least-once: an interrupted send may duplicate a message even with a stable Message-ID. Installment and rent notices use confirmed payment totals, the earliest unpaid amount and -7/0/7/14/30-day milestones. Resolved complaints, completed/cancelled signing requests and obsolete due-payment reminders are checked again before sending. Staff receive escalations after 48 hours for unresolved high/critical complaints. Client addresses must be accurate; email is not a substitute for an authenticated portal.
- Attachments store encrypted bytes, SHA-256 hashes, metadata and ownership in MongoDB, not Cloudinary. Open the parent record, upload the appropriate file category, then copy its file ID into the relevant verification action. Legal officers upload KYC to a client, due diligence evidence to the estate, title/survey evidence to the title record, and issued client documents to drafts. Property images attach to estates/units. Role-scoped downloads require authentication and are audited; clients can retrieve only their approved issued document and their own agreement-version PDFs. Accepted types are PDF/PNG/JPEG with a 2.5 MB per-file limit (base64 JSON transport and hosting request limits). These are type-signature checks, not malware scanning or full document validation. Introduce scanning and verified backups before production and reconcile existing Cloudinary/legacy file references manually.
- Legal uploads an approved PDF to the subscription or tenancy, requests the signatures, and the client signs in to review it and enter their registered full name, password, a fresh TOTP code and explicit assent. A second Legal officer (not the request creator) countersigns. The original PDF is immutable, the signing record seals the exact SHA-256 digest and transaction terms, and a separate downloadable PDF certificate records both signers, timestamps and the HMAC integrity seal. This is application-level authenticated electronic assent, **not** a CA-backed digital signature embedded in the original PDF, nor a legal-validity guarantee. Have counsel approve document templates and signing procedures before use.
- A verified subscription form is required before reservation, purchase contract before allocation, and tenancy agreement before activation or renewal. Renewal signing requests bind the proposed end date; enter that same date in the renewal action. Existing records must be reconciled with actual signed evidence before moving through newly gated steps; never fabricate signatures. Signed deeds and other issued documents continue to require Legal verification of uploaded evidence; they are not automatically generated by this workflow.

### Additional staging acceptance checks

1. Try valid and oversized/invalid uploads, direct URLs from different clients, mismatched evidence IDs, access after permissions are revoked, and download/decryption after deployment restart. Verify neither public URLs nor encryption keys appear in frontend responses.
2. Create a named buyer account and two separate Legal accounts. Exercise subscription form, purchase contract and tenancy/renewal signing, wrong password, reused OTP, wrong name/hash, cancellation, expired envelope, repeated signing, maker/checker separation, and altered stored content/seal. Confirm the original PDF and signing certificate download and that unsigned transactions cannot pass the new gates.
3. With SMTP initially disabled, confirm receipts/allocations and trigger seeded due reminders. Inspect the outbox without sending customer email. Enable an approved test mailbox, run the protected worker and verify PDFs and messages. Simulate SMTP failure, stale reminders, retries and interrupted worker leases. Review logs for absence of credentials and document bytes.
4. Run `node --test server/test/oik-artifacts.test.js server/test/oik-policy.test.js` for dependency-free file, cryptography, scheduling and permission helpers. Full MongoDB concurrency, SMTP delivery, role browser and deployment tests still need a configured staging environment.
