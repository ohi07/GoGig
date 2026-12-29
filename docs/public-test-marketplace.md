# Connected GoGig public test

This is a non-commercial public test, not legal approval or a commercial launch.
Use fictional names and addresses under @example.test while verification is disabled. Demo payments only. See [verified accounts and forum](verified-accounts-and-forum.md) for opt-in email delivery setup; do not enable real-email collection before operator and privacy review.
No live payment processing, payouts, real employment offers or guarantees.
The production database is isolated from Preview; use a separate non-owner
runtime role granted only table read/write privileges, not schema creation.
Configure DATABASE_URL as a sensitive Production-only environment variable,
GOGIG_PUBLIC_TEST=1, GOGIG_REQUIRE_POLICY_ACK=1 and PAYMENT_MODE=demo.
Without those flags and PostgreSQL, hosted production API remains disabled.

## Workflows and verification
- /jobs: open projects and proposal/acceptance workflow; legacy /gigs and
  /explore routes remain compatible.
- /services: freelancers create or pause service listings; clients request
  services. Search debounced 300 ms, paginated and aborted when stale.
- /service-requests: participant-only request instructions and acceptance,
  cancellation or rejection. Acceptance atomically creates the existing job,
  proposal and order; it does not expose a private request as a public job.
- /forum and /community: searchable categorized forum; existing profiles, posts, reactions, comments,
  messages, inbox and notifications retained.
- /staff/admin, /staff/moderation, /staff/services, /staff/forum, /staff/tickets:
  role-gated staff workspace; category queue and hide/restore service listings.
  API authorization remains the authority; no public staff credential.
- /tickets: categorized general, account, job, service, order, demo payment,
  abuse/report, privacy and technical issues (legacy default general).

The public test has a 100-account ceiling and existing bounded database/image
storage. There is no default admin credential: the operator must create a
private administrator using the existing admin:setup CLI with secure secret
handling; a moderator is then assigned by an authorized administrator.
Do not share staff passwords or production database URLs in source or chat.
Review retention, deletion/export, spam/abuse controls and hosting quotas
before opening to larger audiences; migrate snapshot storage to normalized
relational tables before meaningful scale. Legal entity, applicable laws,
support contact, IP provenance, age/eligibility and commercial policies require
operator and qualified counsel review. Test users must not submit actual PII other than a verified sign-in email when opt-in verification is configured.
