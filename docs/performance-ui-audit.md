# GoGig performance and UI/UX audit

Base: `36ab3c1a84d808b3a557644cb650b79cdab3f4fa`. This is a Node HTTP server, React/Vite/Tailwind frontend and single-process JSON database. No ORM, SQL queries, CDN or external web fonts are configured in the inspected repository. Findings below are code-inspection findings unless marked as measured. No production DB, Stripe credentials or deployment were used.

## Findings and remedies

| Location | Finding | Remedy |
|---|---|---|
| `backend/db.js`, `backend/server.js` authentication and handlers | Auth and handler repeatedly read/parse the same JSON file; all API work is serialized | AsyncLocalStorage snapshot **only within the serialized request**. No cross-request private-data cache; retain existing serialized writes and atomic rename. Anonymous jobs get optional Redis cache. |
| `frontend/src/pages/Explore.jsx`, `PostDetail.jsx`, `Dashboard.jsx`, `GigDetail.jsx` | 1 list/detail request + up to N sequential per-user profile requests (unique authors, commenters, assigned workers, bidders) | Bounded `GET /api/user-profiles?id=…` batches, using same public summary projection. No emails, passwords or detailed profile fields returned. |
| `backend/server.js`, GET /api/proposals | Repeated `jobs.find`, `users.find` per proposal and `jobIds.includes` for filtering | Maps and Set; original response and audience unchanged. |
| `backend/server.js`, GET /api/users/:id/reviews | Per-review reviewer linear search | Build users-by-ID map once. |
| `backend/server.js`, GET /api/dm/conversations | Per-conversation user linear search | Map once; null-prototype conversation accumulator. |
| `backend/server.js`, GET /api/tickets/:id/messages | Per-message sender linear search | Map once; preserve staff anonymity and access checks. |
| `backend/orders.js`, GET /api/orders | Two per-order user linear searches | Map once per list; preserve order projection, checkout and authorization. |
| `frontend/src/components/Navbar.jsx` | Separate unread notification/DM polling every 8s; repeated file reads | Identified; preserved polling cadence and endpoints in this change because not all notification-producing writes publish events. Candidate combined-count endpoint for later profiling. Badges have reserved space and capped visible label. |
| `backend/server.js`, `backend/orders.js` | All collection responses originally unbounded | Add opt-in bounded cursors and maintain legacy JSON shapes. Details below. |
| `frontend/src/pages/Explore.jsx`, `Home.jsx` | Entire open jobs loaded; frontend-only search; Home reverses/slices all | Server search, 300 ms debounce with AbortController, cursor Load more for jobs and posts; Home six newest jobs only. |
| `backend/server.js` saveImage; `frontend/src/components/GigCard.jsx`, `Explore.jsx`, `PostDetail.jsx`, `Profile.jsx`, `Inbox.jsx`, `GigDetail.jsx`, `Home.jsx` | Original-size uploads and images lacking lazy loading or reserved box | WebP variants, loading/decoding hints and fixed image boxes; hero eager with responsive static sources, new compact logo. Original uploads still work. |
| `frontend/src/pages/{Home,Explore,Inbox,Dashboard,Admin,GigDetail,Profile,Chat,Dm,Orders,PostDetail,Notifications,Tickets}.jsx` | Loading-only text and several no-action empty lists | Skeleton components and context-specific next steps. Existing admin “no flagged items” messages are intentional success states, not prompts to create moderation work. |
| `frontend/src/pages/Explore.jsx`, `PostDetail.jsx` | Reaction toggle waits for server; failures silent | Optimistic heart on posts/comments, per-item in-flight locks, reconcile server results, rollback and accessible error. Financial, moderation and permission mutations stay server-confirmed. |
| `frontend/src/components/Navbar.jsx`, `frontend/src/styles/index.css` | Header and controls crowd small viewports; image intrinsic layout and badges may shift | Responsive navigation, width/height/aspect and text wrapping, reserved badge positioning, reduced-motion styles. Auth-state header reflow and real-world CLS still need measurement. No ad/embed code found. |
| `frontend/src/App.jsx` | All secondary pages imported into initial bundle | Route-level lazy loading with skeleton fallback; same paths. |
| `backend/server.js`, post DELETE | Existing reason parsing referenced undefined parsedUrl | Parse request URL locally; covered by authorized and unauthorized deletion test. |

No SQL/ORM N+1 queries were present. The above are analogous repeated filesystem/HTTP reads and repeated linear scans. No production query latency ranking is claimed.

## API pagination and search

All standalone GET collection responses support `?limit=25&cursor=ITEM_ID` (maximum 100); `X-Next-Cursor` is omitted at end. The response remains an array. A missing/deleted cursor returns HTTP 400; clients should refresh. Conversation cursors use otherId. Authorization and filtering happen before pagination. `limit` must be a positive integer; oversized values are clamped.

- `/api/jobs`, `/api/jobs/:id/proposals`, `/api/jobs/:id/reviews`, `/api/proposals`
- `/api/admin/users`, `/api/admin/jobs`, `/api/admin/proposals`
- `/api/users/:id/reviews`, `/api/posts`, `/api/jobs/:jobId/messages`
- `/api/dm/:otherId/messages`, `/api/dm/conversations`, `/api/notifications`
- `/api/tickets`, `/api/tickets/:id/messages`, `/api/orders`, `/api/user-profiles` (max 100 requested IDs)
- Nested collections in `/api/jobs/:id`, `/api/admin/jobs/:id`, `/api/admin/flagged`, `/api/posts/:id` support `proposals_limit`, `jobs_limit`, or `comments_limit` and corresponding `*_cursor` plus `X-Next-Cursor-FIELD`.
- `/api/jobs?q=…&sort=newest&limit=6` filters title/description case-insensitively after applying visibility rules; newest reverses existing insertion order.

**Compatibility decision:** No-parameter requests keep the historic unbounded shape and behavior. The maintained frontend opts into bounded transport, with actual Load more on Explore, limited Home, and full traversal for other views that need complete history/ownership checks. This avoids silently hiding older data in existing integrations but does not impose a global hard maximum on legacy callers, nor virtualize every list. Cursor ordering uses the existing array/sort order, not a database transaction snapshot. For large production datasets explicitly version a mandatory pagination contract and migrate to indexed storage.

## Deployment and configuration

| Area | Configuration / behavior |
|---|---|
| Redis | Optional `REDIS_URL=redis://…` in backend environment; keep unset for no Redis dependency at runtime beyond installed package. Distinct `GOGIG_CACHE_NAMESPACE` for each deployment sharing Redis. Use trusted Redis with network protection/auth/TLS as appropriate. Key `gogig:v1:<namespace+db-path hash>:public-jobs:<inode>-<mtimeNs>-<size>`, TTL 30 seconds, max cached payload 1 MiB. Every existing atomic DB write changes generation, immediately invalidating old keys logically; old keys expire automatically. Authenticated data, payments, messages, tickets, profiles and moderation results are never cached. On connection failure or timeout, read JSON normally. No Redis server was available here; offline fallback tested, cache hit and real Redis write/invalidation integration need staging confirmation. |
| Compression | Built-in Node zlib negotiates Brotli or gzip for eligible HTML/CSS/JS/JSON above 1 KiB, Vary: Accept-Encoding; identity fallback. Auth, payment/order paths, uploads and SSE excluded. A production reverse proxy must avoid double compressing and preserve streaming/no-store behavior. |
| Images | Backend sharp decodes new static PNG/JPEG/WebP uploads (5 MiB source / 40MP safety cap), retains orientation, creates small/medium/large WebP variants with max bounding size 320/640/1280 and no enlargement. Original filename field stays a string URL; old URLs, existing files, and animated uploads preserved; old assets are not bulk rewritten. Generated variants have immutable cache headers; frontend selects variants by viewport, fixed thumbnails select small. Keep uploads directory persistent on deployment and back up before migrating any old content. Hero sizes 480/800/1100 wide; logo 160 square. |
| Database | Still requires exactly one API process; Redis is not a database migration or multi-writer lock. For higher traffic migrate JSON file to transactional database and benchmark. |
| Build | Node 22.12+ / 24 LTS per README; run npm ci for both packages and build frontend. Sharp requires supported native binaries/platform. |

## Verification commands

```sh
npm ci --prefix backend
npm ci --prefix frontend
npm test --prefix backend
npm run build --prefix frontend
# Optional Python Playwright + installed Chromium (or set CHROMIUM path)
python tests/responsive_smoke.py
```

Backend test suite covers old array compatibility, cursor limits/advance/invalid input, search and permissions, Brotli/gzip/identity, image conversion, Redis unavailable fallback, profile data minimization, auth/logout, actual demo order lifecycle and private ticket access, optimistic API reaction toggles, and deletion permissions. Stripe test-mode checkout/webhook integration requires test credentials/staging and is not claimed verified.

Measured Vite production build: baseline single JS 266.00 kB / 76.02 kB gzip; after splitting initial index + preloaded AuthContext 199.33 kB / 68.44 kB gzip (approx. 25% uncompressed / 10% gzip reduction); route chunks fetched as needed. CSS 17.27 -> 18.72 kB raw, includes responsive and skeleton styles. Logo 28.02 kB PNG -> about 2.4 kB WebP. These are build/asset sizes, not live latency or Lighthouse scores.

## Responsive QA

Test fixture creates separate client, freelancer, admin identities, a bid/order, DM, post, ticket, images and 27 open jobs. Chromium checks 320, 375, 768, 1024, 1440 px with reduced motion; script checks horizontal overflow, browser exceptions and loading completion. First run found six overflows: GigDetail and CreateGig at 320 and 375, Chat and Dm at 320. Currency controls now stack below 640px; chat composer flex inputs and message bubbles can shrink. All other route-width pairs initially passed.

Final rerun: **100/100 route/viewport checks passed**, no horizontal overflow beyond 1px tolerance, no browser page exceptions or unfinished skeletons. Interactive checks also passed: load more reaches final item, typing “dashboard” produces one effective search request, and simulated HTTP 500 rolls back the optimistic heart and surfaces an error.

| Page / identity | 320 | 375 | 768 | 1024 | 1440 | Findings/fix |
|---|---|---|---|---|---|---|
| Home / guest | Pass | Pass | Pass | Pass | Pass | Hero search and image sizing |
| Login / guest | Pass | Pass | Pass | Pass | Pass | Form fit |
| Signup / guest | Pass | Pass | Pass | Pass | Pass | Form fit |
| Explore / guest | Pass | Pass | Pass | Pass | Pass | Search wraps, reserved media, paged lists |
| Gigs alias / guest | Pass | Pass | Pass | Pass | Pass | Same Explore component |
| Gig detail / freelancer | Pass | Pass | Pass | Pass | Pass | Fixed currency/price overflow at 320/375 |
| Create gig / client | Pass | Pass | Pass | Pass | Pass | Fixed currency/price overflow at 320/375 |
| Dashboard / client | Pass | Pass | Pass | Pass | Pass | Wrap long rows |
| Dashboard / freelancer | Pass | Pass | Pass | Pass | Pass | Wrap long rows |
| Job chat / client | Pass | Pass | Pass | Pass | Pass | Fixed 320px composer overflow |
| DM / client | Pass | Pass | Pass | Pass | Pass | Fixed 320px composer overflow |
| Profile / client | Pass | Pass | Pass | Pass | Pass | Responsive image and text sizing |
| Post detail / client | Pass | Pass | Pass | Pass | Pass | Media box and comment states |
| Admin / admin | Pass | Pass | Pass | Pass | Pass | Wrap moderation rows |
| Inbox / client | Pass | Pass | Pass | Pass | Pass | Constrained rows and avatars |
| Notifications / freelancer | Pass | Pass | Pass | Pass | Pass | Wrapping text |
| Orders / client | Pass | Pass | Pass | Pass | Pass | Responsive rows |
| Order detail / client | Pass | Pass | Pass | Pass | Pass | Responsive layout; demo API flow verified separately |
| Tickets / client | Pass | Pass | Pass | Pass | Pass | Form and list fit |
| Ticket detail / client | Pass | Pass | Pass | Pass | Pass | Thread and controls fit |

The test is a browser smoke test, not full visual inspection or a WCAG conformance audit.

## Remaining manual QA and limitations

- Real Redis cache hit/expiration, staging invalidation, memory usage and load profiling; use separate namespace and private trusted service.
- End-to-end Stripe test-mode checkout/webhook with signed events. No new payment contract or provider flow was added.
- Real-user CLS and LCP measurement (slow network, auth restore, image loading, theme change). Skeletons are layout approximations, not pixel-matched for all details; responsive checks measure overflow, not CLS.
- Safari/Firefox/physical touch-device testing, keyboard/screen-reader walkthrough, dark/night theme visual review, very long content and mixed image formats at production scale.
- Live concurrent SSE thread/history paging under writes, cursor expiry recovery, large-list rendering and load testing; no claim of guaranteed stable snapshots across more than one page.
- Chat/DM reaction buttons, payment, support, account and moderation actions intentionally remain server-confirmed; do not optimistically display success for payment/security changes.
- Verify deployment before merging. No production data or settings modified.
