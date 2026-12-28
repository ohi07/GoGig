# Persistent GoGig backend — protected test deployment

The previous file-backed installation remains supported for local development. PostgreSQL mode is opt-in with DATABASE_URL and never falls back to local files when PostgreSQL is unavailable. The hosted Node function refuses database operations unless running in Vercel **Preview** with GOGIG_TEST_DEPLOYMENT=1 and DATABASE_URL. Real payments remain disabled on Vercel.

## Provider and free-tier design

Use a dedicated Neon Lakebase PostgreSQL database. New project: PostgreSQL 17, US East (N. Virginia) close to the Vercel iad1 function. See [Neon plans](https://neon.com/docs/introduction/plans) for current limits (the consulted free plan includes 1 GB project database storage and 100 CU-hours per month; plan terms can change). No paid plan or add-on is required for this test. Free-tier budgets may be exhausted; there is no guaranteed unlimited capacity. Compute capped at 0.25 CU on the new project.

The app connects through a pooled TLS endpoint and a dedicated restricted read/write role, not the database owner. Owner credentials are only for schema migration. Keep PostgreSQL connection strings server-side and out of git, client JS, VITE_ variables, public logs, and support tickets. No browser-facing Data API or managed Auth replacement.

## Safe compatibility migration (increment 1)

- `backend/schema.sql`: singleton JSONB snapshot and monotonic revision plus separate BYTEA image table. No data is seeded or imported automatically.
- `backend/db.js`: request-scope snapshot; mutating routes (including legacy GET read-receipt operations) acquire a PostgreSQL row lock inside a transaction. Commit BEFORE returning success; roll back failed or read-only operations. Existing role checks, password hashes, sessions, order state machine, response shape, and APIs are retained.
- `backend/postgres.js`: server-side parameterized queries, 3-connection pool, conservative 8 MiB application-state limit and 100 MiB cumulative image-payload quota. Images and the reference mutation commit atomically. Existing image URLs and responsive variants remain same-origin. Maximum 4 MiB served variant; hosted browser chooses max 2.8 MiB input because base64 increases request size. Public image retention/removal is still pending as in the legal audit.
- `backend/server.js` and `frontend/src/hooks/useLiveRefresh.js`: in PostgreSQL mode authenticate short revision polls every 15 seconds (60 seconds hidden). Unchanged revisions do not trigger a full frontend refresh; local SSE stays unchanged. A revision is a coarse global activity/version counter, not message content; private record access still uses original permissions. This is polling, not a distributed push implementation.
- Optional old local-file-generation Redis cache is bypassed in PostgreSQL mode until cross-instance invalidation is implemented. Do not cache authenticated data.
- `api/dispatch.js`, root `vercel.json`: stateless same-origin function and SPA. The existing `frontend/vercel.json` remains the separate read-only legal review build.

**Important tradeoff:** the compatibility bridge loads the whole data snapshot and serializes writes. It is safe for a small prototype, not a normalized marketplace schema or a throughput claim. Next increment: normalize users/tokens/jobs/proposals/orders/messages/tickets into typed tables with unique constraints and indexes; use SQL cursor pagination and row-level transactions; move media to durable object storage and implement per-user revision/push. The 100 MiB payload quota is not a guarantee against provider storage/compute/egress exhaustion.

## Setup

1. Owner initializes an empty database: set DATABASE_URL_UNPOOLED (owner/direct TLS URL) in an ignored `backend/.env`, run `npm ci --prefix backend`, then `npm run db:migrate --prefix backend`.
2. Grant the application role SELECT/INSERT/UPDATE/DELETE for the two tables; do not make it a schema owner or neon_superuser. Set DATABASE_URL to that restricted pooled TLS connection. Do not expose either URL.
3. Set PAYMENT_MODE=demo; use the existing `npm run admin:setup --prefix backend` securely with your own administrator credentials. Do not seed default passwords.
4. Build and run locally as in README. For Vercel root project configure DATABASE_URL as sensitive **Preview only**, GOGIG_TEST_DEPLOYMENT=1, PAYMENT_MODE=demo and GOGIG_REQUIRE_POLICY_ACK=1 in Preview; keep Preview deployment authentication enabled. Deploy root, not frontend subdirectory.
5. Verify /api/health returns `{"status":"ok","storage":"postgresql"}`; verify unauthorized API reads, account, job, upload, proposal, demo order, messaging, logout. Use fictional test accounts, not real PII.

### Migrating existing local data (only if user has data)

Stop local writes; make separate backups of DB JSON and uploads. Run `npm run db:import --prefix backend` with GOGIG_DB_FILE and GOGIG_UPLOAD_DIR pointing to backup copies. This is a dry run (counts only). Inspect any missing/unsupported images. After confirming an unused destination and backup, append `-- --apply`. The transaction refuses an already-used destination and never merges or deletes local files. Old sessions are revoked, existing password hashes and data IDs preserved. No legacy data has been imported in this task.

## Verification and remaining launch gates

- Original six local API integration tests; optional PostgreSQL API integration test with separate ephemeral schema via `GOGIG_TEST_DATABASE_URL` (never pass production credentials); test two app processes, concurrent duplicate registration and uploads, order/payment/delivery, DM receipt, revision polls and auth/logout from different process and after restart.
- Run `npm run build --prefix frontend`, root hosted build and `git diff --check`.
- Protected deployment must pass live health + API routing before being considered connected. User/operator must approve actual connection and complete screen-reader and Stripe test QA where applicable.
- Production remains intentionally gated: Vercel Hobby is personal/non-commercial. Operator/counsel approval, age/retention/deletion, backup/restore drills, rate limiting and real payments/payouts require separate work. Don't treat a successful demo deployment as a commercial launch. See compliance-audit.md.

## Public showcase and protected Preview separation

Root Vercel builds now run `node scripts/vercel-build.cjs`. Only the explicit `VERCEL_ENV=preview` environment builds the connected marketplace. All other environments build a read-only non-commercial project showcase with clearly fictional, locally filtered examples, no account/payment forms, no API requests and no upstream database connection. The server-side Preview-only guard remains in place, even if a direct API request is made or a production credential is mistakenly configured. The protected test data is not published. The separate frontend-only legal-review build remains unchanged.

The public demo is not a commercial service. Operator and legal review, real-payment provider and payout integration, a permitted commercial hosting plan, abuse controls, retention/erasure and backups are required for actual launch. Do not copy Preview credentials into Production. Use a fresh isolated production database and restricted role for any later authorized launch; the QA data must not be migrated.

Verification: `VERCEL_ENV=production node scripts/vercel-build.cjs`, then `CHROMIUM=/path/to/chromium AXE_JS=/path/to/axe.min.js python tests/showcase_smoke.py`. The nine routes are checked at 320, 375, 768, 1024 and 1440 px; optional axe scan at 1024 px; verifies filtering, empty state, absence of signup/email controls and no API/uploads browser requests or auth token. Rebuild with `VERCEL_ENV=preview` and run the normal API and responsive regression suite separately.
