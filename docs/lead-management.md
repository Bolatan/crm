# Lead Management (FR-LM)

The lead-management API is mounted at `/backend/v1/lead-management` (also available without the `/backend` prefix in local development). All routes require an authenticated CRM session. Mutating team-wide actions are restricted to administrators and managers.

## Implemented capabilities

- New leads are created in the `new` state. Email is lowercased and validated; valid telephone numbers are normalized to E.164 using the configured default country (Nigeria by default). Invalid values are retained with `validation_flags`.
- Duplicate detection matches normalized email and E.164 phone. The manual create flow also checks exact name + company. Administrators/managers can flag, link, dismiss or merge; merge moves the activity timeline and combines contact details, tags and conversations into the surviving record.
- Lead lifecycle includes `new`, `contacted`, `qualified`, `nurturing`, `disqualified` and `converted`. Legacy `won` and `lost` values remain supported for existing records. Disqualification requires a reason.
- Assignment supports round-robin, workload, territory, campaign, form and language strategies, plus manual owner selection. Users can be configured with availability, territory/language/campaign/form eligibility, maximum open-lead capacity and working hours. Unassigned leads remain in the `unassigned` queue.
- Assignment creates an in-app notification and can call a generic notification webhook.
- First-response deadlines are assigned to every newly created lead, including leads ingested from existing capture/import paths. The default is 15 minutes.
- Activity history is stored separately in `LeadActivity`.
- Rule-based scoring is available through the score endpoint. Scores are stored with a reason breakdown.
- Conversion creates linked Contact, Account and Opportunity records in the `crmrecords` collection, carrying source attribution and owner.
- List filtering supports status, source, campaign, owner, score range and date range. Saved views are stored per user. Managers/admins can export CSV and run bulk assign, tag, status and delete actions.

## API reference

All paths below are relative to `/backend/v1`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/leads` | List/filter leads: `status`, `source`, `campaign`, `owner`, `minScore`, `maxScore`, `from`, `to`, `search`, `limit`. |
| POST | `/leads` | Create a lead (status is always initialized to `new`). |
| PATCH | `/leads/:id` | Update status, notes, value, tags or disqualification reason. |
| GET | `/lead-management/assignees` | List active users for assignment. |
| POST | `/lead-management/:id/assign` | Assign manually with `ownerId`, or select a `strategy`. |
| POST | `/lead-management/bulk` | Bulk `assign`, `tag`, `status` or `delete` (manager/admin). |
| GET | `/lead-management/export` | Export filtered leads as CSV (manager/admin). |
| GET | `/lead-management/:id/activities` | Read lead activity history. |
| POST | `/lead-management/:id/duplicate-action` | `flag`, `link`, `merge` or `dismiss` a duplicate. |
| POST | `/lead-management/:id/score` | Recalculate the configured rule-based score (manager/admin). |
| POST | `/lead-management/:id/convert` | Create Contact, Account and Opportunity records. |
| GET | `/lead-management/views` | Read the current user's saved views. |
| POST | `/lead-management/views` | Save a named filter view. |
| GET | `/lead-management/notifications` | Read the current user's in-app assignment/SLA notifications. |
| PATCH | `/lead-management/notifications/:alertId/acknowledge` | Acknowledge a notification. |
| GET | `/lead-management/sla/breaches` | List overdue first-response leads (manager/admin). |

## Assignment configuration

User documents can be configured with fields such as:

```json
{
  "available": true,
  "maxOpenLeads": 40,
  "territories": ["Lagos"],
  "languages": ["en"],
  "campaigns": ["campaign-2026-q4"],
  "forms": ["website-contact-form"],
  "workingHours": {
    "timezone": "Africa/Lagos",
    "days": ["mon", "tue", "wed", "thu", "fri"],
    "start": "09:00",
    "end": "17:00"
  }
}
```

Campaign and form routing match the lead's `campaign_id`/`campaign` and `form_id` respectively. Working-hours day values are lowercase three-letter weekday names.

## Deployment configuration

Set these server environment variables:

- `LEAD_FIRST_RESPONSE_SLA_MINUTES=15` (optional; defaults to 15).
- `DEFAULT_COUNTRY=NG` (optional; defaults to Nigeria for local phone parsing).
- `LEAD_NOTIFICATION_WEBHOOK_URL` (optional; receives lead-assignment and SLA-breach event payloads).
- `CRON_SECRET` (required by the existing scheduled-job authentication middleware).

Configure your hosting scheduler to call:

```text
GET /backend/jobs/check-lead-sla
```

The scheduler should call this endpoint at a cadence appropriate to the SLA policy (for example, every minute). It marks overdue new leads as breached and creates in-app alerts for active administrators/managers.

After deploying the schema changes, run the existing index synchronization script once from the `server` directory:

```bash
npm run indexes
```

This synchronizes indexes for leads, activity history, conversion records and notifications.

## Integration boundaries

The repository currently implements in-app notifications and a generic outbound webhook. Native email, browser/mobile push, Slack, Microsoft Teams and WhatsApp delivery require provider credentials and channel adapters; the webhook is the extension point, not a claim that those channels are already connected. Third-party enrichment and predictive scoring remain future integrations. SLA deadlines currently use elapsed minutes; business-calendar-aware SLA pausing is a future enhancement.
