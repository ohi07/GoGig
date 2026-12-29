<div align="center">
  <img src="frontend/src/assets/logo.png" alt="GoGig logo" width="104" height="104">
  <h1>GoGig</h1>
  <p><strong>Find work. Hire talent. Build connections.</strong></p>
  <p>A freelance marketplace and professional community for independent talent and clients.</p>
  <p>
    <a href="https://gogig-marketplace.vercel.app/">Explore GoGig</a> ·
    <a href="#features">Features</a> ·
    <a href="#getting-started">Getting started</a> ·
    <a href="#contributing">Contributing</a>
  </p>
</div>

## Overview

GoGig brings freelance services, project-based hiring, and professional networking into one platform. Freelancers can showcase their skills and publish services, clients can discover talent and post projects, and both can communicate and manage their work through a shared marketplace.

[**Try the public alpha**](https://gogig-marketplace.vercel.app/) — a non-commercial test environment with fictional accounts and simulated payments.

## Features

| Marketplace | Community & operations |
| --- | --- |
| Freelancer service listings and client requests | Professional profiles and categorised discussion forum |
| Job postings, proposals and offer acceptance | Discussion topics, replies, reactions and direct messaging |
| Orders, delivery tracking and completion | Inbox and notifications |
| Simulated checkout and receipts | Categorized support tickets |
| Search, filtering and paginated listings | Dedicated admin, forum moderation and support workspaces |

The application also includes responsive layouts, light and dark themes, role-based access control, hashed passwords, self-service account-type switching, optional email-code verification, optimized image uploads, and policy and privacy disclosures.

## Technology

| Layer | Stack |
| --- | --- |
| Frontend | React, Vite, React Router, Tailwind CSS |
| Backend | Node.js, REST API |
| Database | PostgreSQL (Neon); local JSON storage for development |
| Performance | Optional Redis caching, responsive WebP images, Brotli / gzip compression |
| Deployment | Vercel |

## Getting started

**Requirements:** Node.js 24 (recommended) or Node.js 22.12+ and npm.

```bash
git clone https://github.com/ohi07/GoGig.git
cd GoGig
npm ci --prefix backend
npm ci --prefix frontend
npm run build --prefix frontend
npm start --prefix backend
```

Open [http://localhost:5000](http://localhost:5000).

For frontend development with hot reload, run the backend and then start Vite in a separate terminal:

```bash
npm run dev --prefix frontend
```

Open [http://localhost:5173](http://localhost:5173).

### Configuration

Copy `backend/.env.example` to `backend/.env` to customize your local configuration. Demo mode and local storage work without external credentials.

| Variable | Purpose |
| --- | --- |
| `PORT` | API server port (default: 5000) |
| `PAYMENT_MODE` | `demo` by default; optional local Stripe test checkout |
| `DATABASE_URL` | Optional PostgreSQL connection |
| `REDIS_URL` | Optional public-listing cache |

For PostgreSQL initialization, deployment settings, and staff account setup, see the [deployment guide](docs/public-test-marketplace.md) and [database documentation](docs/postgres-backend.md). For email verification and forum configuration, see the [account and forum guide](docs/verified-accounts-and-forum.md). Real-email registration is disabled in the public alpha until a verified transactional sender and reviewed contact details are configured. Keep credentials in environment variables and never commit them.

### Tests

```bash
npm test --prefix backend
npm run build --prefix frontend
```

See [performance and UI verification](docs/performance-ui-audit.md) for responsive and accessibility checks, and the [compliance review](docs/compliance-audit.md) for launch requirements.

## Roadmap

- [x] Freelance service catalog and project hiring
- [x] Private service requests, proposals, orders, and delivery
- [x] Professional profiles, discussion forum, messaging, and support
- [x] Safe client/freelancer account-type switching
- [x] Optional email-code verification (requires sender configuration)
- [x] Staff administration and moderation
- [x] Persistent PostgreSQL-backed public alpha
- [ ] Enable verified real-email registration after provider setup and operational review
- [ ] Professional connections and following
- [ ] Service packages, portfolios, and richer discovery
- [ ] End-to-end hosted workflow tests and scalability improvements
- [ ] Commercial payment, refund, and dispute workflows after legal and operational review

## Contributing

Contributions are welcome. Explore [open issues](https://github.com/ohi07/GoGig/issues), report reproducible bugs, or propose improvements with a pull request.

1. Fork the repository and create a focused feature or fix branch.
2. Make your changes, following the existing API and interface conventions.
3. Run the backend tests and frontend build.
4. Open a pull request explaining the change, with screenshots for UI updates.

Please do not include personal information, passwords, API keys, or database credentials in issues or pull requests. For security vulnerabilities, use a private reporting channel if available.

---

**Release status:** Public alpha. GoGig is under active development; real-money transactions are not enabled, and commercial launch remains subject to operational and legal review.
