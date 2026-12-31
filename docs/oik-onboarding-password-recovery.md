# User onboarding and password recovery (OiK controlled mode)

Configure on the CRM Vercel project:
- OIK_SMTP_ENABLED=true
- SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS (server-only values)
- SMTP_FROM (optional; defaults to the configured SMTP user or REPORT_FROM_EMAIL)
- OIK_APP_URL=https://crm-eight-sigma-12.vercel.app (optional if using this default deployment; must be a trusted HTTPS origin).
- Existing JWT_SECRET / CONNECTOR_ENCRYPTION_KEY remain required for encrypted credential mail and MFA.

Administration > Users: select a role and Invite user & send onboarding email. Each role receives its own brief tutorial, secure 24-hour invitation, setup instructions and MFA enrollment guidance. A manual invitation link is available only when immediate email delivery is not confirmed. Existing privileged account rules remain. Choose Resend invitation for an unaccepted invite. Choose **Email password reset** for an established account; the user's sessions are revoked and a 30-minute reset link is emailed only to the registered account. For regular, active accounts, **Generate reset link** creates a 30-minute link without SMTP, and **Reset password** sets a temporary password directly without SMTP. Administrators must verify the account holder and share the temporary credential privately; it is never returned by the API, stored as plaintext, emailed or audited. It expires in 24 hours, invalidates old sessions and links, and must be replaced with a strong private password and MFA before a session is issued. Privileged and invitation-pending accounts retain their established email/invitation rules. Suspended accounts cannot be reset until restored.

Login: use the eye icon to show/hide passwords. Forgot password? requests a single-use link via registered email; the response does not confirm whether an account exists. Existing MFA is required when signing in after recovery. New passwords cannot reuse the existing password or recent password history. Successful recovery revokes all active sessions and sends a notification. Forgotten authenticator recovery is not included.

Messages are queued transactionally with encrypted credential tokens and checked against the current token and active user before SMTP delivery. An immediate bounded delivery attempt is made for each credential email; unsuccessful deliveries are visible in the existing Email delivery queue and can be retried before expiry. The daily worker is a fallback, not a guarantee that a 30-minute recovery link is sent in time. Request a new link if expired. SMTP acceptance is not proof of inbox delivery. Password recovery has account/IP throttling and a common response floor.

Testing: invite a test user for each role, verify email content and MFA enrollment, reset an established user's password, verify the old password/session is rejected and the existing MFA code is still required. Test expired and reused links, inactive users, unauthorized administrator actions, unknown emails, and SMTP failure. Use separate test accounts; no live email credentials are needed for unit tests.
