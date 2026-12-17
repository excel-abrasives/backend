# AGENTS.md — backend/

Read the root [`../AGENTS.md`](../AGENTS.md) first, then [`../docs/apps/backend.md`](../docs/apps/backend.md).

## Rules for this folder

- **You own**: the Express API, the single Prisma schema/migrations for `excel_abrasives`, seed data, business rules, PDF/QR, storage helper, email/push, cron endpoints, static serving of the web-portal build + `/pay` + `/media`.
- **You do not own**: any UI (the portal is `../web-portal/`), the public site (`../public-site/`), the mobile app (`../android-app/`), or `../docs/` — report doc changes needed instead of editing them.
- **Contract law**: implement exactly the endpoints, field names, HTTP statuses and error codes in `../docs/api-contract.md`. If something in the contract is wrong or missing, say so in your report with the exact proposed shape. Schema follows `../docs/database.md`.
- **Money** is never a JS float: integer paise or Prisma `Decimal`; round half-up per line; serialise as `"12345.00"` strings.
- **Computed rules at read time**: paid status, ledger balance, dispatch gate — never stored flags. See `../docs/database.md#computed-rules`.
- **Transactions**: PI issue (counter lock + pi_no + audit), revise (snapshot + apply + audit), slug change (+ redirect row), idempotency write (+ entity) — each in one transaction.
- **Audit** every action listed in `../docs/security.md#audit-log`; never expose update/delete on `audit_log`.
- **Permissions server-side on every route** (`products.manage`, `enquiries.manage`, `settings.manage`, `users.manage`, `payments.approve`, `dispatch.mark`, `reports.export`, `proformas.view_all`, `visits.view_all`); ADMIN passes everything. Scope rules for execs: own customers/PIs/visits unless the view-all flag is set.
- **Validation with Zod on every input**; unknown fields rejected; one error handler formats `{ error: { code, message, details? } }`.
- **Uploads**: magic-byte check, size cap, random keys under `STORAGE_DIR` (outside build output), path-traversal safe, served through routes with `nosniff`. Never put uploads in `public/`.
- **No secrets** in code/tests/logs. `.env` gitignored; `.env.example` lists names + placeholders only.
- **Idempotency** on `POST customers, proformas, payments, visits, visits/:id/photos` via `Idempotency-Key` + `idempotency_keys` table.
- **Rate limits + helmet + pino**: see `../docs/security.md` and `../docs/api-contract.md`.
- **Ponytail**: smallest complete implementation; no speculative abstraction; one small test for every non-trivial rule (totals, tax rounding, gate, ledger, numbering concurrency, idempotency).

## Verify before reporting

```bash
npm ci --include=dev
npx tsc --noEmit && npm run lint && npm test && npm run build
# then live: start the API against MySQL and curl every new endpoint
#   happy path + 400 + 401/403 + 409/422 + idempotent replay
```

Report: files changed, exact commands + results, endpoints exercised with request/response snippets, doc changes needed, risks. No "done" without a live call proving the JSON matches the contract.
