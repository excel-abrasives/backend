# Backend — Excel Abrasives API

Express 5 + TypeScript + Prisma + MySQL 8. The **single API and data owner** for the whole product: every table lives here, every rule (PI numbering, totals, payments/approvals, dispatch gate, ledger, visits, audit) is enforced here.

**Status:** M0 hardening + **M1 complete** — public-site API (`/api/v1/public/*`, enquiry intake) **and** admin API: catalogue CRUD (products + variants/spec sub-resources, categories, industries, pages, redirects), image uploads + `/media/<key>` serving via a swappable storage service (`src/services/storage.ts`, local-disk adapter), sales-side `GET /products`, admin enquiries list/detail/status, settings GET/PATCH, users manage (temp passwords, last-admin/self guards, session revocation), audit logging and permissions. Next: M2 sales endpoints (customers, proformas, payments), SPA static serving + `/pay`.

## Scope in one line

`/api/v1/*` for the web portal, public site and Android app; serves the built web portal (`/` + `/pay/<token>` SPA routes) and public `/media/*`; generates PI PDFs and UPI QR codes; stores uploads on Hostinger disk (`storage/`); sends email (Resend) and push (FCM); exposes `POST /api/v1/cron/*` for scheduled work.

## Read first

1. [`../AGENTS.md`](../AGENTS.md) — master rules
2. [`../docs/apps/backend.md`](../docs/apps/backend.md) — this app's brief (scope, layout, rules, acceptance, verification)
3. [`../docs/architecture.md`](../docs/architecture.md) — how the apps fit together
4. [`../docs/database.md`](../docs/database.md) · [`../docs/api-contract.md`](../docs/api-contract.md) · [`../docs/flows.md`](../docs/flows.md) · [`../docs/security.md`](../docs/security.md) · [`../docs/hosting.md`](../docs/hosting.md)

## Run locally

```bash
npm ci --include=dev        # NODE_ENV=production is exported on this machine
npm run db:up               # MySQL 8 in Docker on host port 3307 (wait until healthy)
cp .env.example .env.local  # fill local values (DATABASE_URL ... :3307/excel_abrasives,
                            # TEST_DATABASE_URL ... :3307/excel_abrasives_test, secrets, SEED_ADMIN_*)
npm run prisma:migrate      # apply migrations (prisma migrate dev)
npm run prisma:seed         # idempotent: catalogue + settings + ADMIN from SEED_ADMIN_*
npm run dev                 # tsx watch :4000
curl -s http://localhost:4000/api/v1/health
```

Tests run against `excel_abrasives_test` via `TEST_DATABASE_URL` (the guard refuses a non-local host or a DB name not ending in `_test`, and `resetDb` truncates every table — never point it at dev/prod):

```bash
npx tsc --noEmit && npm run lint && npm test && npm run build
```

Seed modes: `npm run prisma:seed` is create-missing-only (settings keys inserted if absent, catalogue imported only when `products` is empty, ADMIN created if missing). Re-run with `npm run prisma:seed -- --force` to overwrite settings, re-import the catalogue and reset the ADMIN password/flags.

Production hardening in place: pino request-log redaction (cookie/authorization/proxy-authorization/x-cron-secret/set-cookie), contract-shaped rate limits (portal/app login per IP + per account, refresh, global `/api/v1` baseline; in-memory store), atomic refresh-token rotation with reuse-chain revocation, 72-byte password cap, `SESSION_SECRET` HMAC token hashing, CSRF tightening, Prisma/body-parser error mapping (incl. `413 PAYLOAD_TOO_LARGE`), `TRUST_PROXY` config, graceful shutdown + HTTP timeouts, and a test-DB safety guard. `.env.local` / `.env` are gitignored; never commit real secrets.

Migrations: Prisma writes `utf8mb4_unicode_ci` into generated migrations — replace the `COLLATE` clause with `utf8mb4_0900_ai_ci` before applying (the initial migration is already corrected). `npm run dev` forces `NODE_ENV=development` (the shell exports `NODE_ENV=production`).

## Ownership

Reads/writes MySQL `excel_abrasives` (only app allowed to). Serves the web portal build from `../web-portal/dist` (copied in at deploy). Never contains UI code.

Deploy target: `sales.excelabrasive.com` (Hostinger Node web app) — see [`../docs/hosting.md`](../docs/hosting.md).
