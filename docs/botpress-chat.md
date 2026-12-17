# Botpress conversation inbox

## Existing Viber chatbot (default)

The Property project keeps its published Viber Edge widget and its existing sessions, bot ID and AI logic. The CRM does not call private Edge endpoints or replace the chatbot. Viber's documented human handoff is **Botpress Desk** (Build > Escalation), not the separate Chat API integration.

Set server-only CRM deployment variables:

| Variable | Purpose |
| --- | --- |
| BOTPRESS_CHAT_PROVIDER | `viber` (default) |
| BOTPRESS_BOT_ID | `a5d9e550-51c7-4ae5-ab38-654086f99f35` for the existing property bot |
| BOTPRESS_API_TOKEN | Personal access token from your Botpress profile with access to that bot |
| BOTPRESS_HISTORY_INTEGRATION | Runtime API integration name; defaults to `webchat`. A verified selection saved from the CRM overrides this fallback for the configured bot. |
| BOTPRESS_NATIVE_SYNC_ENABLED | `true` only after confirming the Runtime API exposes your Viber transcripts |

No Chat webhook ID, encryption key or bridge secret is needed for Viber mode. Never expose the PAT to the browser.

1. Deploy and visit CRM /conversations as an administrator.
2. Send a distinctive test message from the unchanged Property Viber widget.
3. Click **Discover Botpress Integrations**. The CRM calls the documented Cloud Runtime listConversations endpoint without an integration filter, groups the returned `integration` and `channel` fields, and displays conversation record counts. Discovery does not import messages, store transcripts, or expose customer IDs, tags or the PAT. Each click scans up to ten pages, one upstream request per CRM request; use **Scan more pages** if available. Counts are observed records, not guaranteed snapshot totals. An empty unfiltered scan indicates no visible conversations, not proof of incompatibility. Authentication, access, missing resources, rate limits and upstream failures receive distinct feedback. Choose an integration and click **Test selected source** to test the filtered conversation endpoint and one sample's message endpoint. **Use for synchronization** rechecks access and saves the integration in MongoDB for the current bot, superseding the env fallback. This action does not enable automatic sync. Both manual and enabled background sync use this source, covering all channels within it; cursor state is separate for each integration, and previous imports are retained. A successful API test does not prove the conversation belongs to Viber. Confirm the distinctive test message after import.
4. Click **Sync from Botpress** and locate the test message. Check older transcripts and the bot reply. If the message does not appear, contact Botpress support to confirm Runtime API access and the native integration name for this Viber bot. Do not enable background sync until this succeeds.
5. Enable `BOTPRESS_NATIVE_SYNC_ENABLED=true` and redeploy. The existing daily reconciliation job scans one conversation page and up to two pending message pages per invocation; the administrator's visible CRM inbox also runs a bounded batch every minute. Cursors persist in MongoDB; manual Sync from Botpress walks all pages. Messages deduplicate by provider ID. New/changed and older transcripts are queued, so large backlogs can take time. No additional Vercel cron is required. This is not a realtime webhook.
6. For human support, configure Viber Build > Escalation, enable escalation, decide when to escalate, publish, and test delivery from Botpress Desk. The CRM links to Desk. **Native Viber replies and AI takeover cannot be performed inside the CRM:** the verified Desk PAT documentation provides read-ticket examples, not a documented native send/reply operation with a supported Viber conversation mapping. The CRM deliberately does not simulate agent requests as visitors or claim delivery. Imported native transcripts are read-only. The available Runtime API may not expose Viber native messages, including Desk replies; verify in your environment.

References:
- https://botpress.com/docs/viber/build/behavior/
- https://botpress.com/docs/api-reference/runtime-api/openapi/listConversations/
- https://botpress.com/docs/api-reference/runtime-api/openapi/listMessages/
- https://botpress.botpress.support/desk/articles/developers/desk-api-authentication

## Optional separate Chat API bridge (not Viber)

Only use this for a bot which explicitly supports the documented Chat integration. Configure `BOTPRESS_CHAT_PROVIDER=chat-api`, `BOTPRESS_BOT_ID`, `BOTPRESS_CHAT_WEBHOOK_ID`, `BOTPRESS_CHAT_ENCRYPTION_KEY` (same 32+ character manual authentication key configured in Chat), and `BOTPRESS_BRIDGE_SECRET` (independent random 32+ character shared secret). On Property configure `CRM_CHAT_PROVIDER=chat-api`, `CRM_CHAT_ENABLED=true`, `CRM_CHAT_URL=https://crm-eight-sigma-12.vercel.app/`, and the same shared secret. Redeploy both. This opts into a distinct custom chat, not the native Viber session. Verify the bot and plan permit this client. Ensure new AI responses, takeover, visitor replies, resume and resolve work before using it publicly.



- The property server issues an opaque HttpOnly visitor cookie. The CRM authorizes only its matching thread using a SHA-256 hash and verifies the server-to-server key. Botpress authentication is server-only, with signed per-user JWTs. Agent routes use existing CRM authentication and the controlled workspace's Client Care scope.
- Active chat clients poll every three seconds; the CRM list polls every ten seconds. Shared MongoDB storage avoids Vercel WebSocket requirements and extra cron entries. Existing daily operations reconcile a bounded set of recent AI threads. Native import is paginated polling, not a native webhook subscription. Incoming customer messages and human replies are stored immediately; Botpress AI messages are retrieved by polling. A message generated while no customer or staff member is polling may be delayed.
- Imported historical conversations are read-only. Human takeover stops future visitor messages from being forwarded to the Chat API, and AI messages first observed while human-controlled are hidden from the customer. In-flight bot responses are not cancellable and late responses after resume may appear. Human-only messages live in CRM; they are not written into Botpress history, so the bot does not automatically acquire human transcript context on resume.
- The bridge supports text. Other Botpress payload types are preserved server-side but displayed as labels. No file upload, rich buttons, external agent notifications or automatic lead matching in this first implementation. OiK mode audits staff replies and status changes. Verify consent/retention policies and add deployment-level IP/abuse limits before public rollout.
- Failed/uncertain AI delivery is displayed; a provider timeout does not guarantee the request was rejected. Inspect conversation before manually retrying. Provider integrations, credentials, quota and actual live delivery require verification in the user's environment.

