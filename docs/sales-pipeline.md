# Sales Pipeline and Quotation Management

- Multiple configurable pipelines, stage probabilities, required fields, active/default state.
- Opportunity Kanban/list views, stage history, loss reason, ownership, expected close dates and multi-currency values.
- Product catalogue with currency-specific named price-book entries.
- Opportunity-linked quotations with product/custom line items, quantity, unit price, discount, tax, server-calculated totals, sequential quote number, versions and status lifecycle.
- Printable quote page at /sales-pipeline/quotes/:id; use Print / Save PDF in the browser.
- Forecast filters by expected close date and pipeline; totals by currency and breakdowns by owner/team role, stage and month. Raw and probability-weighted values are returned.

All endpoints require an authenticated staff session. Pipeline/product administration requires admin or manager role. Quote totals are calculated on the server. An accepted quote updates the linked opportunity value.
