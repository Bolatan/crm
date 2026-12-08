# Sales Pipeline (FR-OP)

Implements configurable pipelines, stage win probabilities, Kanban/list views, multi-currency opportunities, expected close dates, ownership and next steps, stage history, required-field validation and loss reasons.

## API
- `GET/POST /backend/v1/opportunities/pipelines`
- `PATCH /backend/v1/opportunities/pipelines/:id`
- `GET/POST /backend/v1/opportunities/opportunities`
- `PATCH /backend/v1/opportunities/opportunities/:id`
- `PATCH /backend/v1/opportunities/opportunities/:id/stage`
- `GET /backend/v1/opportunities/forecast`
- `GET/POST /backend/v1/opportunities/products`

All endpoints require an authenticated staff session. Pipeline and catalogue administration requires administrator or manager role. Stage changes validate stage-specific required fields; moving to a stage whose name contains "Lost" requires a loss reason. Forecast aggregation groups by owner and currency and returns raw and probability-weighted totals.

## Initial setup
Create the default OIK Investments pipeline using the authenticated administrator session and POST `/backend/v1/opportunities/pipelines` with:
```json
{
  "name": "OIK Investments Sales",
  "stages": [
    {"name":"Qualification","probability":10,"requiredFields":[]},
    {"name":"Needs Analysis","probability":25,"requiredFields":[]},
    {"name":"Proposal","probability":50,"requiredFields":["expectedCloseDate","owner"]},
    {"name":"Negotiation","probability":75,"requiredFields":["expectedCloseDate","owner"]},
    {"name":"Closed Won","probability":100,"requiredFields":[]},
    {"name":"Closed Lost","probability":0,"requiredFields":[]}
  ]
}
```
Products support currency-specific price entries and named price books. Quote document/PDF rendering is not included in this iteration.
