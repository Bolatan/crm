# Botpress chat bridge for the property website

The CRM inbox is at `/conversations`. In controlled OiK mode it is available to administrators and Client Experience users with full Client Care edit permissions; legacy mode allows CRM staff to use the inbox. Replies require taking ownership of a live conversation. The new property widget receives replies from the CRM itself, not from a synthetic visitor message sent to Botpress.

## Configure

1. Confirm that the bot supports the official Botpress **Chat integration** (https://botpress.com/docs/api-reference/chat-api/introduction/). The existing Viber Edge widget uses a different interface. If the existing bot cannot install Chat, use a compatible published bot configured with the same property knowledge. Confirm that the workspace permits a custom branded frontend.
2. In the Chat integration set a strong random encryption key for manual authentication. Copy the webhook ID from the integration settings. Publish the bot.
3. Configure these server-side CRM Vercel environment variables:

| Name | Value |
| --- | --- |
| BOTPRESS_BOT_ID | Published bot ID |
| BOTPRESS_CHAT_WEBHOOK_ID | Chat integration webhook ID (not the bot ID) |
| BOTPRESS_CHAT_ENCRYPTION_KEY | Same 32+ character encryption key set in Chat integration |
| BOTPRESS_BRIDGE_SECRET | Independent random 32+ character key shared with property backend |
| BOTPRESS_API_TOKEN | Optional Botpress Runtime API token for historical import |
| BOTPRESS_HISTORY_INTEGRATION | Optional actual native integration name, defaults to webchat |

4. Deploy the CRM. In the property Vercel project set `CRM_CHAT_URL=https://crm-eight-sigma-12.vercel.app/`, the matching `BOTPRESS_BRIDGE_SECRET`, and `CRM_CHAT_ENABLED=true`. Redeploy. Leaving the flag off preserves the current native widget. Neither shared key belongs in a NEXT_PUBLIC variable.
5. Confirm a new property visitor can send a message, receive a Botpress response, and see the thread in CRM. Take over in CRM, send a reply and confirm the visitor receives it. Send a visitor reply while in human mode; it must reach CRM without being sent to Botpress. Resume AI and test again. Resolve and start a new chat. Sign out and confirm the CRM inbox requires login.
6. With a valid Runtime token, click **Import previous chats** in the CRM. It follows conversation and message pages and deduplicates by provider message ID. Legacy threads are read-only; existing native sessions cannot receive this custom widget's CRM replies. Confirm the Runtime API actually exposes the Viber conversations before assuming they are imported. If the old bot differs from the new bot, import with its ID and token before changing bot configuration; do not change configuration while live visitor sessions are in use.

## Operational details and limits

- The property server issues an opaque HttpOnly visitor cookie. The CRM authorizes only its matching thread using a SHA-256 hash and verifies the server-to-server key. Botpress authentication is server-only, with signed per-user JWTs. Agent routes use existing CRM authentication and the controlled workspace's Client Care scope.
- Active chat clients poll every three seconds; the CRM list polls every ten seconds. Shared MongoDB storage avoids Vercel WebSocket requirements and extra cron entries. Existing daily operations reconcile a bounded set of recent AI threads. Legacy history import is a manual paginated action, not a native Webchat webhook subscription. Incoming customer messages and human replies are stored immediately; Botpress AI messages are retrieved by polling. A message generated while no customer or staff member is polling may be delayed.
- Imported historical conversations are read-only. Human takeover stops future visitor messages from being forwarded to the Chat API, and AI messages first observed while human-controlled are hidden from the customer. In-flight bot responses are not cancellable and late responses after resume may appear. Human-only messages live in CRM; they are not written into Botpress history, so the bot does not automatically acquire human transcript context on resume.
- The bridge supports text. Other Botpress payload types are preserved server-side but displayed as labels. No file upload, rich buttons, external agent notifications or automatic lead matching in this first implementation. OiK mode audits staff replies and status changes. Verify consent/retention policies and add deployment-level IP/abuse limits before public rollout.
- Failed/uncertain AI delivery is displayed; a provider timeout does not guarantee the request was rejected. Inspect conversation before manually retrying. Provider integrations, credentials, quota and actual live delivery require verification in the user's environment.
