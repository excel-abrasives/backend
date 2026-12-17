# Backend — Excel Abrasives API

Express 5 + TypeScript + Prisma + MySQL 8. The **single API and data owner** for the whole product: every table lives here, every rule (PI numbering, totals, payments/approvals, dispatch gate, ledger, visits, audit) is enforced here.

**Status:** folder only — no code yet. Build from the docs, starting at [`../docs/apps/backend.md`](../docs/apps/backend.md) § Milestones.

## Scope in one line

`/api/v1/*` for the web portal, public site and Android app; serves the built web portal (`/` + `/pay/<token>` SPA routes) and public `/media/*`; generates PI PDFs and UPI QR codes; stores uploads on Hostinger disk (`storage/`); sends email (Resend) and push (FCM); exposes `POST /api/v1/cron/*` for scheduled work.

## Read first

1. [`../AGENTS.md`](../AGENTS.md) — master rules
2. [`../docs/apps/backend.md`](../docs/apps/backend.md) — this app's brief (scope, layout, rules, acceptance, verification)
3. [`../docs/architecture.md`](../docs/architecture.md) — how the apps fit together
4. [`../docs/database.md`](../docs/database.md) · [`../docs/api-contract.md`](../docs/api-contract.md) · [`../docs/flows.md`](../docs/flows.md) · [`../docs/security.md`](../docs/security.md) · [`../docs/hosting.md`](../docs/hosting.md)

## Run (once implemented)

```bash
npm ci --include=dev        # NODE_ENV=production is exported on this machine
cp .env.example .env.local  # fill local values
npm run dev                 # :4000
curl -s http://localhost:4000/api/v1/health
```

## Ownership

Reads/writes MySQL `excel_abrasives` (only app allowed to). Serves the web portal build from `../web-portal/dist` (copied in at deploy). Never contains UI code.

Deploy target: `sales.excelabrasive.com` (Hostinger Node web app) — see [`../docs/hosting.md`](../docs/hosting.md).
