# Find a Viber conversation by Desk ticket

1. Start an escalated conversation in the existing property widget and confirm that a new ticket appears in the configured Botpress Desk workspace.
2. Copy the exact `tkt_...` ID or Desk ticket URL. Sign in to the CRM as an administrator or manager and open Conversations.
3. In the Desk connector, use Find conversation, then Continue search as needed. The CRM verifies the ticket using the existing Desk connector and reads bounded batches of edge conversations using the existing Runtime API.
4. If an exact match is returned, refresh recent messages, confirm the test transcript and verify the Desk ticket before using the existing reply or handoff controls.

An exact ticket ID returned by the direct Runtime conversation read is mandatory. A list hint, customer name, message text or a ticket existing in Desk is not proof of linkage. If no direct read exposes the ticket ID, reply within Desk; use Check Desk handoff to obtain the Runtime conversation ID and field status (not secrets) for further investigation with Botpress. A no-match result does not prove the ticket is unrelated. The lookup does not send messages, assign agents, close tickets, or suspend the AI. No new environment variables or changes to the property widget are needed.
