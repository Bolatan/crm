# Automation (FR-AU)

The CRM automation module provides an authenticated no-code workflow builder at `/automation` and APIs under `/backend/v1/automation`.

## Workflow definition

Each workflow stores:
- A trigger: lead created, lead field changed, lead status/stage changed, opportunity pipeline stage changed, or inactivity.
- Zero or more conditions. All configured conditions must match.
- Ordered actions: assign, message, create task, update field, call HTTPS webhook, or start a nurture sequence.
- Enabled/disabled state, current version, and snapshots of prior versions.

Only admin and manager roles can create, edit, enable or disable workflows. Staff sessions are required for reading workflows and run history.

## Automatic acknowledgement

A built-in **New lead acknowledgement** workflow is provisioned when the first lead is created. It runs synchronously from the Lead model save hook so the acknowledgement is not waiting for a browser session or a later polling cycle.

Message delivery is consent-gated:
- Email requires `consent_email=true` and an email address.
- SMS requires `consent_sms=true` and a phone number.
- WhatsApp requires `consent_whatsapp=true` and a phone number.

The delivery adapter is a public HTTPS webhook. Private, loopback and local host targets are rejected. Configure `LEAD_ACK_WEBHOOK_URL` in the server environment. The adapter receives a `crm.message.send` JSON payload with the channel, recipient, subject, message, lead reference and workflow version. The provider must return a 2xx response for the run to be marked successful. If no matching consent exists, the message is skipped and logged. If delivery is not configured or fails, the run is marked failed and the error is visible in the run log.

For other message actions, configure `CRM_MESSAGE_WEBHOOK_URL`. Optionally set `CRM_MESSAGE_WEBHOOK_TOKEN` for message delivery and `CRM_WORKFLOW_WEBHOOK_TOKEN` for custom workflow webhooks. Tokens are read from server environment variables and are not stored in workflow definitions. Do not put provider credentials in workflow message text or client-side code.

## Nurture sequences

A nurture-sequence action can contain up to 20 ordered messages with channel, subject, body and delay in hours. Sequence steps are processed by the scheduled automation endpoint. An enrollment stops when:
- An inbound message is recorded against the lead after the sequence started.
- The lead status changes from the status captured at enrollment.
- The lead's `custom_fields.meeting_booked` or `answers.meeting_booked` value becomes true.
- The lead is deleted or the selected channel lacks the required consent.

Failed delivery is retained on the enrollment and retried by the next scheduler pass.

## Scheduled processing

Configure an external scheduler to call this endpoint every minute:

```http
GET /backend/jobs/run-automation
Authorization: Bearer <CRON_SECRET>
```

The endpoint runs inactivity workflows and due nurture steps. Set `CRON_SECRET` in the server environment. The job is safe to invoke repeatedly; inactivity workflows are deduplicated against the lead's last update and previous workflow run.

## Run history and errors

Every workflow execution is recorded in `WorkflowRun`, including workflow name/version, lead or opportunity, trigger, action outcomes, status, timestamps, duration and error text. Failed runs can be retried by an admin or manager from the Automation page. Nurture step attempts also create run records.
