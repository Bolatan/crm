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
6. For human support, configure Viber Build > Escalation, enable escalation, decide when to escalate, publish, and test delivery from Botpress Desk. The CRM links to Desk. **Native Viber AI takeover and resumption cannot be performed inside the CRM:** the verified Desk PAT documentation provides read-ticket examples, not a documented assignment mutation. See the opt-in edge outbound test below. The CRM deliberately does not simulate agent requests as visitors or claim delivery. Imported native transcripts remain read-only by default. The available Runtime API may not expose Viber native messages, including Desk replies; verify in your environment.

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


## Opt-in native edge outbound messaging

The Runtime API documentation describes bot-authenticated createMessage as outgoing to the integration. The CRM uses the existing bot PAT and bot ID, looks up the exact edge conversation via getConversation, then uses the configured bot ID as the message userId, following the official Botpress createMessage example that uses event.botId (never a visitor ID). A previous outgoing message is not required. It posts only the documented createMessage fields to api.botpress.cloud. It never uses the Viber Edge private endpoints. Actual Viber delivery is not guaranteed by API acceptance; required integration tags or account permissions could prevent it.

- `BOTPRESS_EDGE_REPLY_MODE=disabled` (default; omit or leave disabled to preserve read-only behavior).
- `BOTPRESS_EDGE_REPLY_MODE=test` allows only administrators/managers to send a test reply. Redeploy. Open your own freshly created test website conversation, sync it, claim it in CRM, enter a distinctive test message, confirm it is your session and AI may still respond, then click **Send test reply**. Verify the text appears in that exact visitor widget and after transcript sync. API acceptance alone is not delivery confirmation.
- Only after successful end-to-end testing and reviewing human escalation procedures, set `BOTPRESS_EDGE_REPLY_MODE=live` and redeploy to allow CRM staff with existing conversation permissions to claim and send to edge transcripts. All sends require explicit confirmation that the AI may still respond. CRM-local claim/release prevents concurrent agents but does not change the bot's state.
- **Check Desk handoff** reads the documented conversation API and displays a Desk ticket ID if exposed (Botpress documents this property for new HITL tickets). Use Botpress Desk to assign to human/AI and manage escalation. A ticket ID is not proof of current AI state. Do not use these sends as a substitute for real handoff.
- MongoDB records each request before sending, uses a unique per-thread request ID and lease, and stores a confirmed outgoing provider message ID for transcript deduplication. Rejected, accepted, pending and uncertain outcomes are visible. Never automatically replay a failed or uncertain send. Inspect the widget/transcript before deciding to send a new message. A network or database failure after provider acceptance can leave the outcome uncertain.
- No frontend token, new cron, or Property widget changes. Native messages are sent under the bot context, not through a Desk agent identity; the CRM records the staff author locally.

References:
- https://botpress.com/docs/api-reference/runtime-api/openapi/createMessage/
- https://www.botpress.com/docs/studio/guides/how-to/dropdown-menus/ (documented event.botId sender)
- https://botpress.com/docs/integrations/sdk/integration/messaging/
- https://botpress.com/docs/api-reference/runtime-api/openapi/getConversation/
- https://botpress.com/docs/changelog/ (October 30, 2026, conversation ticket ID)
- https://botpress.botpress.support/desk/articles/your-inbox/working-with-tickets

A claimed transcript refreshes the newest Runtime message page every 20 seconds while the assigned agent's inbox is visible; staff can also request **Refresh recent messages**. A persisted per-thread throttle limits upstream reads and does not alter the historical cursor. This is polling, not streaming, and very busy threads may need full transcript refresh.

### Diagnosing uncertain sends

A successful POST with incomplete acknowledgment now triggers a read-only GET /v1/chat/messages/{id} for the returned provider ID. Exact identity, conversation, outgoing direction and text must still match; there is never a second POST. The CRM stores sanitized mismatch/HTTP/timeout diagnostic text and returned provider ID for future checks. For older uncertain replies without an ID, **Check reply outcome** searches one Runtime message page in a bounded send-time window and reports potential exact matches without claiming correlation. No message is resent and a matched message does not prove display on the visitor's widget. Keep test mode until end-to-end delivery is verified.

## Botpress Desk connector (separate from the working Runtime Edge reply path)

Desk is the supported Viber escalation and human-assignment interface. Enable Viber Build > Escalation, publish and verify a Desk ticket appears for your own test session. The CRM uses documented Desk authentication (`x-botpress-token` and `x-desk-id`), GET /v1/me, GET /trpc/tickets.get and the official authenticated Desk MCP server at https://api.desk.botpress.cloud/mcp. No undocumented Desk mutation endpoint is used.

Set server-only `BOTPRESS_DESK_ID=dk_...` (from your Desk inbox URL) and optionally `BOTPRESS_DESK_API_TOKEN` (defaults to your existing `BOTPRESS_API_TOKEN`; use a token with appropriate Desk workspace access). On the Conversations page click **Discover Desk tools** as an administrator. It performs MCP initialization and tools/list, returning only tool names, descriptions, field names, the advertised input schemas for ticketActivities_send and tickets_assign, and conservative reply-schema compatibility. It scans up to three pages, marking partial results. No tool is called during discovery.

If the authenticated MCP server advertises an explicit customer-facing reply tool with a simple two-required-string ticket ID and message schema, or advertises ticketActivities_send with an explicit supported customer-message activityType enum/const (never a note), review its description and set `BOTPRESS_DESK_REPLY_TOOL` to that exact advertised name; set `BOTPRESS_DESK_REPLY_MODE=test` and redeploy. The connector re-discovers and validates that exact tool for every send. For ticketActivities_send the adapter supplies ticketId, body, an explicitly advertised message/reply activityType, and an explicitly advertised plain-text or Markdown bodyFormat if compatible. Unsupported required fields or ambiguous schemas block the send; optional attachments and parent activity are not supplied. Open View advertised schema to diagnose incompatibility. No tool name is guessed, and other operations (notes, deletion, assignment, arbitrary tool invocation) are not enabled. If the schema or capability differs or no compatible tool appears, do not configure a guessed tool; keep Desk replies disabled and use Desk directly. Desk API authentication alone does not establish a reply capability.

In CRM import your escalated edge transcript, claim local ownership, click **Verify Desk ticket**, and select the Desk reply channel. Send a test message only to your own visitor session, then confirm delivery in the original widget and Desk ticket. Only after success consider `BOTPRESS_DESK_REPLY_MODE=live`. Runtime edge replies remain separately configured by BOTPRESS_EDGE_REPLY_MODE and are unchanged. The connector resolves the ticket ID from the exact Runtime conversation's documented ticketId property and verifies the exact returned Desk ticket identity; arbitrary ticket IDs are not accepted from the browser. Older tickets may not expose a ticket ID. Unknown ticket response schemas fail closed.

Desk calls use the configured PAT account's provider permissions and identity, with staff ownership and author recorded in CRM. An accepted MCP tool result is not delivery proof. One request ID is recorded before the tool call; uncertain sends are not retried. Desk tool results currently do not provide a verified Runtime message-ID mapping, so the local agent log may also appear as a separate provider transcript record on sync. Human takeover and return-to-AI are separately gated by the settings below. No new cron, dependency, or Property widget change.

Official references:
- https://botpress.botpress.support/desk/articles/developers/desk-api-authentication
- https://botpress.com/docs/viber/build/behavior/
- https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
- https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle
- https://modelcontextprotocol.io/specification/2025-11-25/server/tools

### Human takeover and return to the original frontline AI

Desk's official getting started guide documents assigning a live frontline conversation to yourself and closing it to return control to the bot. Configure one server-only mapping per approved CRM member: `BOTPRESS_DESK_AGENT_MAP={"<CRM user ID>":"<verified Desk admin/member ID>"}` (replace placeholders with real IDs from the CRM and Desk workspace; never use the bot ID or guess). The admin discovery panel shows your CRM ID; confirm the corresponding Desk member ID with the workspace administrator. The API PAT remains server-only and must have permission to operate those tickets. The mapping is an administrator assertion, not automatically verified identity matching. Use `BOTPRESS_DESK_HANDOFF_MODE=test` first; only administrators/managers can use test actions. Switch to live only after end-to-end verification. No mapping or disabled mode means no action.

Start a dedicated visitor session, escalate it, import and claim its thread, verify the exact Desk ticket, then confirm and **Assign to my Desk member**. The connector only invokes the exact advertised `tickets_assign` tool with an explicit admin enum/const and compatible string fields; it refuses closed tickets and tickets already assigned to another human. Refresh/verify the ticket and check the widget stops AI replies. Send a test Desk reply and observe it in the same widget. Verify the ticket again, confirm, and click **Close ticket / return to AI**. The connector only invokes the exact advertised `tickets_close` tool for a ticket read back as assigned to your mapped member. Confirm closure and submit a fresh visitor message to verify AI resumes. The local CRM claim is not the provider handoff and is retained until manually released.

The exact runtime ticket identity is checked on every action, including fresh Desk read-back; unknown or conflicting state fields remain unknown, not inferred. Readback currently accepts explicit assigneeType/assigneeId or assignee.type/id and category/status values; if the provider returns another shape, verify in Desk instead. No automated retries. The operation request ID is persisted before invoking the provider. A verified ticket assignment or closure does not prove widget delivery or AI resumption; verify manually. The connector does not guess bot assignment IDs, change the Viber configuration, or apply actions automatically.

Reference: https://botpress.botpress.support/desk/articles/getting-started/getting-started-with-desk
