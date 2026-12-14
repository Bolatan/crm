# OiK ERP gap analysis and implementation status

Baseline: OiK Investment ERP Business Requirements, version 1.0 (13 December 2026). Repository: `Bolatan/crm`, default branch `main`.

## Existing capability identified in the CRM

The repository already provides a Next.js frontend and Express/MongoDB API. Existing features include lead and opportunity management, automation, marketing connectors, reporting, users, a basic enterprise operations hub, property inventory and reservations, won-opportunity-to-sale conversion, installment schedules, manual payment recording and PDF receipts, price-change approval, commission records, legal-document records, development projects, agro-investment records, procurement records, employee records, rental records, portal access and audit logging.

These foundations do not mean every acceptance criterion in the ERP specification is complete. Several are generic records rather than complete operational workflows.

## Confirmed gaps from the repository's Phase 1 notes

The existing `docs/sales-finance.md` explicitly identifies these items as not built: general ledger and chart of accounts, bank reconciliation, VAT/WHT reporting, online gateway payments, refunds and transfers after payment, commission calculation from actual cash received, title-verification checklist, document storage and e-signing, fine-grained permissions and two-factor authentication, website sync, notification delivery adapters, portal password reset and the related screens.

The ERP requirements also call for project budgets and milestones, plantation cycles and harvests, vendor purchasing controls, statutory payroll, lease schedules, tenant maintenance, content management, customer self-service, and exportable management reports. Existing record types are only partial coverage of these workflows.

## Implemented in this branch: accounting foundation

- Chart of accounts with unique account codes and account types (asset, liability, equity, income, expense).
- Double-entry journal posting. The API validates that each line is either debit or credit, checks that the journal balances, and requires active accounts.
- Monthly accounting periods with close and administrator-only reopen controls. Reopening requires a reason.
- Trial-balance, income-statement and VAT/WHT-tagged journal summary endpoints.
- A first Accounting workspace for account setup, manual journal posting and trial-balance viewing.
- Audit events for account and journal changes and accounting-period close/reopen actions.
- Amounts are stored as integer kobo and presented as NGN in the UI.

## API

All endpoints are authenticated. Account and journal writes and period closure require an admin or manager. Period reopening is admin-only.

- `GET /v1/accounting/accounts`
- `POST /v1/accounting/accounts`
- `PATCH /v1/accounting/accounts/:id`
- `GET /v1/accounting/periods`
- `POST /v1/accounting/periods/:year/:month/close`
- `POST /v1/accounting/periods/:year/:month/reopen` with a reason
- `GET /v1/accounting/journals`
- `POST /v1/accounting/journals`
- `GET /v1/accounting/reports/trial-balance`
- `GET /v1/accounting/reports/income-statement`
- `GET /v1/accounting/reports/tax`

UI: `/accounting`.

## Still outstanding before ERP go-live

This branch is a first implementation batch, not a claim that the complete ERP specification is finished. Remaining work includes:
1. Automatically post sales, customer payments, refunds, commissions, procurement bills, payroll and rental transactions to the ledger.
2. Add balance sheet, cash-flow, receivables ageing and tax schedules with accounting-policy review.
3. Add bank statement CSV/XLSX import, suggested matching and controlled reconciliation.
4. Integrate Paystack/Flutterwave initiation, signed webhook verification, idempotency and settlement reconciliation.
5. Complete refund, cancellation, transfer and resale workflows after payments.
6. Complete commission rules, cash-received basis, split commissions, WHT, approvals, payout runs and clawbacks.
7. Complete title verification evidence, document versioning/storage, secure downloads and optional e-signature.
8. Complete customer portal balance, schedules, receipts, documents, status, support and password reset.
9. Complete project phases/tasks/dependencies, contractor agreements and milestone payments.
10. Complete plantation sites, planting/maintenance/harvest records, investor packages, return calculation and statements.
11. Complete vendor register, dual-control bank detail changes, requisitions, purchase orders, goods receipt, invoice matching and payment runs.
12. Complete employee records, leave, attendance, PAYE/pension calculations, payslips, bank files and payroll journals.
13. Complete rental lease lifecycle, rent schedules, deposits, maintenance tickets and website listing synchronization.
14. Complete configurable module/action permissions, approval limits, mandatory 2FA for privileged roles, immutable audit access and deactivation lifecycle.
15. Add email/SMS/WhatsApp delivery adapters, customer preferences/opt-outs, retries and delivery logs.
16. Complete CRM/website integration, blog/Academy content workflows, CSV/XLSX imports/exports and responsive module screens.
17. Run automated tests and user acceptance testing against every Given/When/Then criterion, verify on MongoDB Atlas replica set, test backup restore and validate Nigeria tax/payroll rules with the company's accountant/legal adviser.

## Deployment note

No build, automated test run, MongoDB integration test or Vercel deployment was executed from this GitHub-only change. Validate the preview build and the accounting workflows against a non-production MongoDB Atlas replica set before merging or using live financial data.


## Additional implementation batch: bank statement reconciliation

Added an authenticated finance workflow for importing a CSV bank statement, reviewing possible matches against recorded customer receipts, manually matching a payment, recording a reason when a line is excluded, and closing a statement only after every line is matched or explicitly ignored.

- `GET /v1/accounting/bank-reconciliation/statements`
- `POST /v1/accounting/bank-reconciliation/statements/import-csv`
- `GET /v1/accounting/bank-reconciliation/statements/:id/lines`
- `POST /v1/accounting/bank-reconciliation/statements/:id/lines/:lineId/match`
- `POST /v1/accounting/bank-reconciliation/statements/:id/lines/:lineId/ignore`
- `POST /v1/accounting/bank-reconciliation/statements/:id/reconcile`

UI: `/accounting/bank-reconciliation`.

CSV format currently accepted: `date,amount,direction,reference,description`. Date format is ISO `YYYY-MM-DD`; amount is NGN; direction is `credit` or `debit`. Reference and description are optional. Matching suggestions are currently for incoming credits against customer receipts, using exact amount and a three-day date window; reference similarity ranks suggestions. Outgoing debits and unmatched credits must be reviewed and explicitly ignored until vendor-payment matching is implemented.

This batch does not yet support Excel/XLSX files, split/combined bank settlements, bank fees, or direct bank feeds. Reconciliation is not a substitute for a full accounting control review. Validate statement formats against the company's actual bank exports before production use.


## Additional implementation batch: financial statements

The accounting API and workspace now also include:
- Balance sheet as at a selected date, separating assets, liabilities, equity and current earnings, with a balance difference indicator.
- Cash-flow statement for a selected period, showing opening cash, operating/investing/financing movements and closing cash.
- Chart-of-account flags for cash/bank accounts and cash-flow classification. Classification is snapshotted into new journal lines so later account edits do not silently rewrite historical report classifications.
- Screens at `/accounting/reports/balance-sheet` and `/accounting/reports/cash-flow`.

Important accounting limitation: these are ledger-derived reports, not yet a validated statutory financial-statement package. Correctness depends on a complete opening balance, a correctly configured chart of accounts, correct cash-account flags and cash-flow categories, and reviewed accounting policies. Existing legacy journal lines fall back to the current chart-of-accounts classification. Have the company's accountant validate the statements before using them for statutory reporting or management decisions.


## Implementation batch: customer payments, gateways, refunds, reminders, exports and sales documents

### 1. Automatic accounting for sale payments

All receipts recorded through `POST /v1/sales/:id/payments`, verified gateway callbacks and enterprise invoice receipt workflows now post through transactional accounting services. Invoice issuance debits trade receivables and credits revenue, VAT payable and withholding-tax receivable as applicable; invoice receipts debit bank/cash and credit trade receivables. The service updates the sale/installment balances, creates the receipt and posts a balanced journal entry in the same MongoDB transaction. If the journal cannot be posted, the receipt transaction rolls back.

- Debit: bank/cash asset account.
- Credit: customer deposits / unearned property receipts liability account.
- Default system account codes: `1000` (bank and cash), `2200` (customer deposits), `1200` (trade receivables), `4000` (property sales revenue), `2100` (VAT payable) and `1300` (withholding tax receivable).
- Optional overrides: `ERP_CASH_ACCOUNT_CODE`, `ERP_CUSTOMER_DEPOSITS_ACCOUNT_CODE`, `ERP_ACCOUNTS_RECEIVABLE_ACCOUNT_CODE`, `ERP_PROPERTY_SALES_INCOME_ACCOUNT_CODE`, `ERP_VAT_PAYABLE_ACCOUNT_CODE`, `ERP_WHT_RECEIVABLE_ACCOUNT_CODE`.
- Payment receipt and journal use NGN minor units (kobo); journal source is the payment receipt.

For direct sale receipts, customer collections are recorded as a liability until the company's accounting policy says the property revenue is earned. Enterprise invoices use receivables/revenue posting when issued and settle receivables when paid. Confirm account mapping and revenue-recognition treatment with the company's accountant.

### 2. Paystack and Flutterwave

Authenticated finance users can initiate checkout:

- `POST /v1/payment-gateways/sales/:saleId/initialize`
- Request: `{ "provider": "paystack" | "flutterwave", "amountMinor": 25000000 }` (amount is kobo).
- Paystack webhook: `POST /v1/payment-gateways/webhooks/paystack`
- Flutterwave webhook: `POST /v1/payment-gateways/webhooks/flutterwave`

Webhook processing validates the provider signature/hash, calls the provider's transaction-verification API, checks the exact amount, NGN currency and transaction reference, and then records the receipt and journal once. A callback alone never marks a sale as paid.

Required environment variables:
- `PAYSTACK_SECRET_KEY`
- `PAYSTACK_CALLBACK_URL` (recommended)
- `FLUTTERWAVE_SECRET_KEY`
- `FLUTTERWAVE_WEBHOOK_HASH`
- `FLUTTERWAVE_REDIRECT_URL`

Configure the exact webhook URLs above in each provider dashboard. Use live keys only after successful sandbox tests and webhook delivery verification.

### 3. Refund approvals and credit notes

- `POST /v1/sales/:saleId/payments/:paymentId/refund-requests`
- `GET /v1/sales/:saleId/refund-requests`
- `POST /v1/sales/refund-requests/:requestId/approve` (admin; requester cannot approve own request)
- `POST /v1/sales/refund-requests/:requestId/reject` (admin)
- `POST /v1/sales/refund-requests/:requestId/process` (admin)
- `GET /v1/sales/refund-requests/:requestId/credit-note.pdf`

Processing requires the external bank/provider refund reference, then atomically reduces the original receipt's unrefunded balance and sale/installment paid balances, issues a numbered credit note and posts the reversal journal (debit customer-deposit liability, credit bank/cash). The refund amount cannot exceed the unrefunded amount on the original receipt. Refunds are blocked after allocation/deed issuance until the title/allocation has been formally reversed.

The ERP records and accounts for the refund after the money has been returned externally; this implementation does not itself call Paystack/Flutterwave refund APIs or transfer money. Perform the actual refund through the approved bank/provider process before submitting the external refund reference.

### 4. Installment reminders and overdue notifications

The existing reminder engine already claims each upcoming, overdue and escalated installment once, creates manager alerts for escalations and sends a `payment.reminders` event to `PAYMENT_NOTIFICATION_WEBHOOK_URL`. The Vercel daily job now calls the reminder engine together with property synchronization:

- `GET /backend/jobs/daily-erp-operations` (requires `CRON_SECRET`)
- Vercel schedule: once daily at 08:00 UTC.

Configure `PAYMENT_REMINDER_DAYS_BEFORE` (default 3) and `PAYMENT_ESCALATION_DAYS` (default 14). Email/SMS/WhatsApp delivery requires a connected notification receiver at `PAYMENT_NOTIFICATION_WEBHOOK_URL`; manager alerts are stored in the CRM regardless.

### 5. Excel and PDF report exports

Finance users can download Excel-compatible SpreadsheetML `.xls` and PDF exports for trial balance, income statement, balance sheet, cash flow and tax summaries:

`GET /v1/accounting/reports/:report/export?format=xls|pdf`

Supported report names: `trial-balance`, `income-statement`, `balance-sheet`, `cash-flow`, `tax`. Use `asOf=YYYY-MM-DD` for point-in-time reports and `from=YYYY-MM-DD&to=YYYY-MM-DD` for period reports. The Excel file is the Excel 2003 XML workbook format with an `.xls` extension, not a zipped OOXML `.xlsx` file.

### 6. Property website synchronization

Property changes are queued and pushed to `PROPERTY_WEBSITE_SYNC_URL` using a bearer token and an HMAC-SHA256 `x-oik-signature` header. Events are retried with backoff. Property imports, price approvals, reservations, allocations, sale creation/payment completion, cancellation and transfer queue updates. A daily full inventory snapshot is also scheduled.

Environment variables:
- `PROPERTY_WEBSITE_SYNC_URL` — website's server-side inventory receiver URL.
- `PROPERTY_WEBSITE_SYNC_TOKEN` — shared bearer token.
- `PROPERTY_WEBSITE_SYNC_SECRET` — HMAC signing secret.

The website can also pull the current sanitized inventory using `GET /v1/property-sync/inventory` with `Authorization: Bearer <PROPERTY_WEBSITE_SYNC_TOKEN>`. Only property listing fields are returned; buyer/contact data is excluded. The website receiver must verify the HMAC signature and process `eventKey` idempotently. The ERP cannot implement the receiver inside a separate website repository that has not been connected or supplied.

### 7. Sales agreement and allocation-letter generation

- `GET /v1/sales/:saleId/documents/agreement.pdf` — generated draft agreement containing the buyer, property, price, payment schedule and recorded payments.
- `POST /v1/sales/:saleId/documents/allocation-letter` — generates the allocation letter only after full payment and advances the sale stage to `allocation_issued`.
- UI: `/sales-documents`, linked from the Operations & Finance workspace.

The agreement is explicitly marked as a draft and the allocation letter states that it is not a deed, title search or registrable title instrument. Company counsel must approve the final legal wording, title particulars, execution blocks and document templates before customer issuance.

### Deployment and validation checklist

Set the environment variables above in the backend deployment environment (Vercel project settings or the server host), configure provider webhooks, set the website receiver URL/token/secret, and ensure MongoDB runs as a replica set because payment, refund and journal posting use transactions. Verify the automatic account codes against the approved chart of accounts. No payment provider credentials, live provider calls, website receiver, production database or deployment test were available to this GitHub-only implementation session. Do not process live customer payments until sandbox webhooks, duplicate delivery, refund approval, accounting reports and website receiver signature verification have been tested.
