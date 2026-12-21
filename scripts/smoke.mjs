#!/usr/bin/env node
// Local/staging full-API smoke test. Exercises the HTTP API and uses Prisma only
// to clean up its own probe rows/files and restore pi_counters.
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to run smoke test with NODE_ENV=production");
  process.exit(1);
}
if (process.env.SMOKE_ALLOW_DB_CLEANUP !== "1") {
  console.error("Refusing to run smoke test unless SMOKE_ALLOW_DB_CLEANUP=1");
  process.exit(1);
}

for (const file of [".env.local", ".env"]) {
  const p = path.resolve(process.cwd(), file);
  if (fs.existsSync(p)) {
    try {
      process.loadEnvFile(p);
    } catch {
      // ignore malformed env file; required vars are checked below
    }
  }
}
if (process.env.NODE_ENV === "production") {
  console.error("Refusing to run smoke test with NODE_ENV=production");
  process.exit(1);
}

const ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD;
if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error("SMOKE_ADMIN_EMAIL and SMOKE_ADMIN_PASSWORD are required");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is required for probe cleanup");
  process.exit(1);
}

const baseUrl = (process.env.SMOKE_BASE_URL || "http://localhost:4000").replace(/\/+$/, "");
const isLocalBase = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(baseUrl);
const origin =
  process.env.SMOKE_ORIGIN ||
  (isLocalBase ? process.env.APP_ORIGIN || new URL(baseUrl).origin : new URL(baseUrl).origin);

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const runStartedAt = new Date();
const idempotencyPrefix = `smoke-${runId}-`;
const probe = {
  customerIds: new Set(),
  proformaIds: new Set(),
  paymentIds: new Set(),
  visitIds: new Set(),
  photoIds: new Set(),
};

let passed = 0;
let failed = 0;
let sessionCookie = "";
let adminUserId = null;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function errorCode(result) {
  return result.json?.error?.code ?? "NO_CODE";
}

async function api(method, endpoint, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (options.auth && sessionCookie) headers.Cookie = sessionCookie;
  if (options.csrf) {
    headers["X-Requested-With"] = "fetch";
    headers.Origin = origin;
  }
  let body;
  if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.formData !== undefined) {
    body = options.formData;
  }
  let res;
  try {
    res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new Error(`${method} ${endpoint} failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON response
  }
  return { status: res.status, headers: res.headers, text, json };
}

async function step(name, fn) {
  try {
    const detail = await fn();
    passed += 1;
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
    return detail;
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} — ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }
}

function todayIstString() {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  return ist.toISOString().slice(0, 10);
}

function extractSessionCookie(result) {
  const setCookies =
    typeof result.headers.getSetCookie === "function"
      ? result.headers.getSetCookie()
      : [result.headers.get("set-cookie") ?? ""];
  for (const cookie of setCookies) {
    if (cookie.startsWith("ea_session=")) return cookie.split(";")[0];
  }
  return "";
}

const prisma = new PrismaClient();
let piCounterSnapshot = [];

async function cleanup() {
  const proformaIds = [...probe.proformaIds];
  const customerIds = [...probe.customerIds];
  const visitIds = [...probe.visitIds];

  // Collect dependent ids created during the probe (e.g. public claim payment).
  if (proformaIds.length > 0) {
    const payments = await prisma.payment.findMany({
      where: { proformaId: { in: proformaIds } },
      select: { id: true },
    });
    for (const row of payments) probe.paymentIds.add(row.id);
  }
  let storageKeys = [];
  if (visitIds.length > 0) {
    const photos = await prisma.visitPhoto.findMany({
      where: { visitId: { in: visitIds } },
      select: { id: true, storageKey: true },
    });
    for (const row of photos) {
      probe.photoIds.add(row.id);
      storageKeys.push(row.storageKey);
    }
  }

  const entityIds = [
    ...probe.customerIds,
    ...probe.proformaIds,
    ...probe.paymentIds,
    ...probe.visitIds,
    ...probe.photoIds,
  ];
  const paymentIds = [...probe.paymentIds];
  const photoIds = [...probe.photoIds];

  const notificationFilters = [
    ...(entityIds.length > 0 ? [{ entityId: { in: entityIds } }] : []),
    ...(adminUserId ? [{ userId: adminUserId, createdAt: { gte: runStartedAt } }] : []),
  ];
  if (notificationFilters.length > 0) {
    await prisma.notification.deleteMany({ where: { OR: notificationFilters } });
  }
  const auditFilters = [
    ...(entityIds.length > 0 ? [{ entityId: { in: entityIds } }] : []),
    ...(adminUserId ? [{ actorId: adminUserId, createdAt: { gte: runStartedAt } }] : []),
    // Failed-login audit rows have actorId null and store the attempted email as actorName.
    { actorName: ADMIN_EMAIL, createdAt: { gte: runStartedAt } },
  ];
  await prisma.auditLog.deleteMany({ where: { OR: auditFilters } });
  if (proformaIds.length > 0) {
    await prisma.share.deleteMany({ where: { proformaId: { in: proformaIds } } });
    await prisma.proformaRevision.deleteMany({ where: { proformaId: { in: proformaIds } } });
    await prisma.dispatchEntry.deleteMany({ where: { proformaId: { in: proformaIds } } });
    await prisma.proformaItem.deleteMany({ where: { proformaId: { in: proformaIds } } });
  }
  if (paymentIds.length > 0 || proformaIds.length > 0) {
    await prisma.payment.deleteMany({
      where: {
        OR: [
          ...(paymentIds.length > 0 ? [{ id: { in: paymentIds } }] : []),
          ...(proformaIds.length > 0 ? [{ proformaId: { in: proformaIds } }] : []),
        ],
      },
    });
  }
  if (proformaIds.length > 0) {
    await prisma.proforma.deleteMany({ where: { id: { in: proformaIds } } });
  }
  if (customerIds.length > 0) {
    await prisma.customer.deleteMany({ where: { id: { in: customerIds } } });
  }
  if (photoIds.length > 0 || visitIds.length > 0) {
    await prisma.visitPhoto.deleteMany({
      where: {
        OR: [
          ...(photoIds.length > 0 ? [{ id: { in: photoIds } }] : []),
          ...(visitIds.length > 0 ? [{ visitId: { in: visitIds } }] : []),
        ],
      },
    });
  }
  if (visitIds.length > 0) {
    await prisma.visit.deleteMany({ where: { id: { in: visitIds } } });
  }
  if (adminUserId) {
    await prisma.idempotencyKey.deleteMany({
      where: { userId: adminUserId, key: { startsWith: idempotencyPrefix } },
    });
    await prisma.session.deleteMany({
      where: { userId: adminUserId, createdAt: { gte: runStartedAt } },
    });
  }

  // Restore pi_counters exactly to the pre-run snapshot.
  const snapshotYears = new Set(piCounterSnapshot.map((row) => row.fiscalYear));
  const currentCounters = await prisma.piCounter.findMany();
  for (const row of currentCounters) {
    if (!snapshotYears.has(row.fiscalYear)) {
      await prisma.piCounter.delete({ where: { fiscalYear: row.fiscalYear } });
    }
  }
  for (const row of piCounterSnapshot) {
    await prisma.piCounter.upsert({
      where: { fiscalYear: row.fiscalYear },
      create: { fiscalYear: row.fiscalYear, lastNo: row.lastNo },
      update: { lastNo: row.lastNo },
    });
  }

  const storageRoot = path.resolve(process.cwd(), process.env.STORAGE_DIR || "./storage");
  for (const key of storageKeys) {
    const filePath = path.resolve(storageRoot, key);
    if (!filePath.startsWith(`${storageRoot}${path.sep}`)) continue;
    try {
      await fs.promises.unlink(filePath);
    } catch (err) {
      if (err?.code !== "ENOENT") throw err;
    }
  }
}

try {
  await step("preflight: database reachable + snapshot pi_counters", async () => {
    piCounterSnapshot = await prisma.piCounter.findMany();
    return `${piCounterSnapshot.length} counter row(s) snapshotted`;
  });

  await step("GET /api/v1/health", async () => {
    const r = await api("GET", "/api/v1/health");
    assert(r.status === 200, `expected 200, got ${r.status}`);
    assert(r.json?.status === "ok", `expected status ok, got ${r.json?.status}`);
    return `HTTP ${r.status}`;
  });

  await step("login: 200 + session cookie + no-store", async () => {
    const r = await api("POST", "/api/v1/auth/login", {
      csrf: true,
      json: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    assert(r.status === 200, `expected 200, got ${r.status} (${errorCode(r)})`);
    sessionCookie = extractSessionCookie(r);
    assert(sessionCookie.startsWith("ea_session="), "session cookie missing");
    const cacheControl = (r.headers.get("cache-control") ?? "").toLowerCase();
    assert(cacheControl.includes("no-store"), "cache-control missing no-store");
    adminUserId = r.json?.user?.id ?? null;
    assert(typeof adminUserId === "string" && adminUserId.length > 0, "user id missing");
    return `HTTP 200, user ${adminUserId}`;
  });

  await step("CSRF: mutation without Origin/X-Requested-With → 403", async () => {
    const r = await api("POST", "/api/v1/customers", {
      auth: true,
      json: {
        name: `Smoke CSRF ${runId}`,
        mobile: "9000000001",
        billingAddress: "x",
      },
    });
    assert(r.status === 403, `expected 403, got ${r.status}`);
    assert(errorCode(r) === "FORBIDDEN", `expected FORBIDDEN, got ${errorCode(r)}`);
    return `HTTP ${r.status}`;
  });

  await step("unauthenticated GET /api/v1/customers → 401", async () => {
    const r = await api("GET", "/api/v1/customers");
    assert(r.status === 401, `expected 401, got ${r.status}`);
    assert(errorCode(r) === "UNAUTHENTICATED", `expected UNAUTHENTICATED, got ${errorCode(r)}`);
    return `HTTP ${r.status}`;
  });

  const customerName = `Smoke Probe ${runId}`;
  const customerMobile = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
  const customerBody = {
    name: customerName,
    contactPerson: "Smoke Runner",
    mobile: customerMobile,
    email: `smoke.${runId}@example.test`,
    billingAddress: "Smoke Probe Address, Faridabad",
    dispatchRule: "FULL",
    notes: "smoke probe",
  };
  let customerId = "";
  const customerIdemKey = `${idempotencyPrefix}customer`;

  await step("create customer (201) + Idempotency-Key replay (same id, one row)", async () => {
    const first = await api("POST", "/api/v1/customers", {
      auth: true,
      csrf: true,
      headers: { "Idempotency-Key": customerIdemKey },
      json: customerBody,
    });
    assert(first.status === 201, `expected 201, got ${first.status} (${errorCode(first)})`);
    customerId = first.json?.id;
    assert(typeof customerId === "string", "customer id missing");
    probe.customerIds.add(customerId);

    const replay = await api("POST", "/api/v1/customers", {
      auth: true,
      csrf: true,
      headers: { "Idempotency-Key": customerIdemKey },
      json: customerBody,
    });
    assert(replay.status === 201, `replay expected 201, got ${replay.status}`);
    assert(replay.json?.id === customerId, "replay returned a different id");

    const list = await api("GET", `/api/v1/customers?q=${encodeURIComponent(customerName)}`, {
      auth: true,
    });
    assert(list.status === 200, `list expected 200, got ${list.status}`);
    const matches = (list.json?.items ?? []).filter((item) => item.id === customerId);
    assert(matches.length === 1, `expected one customer row, got ${matches.length}`);
    return `id ${customerId}, 1 row`;
  });

  await step("duplicate customer warning on second create", async () => {
    const second = await api("POST", "/api/v1/customers", {
      auth: true,
      csrf: true,
      json: customerBody,
    });
    assert(second.status === 201, `expected 201, got ${second.status} (${errorCode(second)})`);
    assert(second.json?.duplicateWarning === true, "expected duplicateWarning true");
    assert(
      Array.isArray(second.json?.duplicates) &&
        second.json.duplicates.some((d) => d.id === customerId),
      "expected duplicate list to include probe customer",
    );
    if (second.json?.id) probe.customerIds.add(second.json.id);
    return "duplicateWarning true";
  });

  await step("customer validation error → 400 VALIDATION_ERROR", async () => {
    const r = await api("POST", "/api/v1/customers", {
      auth: true,
      csrf: true,
      json: { name: "", mobile: "1", billingAddress: "" },
    });
    assert(r.status === 400, `expected 400, got ${r.status}`);
    assert(errorCode(r) === "VALIDATION_ERROR", `expected VALIDATION_ERROR, got ${errorCode(r)}`);
    assert(r.json?.error?.details && Object.keys(r.json.error.details).length > 0, "details missing");
    return `HTTP ${r.status}`;
  });

  await step("PATCH customer", async () => {
    const r = await api("PATCH", `/api/v1/customers/${customerId}`, {
      auth: true,
      csrf: true,
      json: { notes: "smoke patched" },
    });
    assert(r.status === 200, `expected 200, got ${r.status} (${errorCode(r)})`);
    assert(r.json?.notes === "smoke patched", "notes not updated");
    return `HTTP ${r.status}`;
  });

  let productId = "";
  let variantId = null;
  await step("load a seeded product + variant for PI items", async () => {
    const list = await api("GET", "/api/v1/products?limit=1", { auth: true });
    assert(list.status === 200, `expected 200, got ${list.status}`);
    productId = list.json?.items?.[0]?.id ?? "";
    assert(productId, "no seeded product found");
    const detail = await api("GET", `/api/v1/products/${productId}`, { auth: true });
    assert(detail.status === 200, `product detail expected 200, got ${detail.status}`);
    variantId = detail.json?.variants?.[0]?.id ?? null;
    return `product ${productId}`;
  });

  const item = (overrides) => ({
    productId,
    variantId,
    itemName: "Smoke Probe Item",
    spec: {},
    qty: "1.000",
    unit: "PCS",
    rate: "100.00",
    taxPct: "18.00",
    ...overrides,
  });

  let pi1Id = "";
  let piToken = "";
  let piNo = "";

  await step("create draft PI with 2 items → issued (EA/PI/...) with half-up totals", async () => {
    const draft = await api("POST", "/api/v1/proformas", {
      auth: true,
      csrf: true,
      json: {
        customerId,
        dispatchRule: "FULL",
        notes: "smoke PI",
        terms: "Net 0",
        items: [
          item({ itemName: "Smoke Line 1", qty: "1.500", rate: "10.01", taxPct: "18.00" }),
          item({ itemName: "Smoke Line 2", qty: "2.000", rate: "99.99", taxPct: "5.00" }),
        ],
      },
    });
    assert(draft.status === 201, `draft expected 201, got ${draft.status} (${errorCode(draft)})`);
    pi1Id = draft.json?.id;
    assert(typeof pi1Id === "string", "proforma id missing");
    probe.proformaIds.add(pi1Id);
    assert(draft.json?.status === "DRAFT", "expected DRAFT");
    assert(draft.json?.subtotal === "215.00", `subtotal ${draft.json?.subtotal} != 215.00`);
    assert(draft.json?.taxTotal === "12.70", `taxTotal ${draft.json?.taxTotal} != 12.70`);
    assert(draft.json?.total === "227.70", `total ${draft.json?.total} != 227.70`);
    assert(draft.json?.items?.[0]?.lineTotal === "15.02", "line 1 half-up failed");
    assert(draft.json?.items?.[1]?.lineTotal === "199.98", "line 2 total failed");

    const issued = await api("POST", `/api/v1/proformas/${pi1Id}/issue`, {
      auth: true,
      csrf: true,
    });
    assert(issued.status === 200, `issue expected 200, got ${issued.status} (${errorCode(issued)})`);
    assert(issued.json?.status === "ISSUED", "expected ISSUED");
    assert(/^EA\/PI\//.test(issued.json?.piNo ?? ""), `unexpected piNo ${issued.json?.piNo}`);
    assert(issued.json?.total === "227.70", "issued total changed");
    piNo = issued.json.piNo;
    piToken = issued.json.shareToken;
    assert(typeof piToken === "string" && piToken.length > 0, "shareToken missing");
    return `${piNo} total 227.70`;
  });

  await step("GET public pay + public PI data", async () => {
    const pay = await api("GET", `/api/v1/public/pay/${encodeURIComponent(piToken)}`);
    assert(pay.status === 200, `pay expected 200, got ${pay.status}`);
    const cacheControl = (pay.headers.get("cache-control") ?? "").toLowerCase();
    assert(cacheControl.includes("no-store"), "pay cache-control missing no-store");
    assert("upiUri" in (pay.json ?? {}), "upiUri key missing");
    assert("qrDataUrl" in (pay.json ?? {}), "qrDataUrl key missing");
    if (pay.json.upiUri !== null) {
      assert(
        typeof pay.json.upiUri === "string" && pay.json.upiUri.startsWith("upi://pay?"),
        "upiUri shape invalid",
      );
    }
    if (pay.json.qrDataUrl !== null) {
      assert(
        typeof pay.json.qrDataUrl === "string" && pay.json.qrDataUrl.startsWith("data:image/png;base64,"),
        "qrDataUrl shape invalid",
      );
    }
    assert(pay.json?.amountDue === "227.70", `amountDue ${pay.json?.amountDue} != 227.70`);

    const pi = await api("GET", `/api/v1/public/pay/${encodeURIComponent(piToken)}/pi`);
    assert(pi.status === 200, `public PI expected 200, got ${pi.status}`);
    assert(pi.json?.piNo === piNo, "public PI piNo mismatch");
    return "pay + PI data 200";
  });

  await step("public claim 201 + duplicate 409 + claimPending true", async () => {
    const claim = await api("POST", `/api/v1/public/pay/${encodeURIComponent(piToken)}/claims`, {
      json: { name: "Smoke Customer", reference: `SMOKE-${runId}` },
    });
    assert(claim.status === 201, `claim expected 201, got ${claim.status} (${errorCode(claim)})`);
    const duplicate = await api("POST", `/api/v1/public/pay/${encodeURIComponent(piToken)}/claims`, {
      json: { name: "Smoke Customer", reference: `SMOKE-${runId}` },
    });
    assert(duplicate.status === 409, `duplicate claim expected 409, got ${duplicate.status}`);
    assert(errorCode(duplicate) === "CONFLICT", `expected CONFLICT, got ${errorCode(duplicate)}`);
    const pay = await api("GET", `/api/v1/public/pay/${encodeURIComponent(piToken)}`);
    assert(pay.status === 200, `pay expected 200, got ${pay.status}`);
    assert(pay.json?.claimPending === true, "expected claimPending true");
    return "201 + 409 + claimPending";
  });

  let paymentId = "";
  await step("exec claim POST /payments with Idempotency-Key replay", async () => {
    const key = `${idempotencyPrefix}payment`;
    const body = {
      proformaId: pi1Id,
      amount: "227.70",
      mode: "UPI",
      reference: `SMOKE-${runId}`,
      paidOn: todayIstString(),
    };
    const first = await api("POST", "/api/v1/payments", {
      auth: true,
      csrf: true,
      headers: { "Idempotency-Key": key },
      json: body,
    });
    assert(first.status === 201, `expected 201, got ${first.status} (${errorCode(first)})`);
    paymentId = first.json?.id;
    assert(typeof paymentId === "string", "payment id missing");
    probe.paymentIds.add(paymentId);
    assert(first.json?.status === "CLAIMED", "expected CLAIMED");

    const replay = await api("POST", "/api/v1/payments", {
      auth: true,
      csrf: true,
      headers: { "Idempotency-Key": key },
      json: body,
    });
    assert(replay.status === 201, `replay expected 201, got ${replay.status}`);
    assert(replay.json?.id === paymentId, "payment replay returned a different id");

    const list = await api("GET", `/api/v1/payments?proformaId=${pi1Id}&limit=100`, {
      auth: true,
    });
    assert(list.status === 200, `payments list expected 200, got ${list.status}`);
    const rows = (list.json?.items ?? []).filter((p) => p.proformaId === pi1Id);
    for (const row of rows) probe.paymentIds.add(row.id);
    assert(
      rows.filter((p) => p.source === "EXEC").length === 1,
      "expected exactly one EXEC payment (idempotent replay)",
    );
    return `payment ${paymentId}`;
  });

  await step("approve claim → FULLY_PAID", async () => {
    const approve = await api("POST", `/api/v1/payments/${paymentId}/approve`, {
      auth: true,
      csrf: true,
    });
    assert(approve.status === 200, `approve expected 200, got ${approve.status} (${errorCode(approve)})`);
    assert(approve.json?.status === "APPROVED", "expected APPROVED");
    const detail = await api("GET", `/api/v1/proformas/${pi1Id}`, { auth: true });
    assert(detail.status === 200, `detail expected 200, got ${detail.status}`);
    assert(detail.json?.paid?.paidStatus === "FULLY_PAID", `paidStatus ${detail.json?.paid?.paidStatus}`);
    assert(detail.json?.paid?.approvedTotal === "227.70", "approvedTotal mismatch");
    return "FULLY_PAID";
  });

  await step("dispatch queue contains PI → dispatch 200 → PI leaves queue", async () => {
    const before = await api("GET", "/api/v1/dispatch/queue", { auth: true });
    assert(before.status === 200, `queue expected 200, got ${before.status}`);
    assert(
      (before.json?.items ?? []).some((entry) => entry.proforma?.id === pi1Id),
      "probe PI not in dispatch queue",
    );
    const dispatch = await api("POST", `/api/v1/proformas/${pi1Id}/dispatch`, {
      auth: true,
      csrf: true,
      json: {
        dispatchedAt: new Date().toISOString(),
        dispatchRef: `SMOKE-DISP-${runId}`,
        transport: "Smoke",
        notes: "smoke dispatch",
      },
    });
    assert(dispatch.status === 200, `dispatch expected 200, got ${dispatch.status} (${errorCode(dispatch)})`);
    assert(dispatch.json?.dispatch?.dispatchRef === `SMOKE-DISP-${runId}`, "dispatch not recorded");
    const after = await api("GET", "/api/v1/dispatch/queue", { auth: true });
    assert(after.status === 200, `queue expected 200, got ${after.status}`);
    assert(
      !(after.json?.items ?? []).some((entry) => entry.proforma?.id === pi1Id),
      "probe PI still in dispatch queue",
    );
    return "dispatched + left queue";
  });

  await step("second PI with ADVANCE rule → 422 gate block on dispatch", async () => {
    const draft = await api("POST", "/api/v1/proformas", {
      auth: true,
      csrf: true,
      json: {
        customerId,
        dispatchRule: "ADVANCE",
        requiredAdvancePct: 50,
        items: [item({ itemName: "Smoke Advance Item", qty: "1.000", rate: "100.00", taxPct: "0.00" })],
      },
    });
    assert(draft.status === 201, `draft expected 201, got ${draft.status} (${errorCode(draft)})`);
    const id = draft.json?.id;
    assert(typeof id === "string", "advance PI id missing");
    probe.proformaIds.add(id);
    const issued = await api("POST", `/api/v1/proformas/${id}/issue`, {
      auth: true,
      csrf: true,
    });
    assert(issued.status === 200, `issue expected 200, got ${issued.status}`);
    const blocked = await api("POST", `/api/v1/proformas/${id}/dispatch`, {
      auth: true,
      csrf: true,
      json: {
        dispatchedAt: new Date().toISOString(),
        dispatchRef: `SMOKE-BLOCK-${runId}`,
      },
    });
    assert(blocked.status === 422, `expected 422, got ${blocked.status}`);
    assert(
      errorCode(blocked) === "BUSINESS_RULE",
      `expected BUSINESS_RULE, got ${errorCode(blocked)}`,
    );
    return `HTTP ${blocked.status}`;
  });

  await step("draft PI delete → 204", async () => {
    const draft = await api("POST", "/api/v1/proformas", {
      auth: true,
      csrf: true,
      json: {
        customerId,
        dispatchRule: "FULL",
        items: [item({ itemName: "Smoke Draft Item" })],
      },
    });
    assert(draft.status === 201, `draft expected 201, got ${draft.status} (${errorCode(draft)})`);
    const id = draft.json?.id;
    probe.proformaIds.add(id);
    const deleted = await api("DELETE", `/api/v1/proformas/${id}`, {
      auth: true,
      csrf: true,
    });
    assert(deleted.status === 204, `expected 204, got ${deleted.status} (${errorCode(deleted)})`);
    return "HTTP 204";
  });

  await step("visit check-in + JPEG photo upload", async () => {
    const visit = await api("POST", "/api/v1/visits", {
      auth: true,
      csrf: true,
      json: {
        customerId,
        placeName: `Smoke Site ${runId}`,
        lat: "28.4089123",
        lng: "77.3177894",
        notes: "smoke visit",
        checkedInAt: new Date().toISOString(),
      },
    });
    assert(visit.status === 201, `visit expected 201, got ${visit.status} (${errorCode(visit)})`);
    const visitId = visit.json?.id;
    assert(typeof visitId === "string", "visit id missing");
    probe.visitIds.add(visitId);

    const jpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x03, 0x00,
    ]);
    const form = new FormData();
    const fields = {
      takenAtDevice: new Date().toISOString(),
      lat: "28.4089123",
      lng: "77.3177894",
      accuracyM: "5.5",
      deviceId: "smoke-device",
      width: "3",
      height: "2",
    };
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append("file", new Blob([jpeg], { type: "image/jpeg" }), "smoke.jpg");
    const photo = await api("POST", `/api/v1/visits/${visitId}/photos`, {
      auth: true,
      csrf: true,
      formData: form,
    });
    assert(
      photo.status === 201,
      `photo expected 201, got ${photo.status} (${errorCode(photo)})`,
    );
    assert(photo.json?.width === 3 && photo.json?.height === 2, "photo dimensions mismatch");
    if (photo.json?.id) probe.photoIds.add(photo.json.id);
    return `visit ${visitId} + photo ${photo.json?.id}`;
  });

  await step("unknown route → 404 JSON NOT_FOUND", async () => {
    const r = await api("GET", "/api/v1/definitely-not-a-route");
    assert(r.status === 404, `expected 404, got ${r.status}`);
    assert(r.json?.error?.code === "NOT_FOUND", `expected NOT_FOUND, got ${errorCode(r)}`);
    return `HTTP ${r.status}`;
  });
} catch {
  // Step failure already printed; cleanup still runs below.
} finally {
  try {
    await cleanup();
    passed += 1;
    console.log("PASS cleanup probe rows/files + pi_counters restored");
  } catch (err) {
    failed += 1;
    console.log(
      `FAIL cleanup — ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}

console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed > 0 ? 1 : 0;
