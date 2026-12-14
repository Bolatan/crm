# Sales, payments and receivables (ERP Phase 1)

Covers US-PRP-01/05, US-SLS-01/03/04, US-FIN-01/02/03/06, US-CCF-01/03 and the buyer-facing parts of US-POR-02/04.
API base: `/v1/...` (also served under `/backend/v1/...`). All amounts are whole **kobo**.

## Deploy checklist
1. **MongoDB must be a replica set** (Atlas, or a self-hosted replica set). Sales, payments, price approval and cancellation use transactions and return `503` on a standalone server.
2. Run `npm run indexes` in `server/`. It creates the unique indexes that stop double sales (one active sale per plot) and double price requests.
3. Schedule a daily call to `GET /jobs/send-payment-reminders` with `Authorization: Bearer <CRON_SECRET>`, next to `expire-reservations`.
4. Set the variables below.

| Variable | Default | Meaning |
|---|---|---|
| `DISCOUNT_LIMIT_REP_BPS` | `0` | Largest discount a sales agent can give without approval, in basis points of list price (100 = 1%). **Placeholder: confirm with management.** |
| `DISCOUNT_LIMIT_MANAGER_BPS` | `500` | Same for managers. Anything above goes to an admin (the "Executive"). **Placeholder.** |
| `PAYMENT_REMINDER_DAYS_BEFORE` | `3` | Remind this many days before the due date. |
| `PAYMENT_ESCALATION_DAYS` | `14` | Alert managers when an installment is this many days late. |
| `PAYMENT_NOTIFICATION_WEBHOOK_URL` | unset | Receives `payment.received`, `payment.reminders` events. A messaging service sends email, SMS or WhatsApp from them. No channel adapters exist in this codebase yet. |
| `COMPANY_NAME` | `OiK` | Printed on receipts. |

## Flow
1. **Inventory:** `POST /inventory/units/import` `{estateName, csv}` (columns: plot number, size, price; optional type). Good rows are saved, bad rows come back with row numbers. Excel files must be saved as CSV first.
2. **Sale:** `POST /sales` `{opportunityId, unitId, leadId?, discountMinor?}`. The opportunity must be in a stage whose name contains "won". The plot is claimed by one conditional update (available, or reserved for this buyer) and the database refuses a second active sale on the same plot. The price is copied onto the sale, so later price-list changes never touch it.
3. **Discount:** within the creator's limit it applies at once; above it the sale waits (`discount.status = pending`) for `POST /sales/:id/discount/decision` `{approve, note}`. Plans cannot be created while it waits.
4. **Plan:** `PUT /sales/:id/plan` `{type: outright|installment, depositMinor, installments, firstDueDate, intervalMonths}`. Deposit is line 1; the balance is split evenly and any odd kobo goes to the last line. Editable only by managers and only before the first payment; each change is audited with before and after.
5. **Payment:** `POST /sales/:id/payments` `{amountMinor, method, reference, receivedAt, confirmDuplicate?}`. Fills the earliest unpaid installment first and spills any excess into the next. A reused bank reference returns `409 POSSIBLE_DUPLICATE` until `confirmDuplicate: true`. Overpaying the total is rejected. Receipts are numbered `RCT-YYYY-NNNNNN`; PDF at `GET /sales/:id/payments/:paymentId/receipt.pdf`.
6. **Stages:** `reserved, offer_issued, deposit_paid, agreement_signed, fully_paid, allocation_issued, deed_issued`. Payments set `deposit_paid` and `fully_paid` (the plot becomes `sold`). The rest go through `POST /sales/:id/stage`, forward only. *Interpretation:* "moves to the allocation stage" is implemented as `fully_paid`, after which Legal can issue the allocation letter.
7. **Reports:** `GET /sales/reports/ageing?asOf=` (not due, 0–30, 31–60, 61–90, 90+ days since due date, by buyer and estate; due today counts in 0–30) and `GET /sales/dashboard?from=&to=`.
8. **Price list:** `POST /inventory/units/:id/price-change`, then `POST /inventory/price-changes/:id/decision`. The requester cannot approve their own change unless they are an admin. Approved changes are the price history (`GET /inventory/units/:id/price-history`).
9. **Buyer portal:** `GET /portal/sales` and the receipt PDF, restricted to the buyer's own purchases.

Roles: the app has only `admin`, `manager` and `rep`. Managers and admins therefore stand in for Finance Officer and Sales Manager, and admin stands in for Executive. Reps can create and read their own sales only.

## Audit log
Entries now carry `before` and `after` values for sales, plans, payments, price changes and imports. The application refuses every edit and delete of an entry, including by admins. For a guarantee at database level, give the application's database user insert and find rights only on `enterpriseaudits`.

## Verify on a real replica set
The automated tests stub the database, so these behaviours need a one-time check against MongoDB:
- Fire two `POST /sales` for one plot at once: exactly one `201`, the other `409`.
- Fire two payments at once on one sale: both succeed with different receipt numbers and the balance adds up.
- Run `GET /jobs/send-payment-reminders` twice: the second run reports zeros.
- Stop the primary mid-request, or use a standalone server: you should see a clean `503`, no half-created sale.

## Not built yet
Paystack/Flutterwave online payments, bank-statement reconciliation, general ledger and chart of accounts, VAT/WHT reports, income statement/balance sheet/cash flow, refunds and transfers (cancellation works only before any payment), commission calculation from payments, title-verification checklist, document storage and e-signing, role-based permission matrix and two-factor login, website sync, password reset for the portal, email/SMS/WhatsApp delivery adapters, and all of the user interface for the screens above.
