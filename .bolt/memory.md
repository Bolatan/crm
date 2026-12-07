# Project memory

## Product intent & audience

- Lead-capture CRM evolving toward a fuller spec-driven product: ingest social ad leads (Facebook/Instagram etc.), manage pipeline, campaigns ROI, compliance.
- Epics now include: ingestion & lead management, SLA response tracking, qualification/scoring, conversion to contact/account/opportunity, pipeline board, consent & data-subject requests, role-based admin, reporting.
- Audience spans sales reps/managers, marketing managers, compliance officers, CRM admins.
- Key flows: public capture form (`/capture`) + webhook-style capture endpoint; dashboard with KPIs, searchable leads, stage pipeline.

## Brand personality & voice

- Modern, approachable SaaS tone assumed; no explicit brand.

## Visual design & UX direction

- Next.js + Tailwind + shadcn/ui + Lucide icons; JSX (not TSX).
- Dashboard: KPI stats row, searchable lead list, stage changes via dropdown (New → Contacted → Qualified → Won/Lost); badges for "Possible duplicate", "No consent", "SLA breached" (red).
- Spec requires drag-and-drop opportunity board with stage-history; required-field gates on stage moves; loss reason modal for Lost.
- Mandatory consent checkbox on capture form; UTM params captured from URL.
- Polished, production-quality, non-generic designs expected.

## Decisions, constraints & rationale

- Built-in SQL database (Supabase) substituted for MongoDB; Next.js API routes for Express — communicated to user as substitution.
- Implemented so far: idempotent ingestion (stores platform lead ID, ignores retries), full ad attribution fields (platform, page, form, ad set, ad, campaign, UTM/click IDs), raw payload retention, duplicate detection by email/normalised phone (+234/intl), consent per channel with wording+timestamp, first-response SLA stamping with 5-min breach flag, data normalisation (email/phone/name).
- Remaining spec Must-haves: auto-acknowledgement within 1 min via consented channel (email/WhatsApp), 15-min auto-reassignment, SLA reports by rep/team/campaign, merge/link/flag actions for duplicates, scoring + Disqualified reason, one-step conversion, opportunities board with history, activity logging/timeline + tasks/reminders, campaign ROI reports (spend-aware, degrade gracefully), conversion events back to Meta (Consent API w/ hashed IDs, retries), consent enforcement within 1 min of opt-out, data subject access/erasure with audit log, RBAC + field restrictions + MFA/SSO, no-code custom fields/config + audit trail, manager dashboard w/ export.
- Release acceptance targets: 1,000 leads/10 min load test, 99.5% lead reconciliation over 7-day pilot, security/privacy review, migration reconciliation.
- No extra UI/icon packages unless required (per global instructions).

## Open questions & assumptions

- No native Meta OAuth yet — leads arrive via webhook tools (Zapier/Make); native integration TBD.
- Multi-tenant/auth model not built; single-tenant MVP assumed.
- Pending: notifications channel (email/in-app), WhatsApp provider choice, spend-data source for ROI, whether user accepts DB substitution long-term.
- Configurable thresholds (SLA 5/15 min) and duplicate actions need admin settings UI.