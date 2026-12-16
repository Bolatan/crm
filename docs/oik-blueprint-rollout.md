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
10. Schedule the existing protected `/backend/jobs/daily-erp-operations` job. In controlled mode it expires unpaid reservations and writes renewal, arrears and complaint notices. Daily timing means jobs may run after the exact due instant; use an approved external scheduler for shorter intervals, particularly SLA-sensitive workflows. Transactions serialize stock changes. Claims lodged before expiry remain held until Finance confirms or rejects them, so a genuinely paid reservation cannot be released while still under review.

## Blueprint coverage

| Requirement | Implementation / caveat |
|---|---|
| Sections 1, 4, 5: estates, blocks, stock, people, transactions, service | Existing EnterpriseRecord stock/estates and Lead records; typed validated data entry for new OiK transaction entities, property details, clients, companies, referral partners, inspections, subscriptions, allocations, payment plans and receipts, title/client documents, opportunities, resale, tenancy, maintenance, tickets, marketing approvals and privacy requests. Scoped dashboard, records, export and audit routes. Legacy data relationships need migration/reconciliation. |
| Section 2: one truth, role separation, no erasure | Unique estate/unit/client identifiers, conditional transaction writes, finance-only confirmation, protected legal workflow, admin-only limited soft archive. Audit append-only at application level; database access must enforce append-only as well. |
| Section 6: role grid | Server applies database-backed role caps, effective access matrix with none/own/team/all, separate create/edit/delete/export/approve, membership assignment, active-account/session validation and revocation. External agent sees referred lead metadata and eligible public inventory; buyer sees linked own records. Existing administrator bootstrap stays outside regular invite and suspension operations. |
| Section 7.1: purchase | Enquiry → attended inspection → disclosure → 14-day hold → claimed receipt → Finance confirmation → Sales Head allocation with KYC → Legal signed deed issue. Gated against current six checks. Separate receipt confirmation/rejection and locked signed documents. |
| Sections 7.2–7.5: letting/service/marketing | Viewing, offer with KYC/references, Finance-confirmed deposit, active lease, renewal dates and rent schedule, 7/14/30-day arrears, vacancy condition/reconciliation record, maintenance hold, first response deadline, 48h complaint escalation, approved/rejected marketing reference and publish-state gate. In-app notices rather than live email/WhatsApp delivery. |
| Section 9: security and portals | Named users, TOTP, replay protection, login throttling, 15-minute admin/finance vs 60-minute other inactivity, absolute eight-hour lifetime, invitation password policy and authenticated self-service password change with history, administrator reset invitation. Responsive web access, client and agent scopes. |
| Sections 10–13: compliance and go-live | Consent/evidence and privacy notice collection, KYC/evidence references, compliance/privacy requests and deadline, audit and migration readiness. The company must approve retention periods, DPO, transfer assessment/DPA, regulatory registration and compliance procedures, and complete migration and sign-off. |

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

The controlled workspace is a substantial implementation foundation, **not complete parity with every requirement**. The legacy social connectors, marketing publishing engine, portal, payment gateway and accounting endpoints are intentionally isolated in this mode until controlled adapters are integrated and tested. Existing CRM mode is unchanged by default. Resale records support owner/title verification and listing but need a complete resale/buy-back settlement and transfer workflow. Native iOS/Android applications and mobile screenshot/device controls, full private evidence upload/file delivery, document template generation/e-signature, automatic email/WhatsApp delivery, bank-feed/GL posting, historic transaction migration, complete detailed reports and full live provider integration are not supplied by this branch. Reports currently give scoped metrics rather than every detailed analytics report from the specification. Forgotten-password recovery uses a verified administrator invitation rather than email self-service. A daily scheduler has limited precision. The regulatory decisions and data migration in the blueprint require OiK inputs and operational sign-off; implementation of a field or control does not constitute legal compliance certification.

Before production, run the full existing suite, the new OiK tests, native dependency build, MongoDB integration/concurrency tests, browser tests for each role and all twelve acceptance cases. Keep controlled mode in staging until all critical issues and the integration gaps are resolved.

## Tests

- `node --test server/test/oik-policy.test.js`: pure permission, title, timing and TOTP tests.
- `cd server && npm test`: existing and new route tests (dependencies required).
- `npm run typecheck && npm run build`: full frontend validation.
- New route tests exercise legacy path isolation and pre-database rejection of old/invalid sessions.
