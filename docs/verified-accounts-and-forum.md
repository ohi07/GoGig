# Verified accounts and forum

GoGig supports an opt-in transactional email verification flow. The existing public non-commercial test remains fictional-only until a verified sender and privacy/support contacts are configured. No credentials are bundled in the app.

## Enable real-email signup

1. Verify an owned sending domain with Resend. Create a sending-only API key restricted to that domain.
2. Review the draft privacy notice and applicable requirements with qualified counsel. Confirm a privacy contact and operational support contact. Registration accepts only email as real contact data; marketplace content remains fictional test content.
3. In Vercel Project Settings → Environment Variables, set the following for the intended environment only:
   - `RESEND_API_KEY` (Sensitive)
   - `GOGIG_VERIFICATION_SECRET` (Sensitive; generate 32+ random bytes)
   - `GOGIG_EMAIL_FROM` (verified sender address)
   - `GOGIG_SUPPORT_EMAIL`, `GOGIG_PRIVACY_EMAIL` (real operator-controlled contacts)
   - `GOGIG_EMAIL_VERIFICATION=1` (only after all setup and review)
4. Redeploy and test delivery to an operator-controlled real inbox. Verify an email, check that signup cannot be completed without the correct code, and review failure and resend behavior.

The API uses Resend's HTTPS endpoint. It checks required configuration and fails closed if unavailable. New verified signups are issued a six-digit random code, valid for 10 minutes, limited to five guesses. The stored code is HMAC-protected with a server-only secret. Each send uses a random challenge ID; resending replaces it. Requests are throttled across the database with a one-minute cooldown, four sends/hour per email, eight/hour per source, 20/hour globally, 80/day globally and a maximum of 100 pending registrations. Codes, keys and unverified credentials are never returned or logged. Pending records and rate-limit data are pruned on subsequent verification requests and ordinary successful database writes. Review scheduled deletion and backups before enabling real data.

Existing test accounts are retained and remain labelled unverified. No real payment is enabled. Email verification proves access to an inbox, not identity or qualifications.

## Account type

Authenticated users can change between client and freelancer in Account settings after confirming their password. Staff cannot self-change roles. Active jobs, orders, pending proposals or requests and active service gigs block switching. Users can explicitly close unassigned jobs, withdraw outstanding proposals, pause gigs and cancel/decline pending service requests. No assigned or paid order is altered. Existing orders remain accessible by ownership.

## Forum

`/forum` and the existing `/community` route share the forum. Posts have optional titles and categories, server-side search and sorting, visible reply counts, pagination, and existing reactions/reporting. Older posts fall under General. Staff moderation continues to apply to both titles and body content; flagged replies are excluded from public reply counts. Existing post and comment URLs remain valid. The staff-only /staff/forum queue supports reviewing and hiding/restoring reported discussions and replies.
