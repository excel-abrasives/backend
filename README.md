# Backend — Excel Abrasives API

Express 5 + TypeScript + Prisma + MySQL 8. The **single API and data owner** for the whole product: every table lives here, every rule (PI numbering, totals, payments/approvals, dispatch gate, ledger, visits, audit) is enforced here.

**Status:** **M0–M4 complete** — full API implemented and hardened: public-site API (`/api/v1/public/*`, enquiry intake, `/public/pay/<token>` + PI data for client-rendered PDFs), admin API (catalogue, uploads + `/media/<key>`, enquiries, settings, users), sales API (customers, proformas draft/issue/revise/cancel, shares, payments approve/reject, dispatch gate, ledger, visits + photos, notifications/FCM, dashboard, audit-log, CSV exports, cron), SPA static serving + `/pay/<token>`, and M4 production hardening (security review fixes, smoke scripts, backup/restore, audit gate in CI). Tests: 28 files / 322 tests. Next: Android app (separate repo), then Hostinger deploy + live smoke.

## Scope in one line

`/api/v1/*` for the web portal, public site and Android app; serves the built web portal (`/` + `/pay/<token>` SPA routes) and public `/media/*`; generates UPI QR codes (PI PDFs are rendered on the client device — D-45); stores uploads on Hostinger disk (`storage/`); sends email (Resend) and push (FCM); exposes `POST /api/v1/cron/*` for scheduled work.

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

Production hardening in place (M0–M4): pino request-log redaction (cookie/authorization/proxy-authorization/x-cron-secret/set-cookie) + share-token URL masking, contract-shaped rate limits (portal/app login per IP + per account, refresh, global `/api/v1` baseline, public pay/claims/enquiries, uploads per user incl. visit photos, change-password, cron; in-memory store), atomic refresh-token rotation with reuse-chain revocation, 72-byte password cap, `SESSION_SECRET` HMAC token hashing, CSRF tightening, Prisma/body-parser error mapping (incl. `413 PAYLOAD_TOO_LARGE`, `P2000`/`P2020` → 400), free-text length caps, proforma state-transition row locks, CSV formula-injection neutralisation, `TRUST_PROXY` config (with `true` rejected in production), Helmet CSP allowing Turnstile (`challenges.cloudflare.com`) while keeping `script-src` free of `unsafe-inline`, `Cache-Control: no-store` by default on `/api/v1`, graceful shutdown + HTTP timeouts, and a test-DB safety guard. `.env.local` / `.env` are gitignored; never commit real secrets.

Production scripts:
```bash
npm run smoke                 # full API smoke against a running local/staging server (needs SMOKE_ALLOW_DB_CLEANUP=1 + SMOKE_ADMIN_EMAIL/PASSWORD)
npm run smoke:deploy -- https://sales.excelabrasive.com   # read-only deploy smoke (health, public API, headers, CSP, 404s, SPA fallback)
npm run db:backup             # mysqldump → gzip into BACKUP_DIR (outside repo/web root), prunes RETENTION_DAYS (default 14)
npm run db:restore -- <dump.sql.gz> <TARGET_DATABASE_URL> # restores into a *_test / *_restore DB unless --force
```
See [`../docs/handover.md`](../docs/handover.md) for the deploy, cron, backup/restore and incident runbook.

Migrations: Prisma writes `utf8mb4_unicode_ci` into generated migrations — replace the `COLLATE` clause with `utf8mb4_0900_ai_ci` before applying (the initial migration is already corrected). `npm run dev` forces `NODE_ENV=development` (the shell exports `NODE_ENV=production`).

## Ownership

Reads/writes MySQL `excel_abrasives` (only app allowed to). Serves the web portal build from `../web-portal/dist` (copied in at deploy). Never contains UI code.

Deploy target: `sales.excelabrasive.com` (Hostinger Node web app) — see [`../docs/hosting.md`](../docs/hosting.md).
