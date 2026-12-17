# Native Desk inbox

In Conversations, choose **Botpress Desk**. Unlike Website Conversations, this tab works directly with the configured Desk workspace and does not require a Runtime conversation to have a ticketId. It does not merge records or change the existing website widget.

- The list and activities refresh every 45 seconds while the tab is visible. This is a live server-side Desk view, not an unattended background database import. All tickets visible to the configured Desk token can appear, across channels and bots in that workspace. Access is limited by the existing CRM Conversations / full Client Care permission.
- The connector uses documented Desk MCP discovery and accepts only the advertised exact tickets_list and ticketActivities_list read tools and supported input schema. Unknown response shapes, required fields and pagination are reported rather than guessed. If ticket listing is not available, paste an exact ticket ID to use the documented tickets.get read. If activity reading is not advertised, use Desk itself to inspect the transcript. No unverified message content or arbitrary tool invocation is exposed.
- The existing server-side Desk ID and token are reused. Reply and handoff modes, advertised reply tool and CRM-user-to-Desk-member mapping remain required. Test mode limits mutation to admin/manager. The provider must confirm the ticket is assigned to the mapped human member and not closed before sending. If it is available for takeover, assign it to yourself first. Agents cannot impersonate another mapped Desk member through the browser.
- Select a known test ticket, check its history, assign it (if needed), confirm destination, send a unique test reply, verify the visitor widget, then close only if appropriate. Closing a ticket is not proof of returning control to AI; verify a fresh visitor message.
- Each mutation uses a persistent request ID and ticket-specific lease. CRM stores a digest and outcome for idempotency and audit without copying the reply body into the operation ledger. OiK audit is also retained. No automatic retries of uncertain mutations.

Provider documentation: https://botpress.botpress.support/desk/articles/developers/desk-api-authentication

The new route does not require additional environment variables. Existing modes and member mapping must be configured. Live tool response formats and API delivery must be verified in the configured workspace before changing test mode to live.
