import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import ExcelJS from "exceljs";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword } from "../src/services/auth.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";

const ADMIN_EMAIL = "import-admin@test.local";
const ADMIN_PASSWORD = "ImportAdminPass123!";
const MANAGER_EMAIL = "import-manager@test.local";
const MANAGER_PASSWORD = "ImportManagerPass123!";
const EXEC_EMAIL = "import-exec@test.local";
const EXEC_PASSWORD = "ImportExecPass123!";

let app: Express;
let adminId: string;
let managerId: string;
let ownerExecId: string;
let existingOwnerExecId: string;
let inactiveExecId: string;
let adminCookie: string;
let managerCookie: string;
let execCookie: string;
let existingCustomerId: string;
let mixedBuffer: Buffer;

function extractCookie(res: request.Response, name: string): string | undefined {
  const raw = res.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const c of cookies) {
    if (c.startsWith(`${name}=`)) return c.split(";")[0];
  }
  return undefined;
}

async function login(email: string, password: string): Promise<string> {
  const res = await request(app)
    .post(`${API}/auth/login`)
    .set("X-Requested-With", "fetch")
    .set("Origin", ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  return extractCookie(res, "ea_session")!;
}

function withCookie(req: request.Test, cookie: string): request.Test {
  return req
    .set("Cookie", cookie)
    .set("X-Requested-With", "fetch")
    .set("Origin", ORIGIN);
}

async function createUserDirect(input: {
  email: string;
  password: string;
  role: "ADMIN" | "MANAGER" | "SALES_EXEC";
  permissions?: string[];
  isActive?: boolean;
}): Promise<string> {
  const id = newId();
  await prisma.user.create({
    data: {
      id,
      name: `User ${input.email}`,
      email: input.email,
      phone: null,
      passwordHash: await hashPassword(input.password),
      role: input.role,
      permissions: input.permissions ?? [],
      isActive: input.isActive ?? true,
      mustChangePassword: false,
    },
  });
  return id;
}

async function makeXlsx(rows: unknown[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Customers");
  for (const row of rows) sheet.addRow(row);
  const out = await workbook.xlsx.writeBuffer();
  return Buffer.isBuffer(out) ? out : Buffer.from(out as ArrayBuffer);
}

function importUpload(
  target: Express,
  cookie: string,
  buffer: Buffer,
  filename: string,
  fields: Record<string, string> = {},
): request.Test {
  let req = withCookie(
    request(target).post(`${API}/admin/import/customers`),
    cookie,
  );
  for (const [key, value] of Object.entries(fields)) req = req.field(key, value);
  const contentType = filename.endsWith(".csv")
    ? "text/csv"
    : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return req.attach("file", buffer, { filename, contentType });
}

function binaryGet(req: request.Test): request.Test {
  return req.buffer(true).parse((response, callback) => {
    const chunks: Buffer[] = [];
    response.on("data", (chunk: Buffer) => chunks.push(chunk));
    response.on("end", () => callback(null, Buffer.concat(chunks)));
  });
}

function mixedXlsxRows(): unknown[][] {
  return [
    ["Name", "Address", "GSTIN", "PAN", "Email", "Contact"],
    ["Create One", "Address One", "GSTC1", "PANC1", "create1@example.test", 9812345670],
    ["Updated Existing Co", "Updated Address", "", "", "", "9111111111"],
    ["", "Address Missing Name", "", "", "", "9800000002"],
    ["Missing Addr Co", "", "", "", "", "9800000003"],
    ["Missing Contact Co", "Address Six", "", "", "", ""],
    ["Bad Email Co", "Address Seven", "", "", "not-an-email", "9800000004"],
    ["Duplicate Mobile Co", "Address Eight", "", "", "", "98123 45670"],
    ["Create Two", "Address Two", "", "", "", "9800000005"],
    ["", "", "", "", "", ""],
  ];
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  adminId = await createUserDirect({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    role: "ADMIN",
  });
  managerId = await createUserDirect({
    email: MANAGER_EMAIL,
    password: MANAGER_PASSWORD,
    role: "MANAGER",
    permissions: ["data.import"],
  });
  await createUserDirect({
    email: EXEC_EMAIL,
    password: EXEC_PASSWORD,
    role: "SALES_EXEC",
  });
  ownerExecId = await createUserDirect({
    email: "import-owner@test.local",
    password: "ImportOwnerPass123!",
    role: "SALES_EXEC",
  });
  existingOwnerExecId = await createUserDirect({
    email: "import-existing-owner@test.local",
    password: "ImportExistingOwnerPass123!",
    role: "SALES_EXEC",
  });
  inactiveExecId = await createUserDirect({
    email: "import-inactive@test.local",
    password: "ImportInactivePass123!",
    role: "SALES_EXEC",
    isActive: false,
  });

  adminCookie = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  managerCookie = await login(MANAGER_EMAIL, MANAGER_PASSWORD);
  execCookie = await login(EXEC_EMAIL, EXEC_PASSWORD);

  mixedBuffer = await makeXlsx(mixedXlsxRows());

  existingCustomerId = newId();
  await prisma.customer.create({
    data: {
      id: existingCustomerId,
      name: "Existing Co",
      mobile: "9111111111",
      email: "old@example.test",
      billingAddress: "Old Address",
      gstin: "OLDGST123",
      pan: "OLDPAN123",
      dispatchRule: "CREDIT",
      ownerId: existingOwnerExecId,
      createdBy: managerId,
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /admin/import/customers/template", () => {
  it("requires data.import and returns the xlsx template with the exact header row", async () => {
    const anon = await request(app).get(`${API}/admin/import/customers/template`);
    expect(anon.status).toBe(401);

    const forbidden = await request(app)
      .get(`${API}/admin/import/customers/template`)
      .set("Cookie", execCookie);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe("FORBIDDEN");

    for (const cookie of [adminCookie, managerCookie]) {
      const res = await binaryGet(
        request(app).get(`${API}/admin/import/customers/template`).set("Cookie", cookie),
      );
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toBe(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      expect(res.headers["content-disposition"]).toBe(
        'attachment; filename="customers-import-template.xlsx"',
      );
      const buffer = res.body as Buffer;
      expect(Buffer.isBuffer(buffer)).toBe(true);
      expect(buffer[0]).toBe(0x50);
      expect(buffer[1]).toBe(0x4b);

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer);
      const sheet = workbook.worksheets[0]!;
      expect(sheet.rowCount).toBe(1);
      const row = sheet.getRow(1);
      expect([1, 2, 3, 4, 5, 6].map((c) => row.getCell(c).text)).toEqual([
        "Name",
        "Address",
        "GSTIN",
        "PAN",
        "Email",
        "Contact",
      ]);
    }
  });
});

describe("POST /admin/import/customers — xlsx preview and commit", () => {
  it("previews a mixed sheet with exact counts/rows and writes nothing", async () => {
    const before = await prisma.customer.findUniqueOrThrow({
      where: { id: existingCustomerId },
    });

    const res = await importUpload(app, adminCookie, mixedBuffer, "mixed.xlsx", {
      mode: "preview",
    });
    expect(res.status).toBe(200);
    expect(res.body.totalRows).toBe(8);
    expect(res.body.createCount).toBe(2);
    expect(res.body.updateCount).toBe(1);
    expect(res.body.errorCount).toBe(5);
    expect(res.body.rows.map((r: { row: number }) => r.row)).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(res.body.rows).toEqual([
      {
        row: 2,
        status: "CREATE",
        name: "Create One",
        mobile: "9812345670",
        email: "create1@example.test",
        gstin: "GSTC1",
        pan: "PANC1",
        billingAddress: "Address One",
        errors: {},
      },
      {
        row: 3,
        status: "UPDATE",
        name: "Updated Existing Co",
        mobile: "9111111111",
        email: null,
        gstin: null,
        pan: null,
        billingAddress: "Updated Address",
        existingCustomerId,
        errors: {},
      },
      {
        row: 4,
        status: "ERROR",
        name: null,
        mobile: "9800000002",
        email: null,
        gstin: null,
        pan: null,
        billingAddress: "Address Missing Name",
        errors: { name: "Name is required" },
      },
      {
        row: 5,
        status: "ERROR",
        name: "Missing Addr Co",
        mobile: "9800000003",
        email: null,
        gstin: null,
        pan: null,
        billingAddress: null,
        errors: { billingAddress: "Address is required" },
      },
      {
        row: 6,
        status: "ERROR",
        name: "Missing Contact Co",
        mobile: null,
        email: null,
        gstin: null,
        pan: null,
        billingAddress: "Address Six",
        errors: { mobile: "Contact is required" },
      },
      {
        row: 7,
        status: "ERROR",
        name: "Bad Email Co",
        mobile: "9800000004",
        email: "not-an-email",
        gstin: null,
        pan: null,
        billingAddress: "Address Seven",
        errors: { email: "Invalid email" },
      },
      {
        row: 8,
        status: "ERROR",
        name: "Duplicate Mobile Co",
        mobile: "9812345670",
        email: null,
        gstin: null,
        pan: null,
        billingAddress: "Address Eight",
        errors: { mobile: "Duplicate mobile in file (row 2)" },
      },
      {
        row: 9,
        status: "CREATE",
        name: "Create Two",
        mobile: "9800000005",
        email: null,
        gstin: null,
        pan: null,
        billingAddress: "Address Two",
        errors: {},
      },
    ]);

    expect(await prisma.customer.count()).toBe(1);
    const after = await prisma.customer.findUniqueOrThrow({
      where: { id: existingCustomerId },
    });
    expect(after).toEqual(before);
    expect(
      await prisma.auditLog.count({ where: { action: "customer.imported" } }),
    ).toBe(0);
  });

  it("commits valid rows in one transaction, updates only non-empty cells, keeps update owner, sets create owner, and audits", async () => {
    const res = await importUpload(app, adminCookie, mixedBuffer, "mixed.xlsx", {
      mode: "commit",
      ownerId: ownerExecId,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      totalRows: 8,
      created: 2,
      updated: 1,
      failed: 5,
      errors: [
        { row: 4, messages: ["Name is required"] },
        { row: 5, messages: ["Address is required"] },
        { row: 6, messages: ["Contact is required"] },
        { row: 7, messages: ["Invalid email"] },
        { row: 8, messages: ["Duplicate mobile in file (row 2)"] },
      ],
    });

    const createdOne = await prisma.customer.findFirstOrThrow({
      where: { mobile: "9812345670" },
    });
    expect(createdOne).toMatchObject({
      name: "Create One",
      billingAddress: "Address One",
      gstin: "GSTC1",
      pan: "PANC1",
      email: "create1@example.test",
      ownerId: ownerExecId,
      createdBy: adminId,
      dispatchRule: "ADVANCE",
      stateCode: null,
      contactPerson: null,
      notes: null,
      creditLimit: null,
      creditDays: null,
    });

    const createdTwo = await prisma.customer.findFirstOrThrow({
      where: { mobile: "9800000005" },
    });
    expect(createdTwo).toMatchObject({
      name: "Create Two",
      billingAddress: "Address Two",
      gstin: null,
      pan: null,
      email: null,
      ownerId: ownerExecId,
      createdBy: adminId,
    });

    const updated = await prisma.customer.findUniqueOrThrow({
      where: { id: existingCustomerId },
    });
    expect(updated).toMatchObject({
      name: "Updated Existing Co",
      billingAddress: "Updated Address",
      gstin: "OLDGST123",
      pan: "OLDPAN123",
      email: "old@example.test",
      ownerId: existingOwnerExecId,
      createdBy: managerId,
    });

    expect(
      await prisma.customer.count({
        where: { mobile: { in: ["9800000002", "9800000003", "9800000004"] } },
      }),
    ).toBe(0);

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "customer.imported" },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRow).toMatchObject({
      actorId: adminId,
      actorRole: "ADMIN",
      entityType: "customer",
      entityId: null,
      meta: { created: 2, updated: 1, failed: 5, fileName: "mixed.xlsx" },
    });
  });

  it("rejects bad mode and invalid ownerId with 400", async () => {
    const badMode = await importUpload(app, adminCookie, mixedBuffer, "mixed.xlsx", {
      mode: "apply",
    });
    expect(badMode.status).toBe(400);
    expect(badMode.body.error.code).toBe("VALIDATION_ERROR");

    const missingMode = await importUpload(app, adminCookie, mixedBuffer, "mixed.xlsx", {});
    expect(missingMode.status).toBe(400);
    expect(missingMode.body.error.code).toBe("VALIDATION_ERROR");

    for (const ownerId of [adminId, inactiveExecId, "01JUNKNOWNEXEC000000000000"]) {
      const res = await importUpload(app, adminCookie, mixedBuffer, "mixed.xlsx", {
        mode: "preview",
        ownerId,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details.ownerId).toBe(
        "Unknown or inactive sales executive",
      );
    }
  });
});

describe("CSV import, validation limits and empty commit", () => {
  it("handles CSV with BOM, CRLF, quoted commas/newlines, aliases and no ownerId (unassigned)", async () => {
    const csv = Buffer.from(
      '\uFEFFCustomer   Name,Billing Address,GST No,PAN Number,E-mail,Contact Number\r\n' +
        '"BOM, ""Quoted"" Co","Line 1, Block\r\nLine 2",GSTC9,PANC9,bom@example.test,+91 (97000)-00001\r\n',
      "utf8",
    );
    const res = await importUpload(app, managerCookie, csv, "bom.csv", { mode: "commit" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      totalRows: 1,
      created: 1,
      updated: 0,
      failed: 0,
      errors: [],
    });

    const created = await prisma.customer.findFirstOrThrow({
      where: { mobile: "919700000001" },
    });
    expect(created).toMatchObject({
      name: 'BOM, "Quoted" Co',
      billingAddress: "Line 1, Block\r\nLine 2",
      gstin: "GSTC9",
      pan: "PANC9",
      email: "bom@example.test",
      ownerId: null,
      createdBy: managerId,
    });

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "customer.imported" },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRow).toMatchObject({
      actorId: managerId,
      actorRole: "MANAGER",
      meta: { created: 1, updated: 0, failed: 0, fileName: "bom.csv" },
    });
  });

  it("reports missing required columns, unsupported extension, >2000 rows and >2MB", async () => {
    const missingColumns = await importUpload(
      app,
      adminCookie,
      Buffer.from("Name,Email\nAcme,a@example.test\n"),
      "missing.csv",
      { mode: "preview" },
    );
    expect(missingColumns.status).toBe(400);
    expect(missingColumns.body.error.code).toBe("VALIDATION_ERROR");
    expect(missingColumns.body.error.details.columns).toEqual(["Address", "Contact"]);

    const badExt = await importUpload(
      app,
      adminCookie,
      Buffer.from("Name,Address,Contact\n"),
      "customers.txt",
      { mode: "preview" },
    );
    expect(badExt.status).toBe(400);
    expect(badExt.body.error.code).toBe("VALIDATION_ERROR");
    expect(badExt.body.error.details.file).toBeTruthy();

    const tooManyRows = [
      "Name,Address,Contact",
      ...Array.from({ length: 2001 }, (_, i) => `Row ${i},Address ${i},98${String(i).padStart(8, "0")}`),
    ].join("\n");
    const overRows = await importUpload(
      app,
      adminCookie,
      Buffer.from(tooManyRows),
      "too-many.csv",
      { mode: "preview" },
    );
    expect(overRows.status).toBe(400);
    expect(overRows.body.error.code).toBe("VALIDATION_ERROR");
    expect(overRows.body.error.details.file).toContain("2000");

    const tooBig = await importUpload(
      app,
      adminCookie,
      Buffer.alloc(2 * 1024 * 1024 + 1, 0x41),
      "too-big.csv",
      { mode: "preview" },
    );
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("returns 200 zero counts for a header-only file and still audits commit", async () => {
    const csv = Buffer.from("Name,Address,Contact\n");
    const preview = await importUpload(app, adminCookie, csv, "header-only.csv", {
      mode: "preview",
    });
    expect(preview.status).toBe(200);
    expect(preview.body).toEqual({
      totalRows: 0,
      createCount: 0,
      updateCount: 0,
      errorCount: 0,
      rows: [],
    });

    const commit = await importUpload(app, adminCookie, csv, "header-only.csv", {
      mode: "commit",
    });
    expect(commit.status).toBe(200);
    expect(commit.body).toEqual({
      totalRows: 0,
      created: 0,
      updated: 0,
      failed: 0,
      errors: [],
    });
    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "customer.imported" },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRow.meta).toEqual({
      created: 0,
      updated: 0,
      failed: 0,
      fileName: "header-only.csv",
    });
  });

  it("reuses the per-user uploads rate limiter", async () => {
    const limited = createApp({ rateLimits: { uploadsPerMin: 1, globalPerMin: 1000 } });
    const csv = Buffer.from("Name,Address,Contact\nLimit One,Addr,9800000999\n");
    const first = await importUpload(limited, adminCookie, csv, "limit.csv", {
      mode: "preview",
    });
    expect(first.status).toBe(200);
    const second = await importUpload(limited, adminCookie, csv, "limit.csv", {
      mode: "preview",
    });
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe("RATE_LIMITED");
  });

  it("matches normalised mobiles on both sides, including legacy formatted stored values", async () => {
    const legacyId = newId();
    await prisma.customer.create({
      data: {
        id: legacyId,
        name: "Legacy Formatted Co",
        mobile: "+91 (98123)-456.70",
        billingAddress: "Legacy Address",
        dispatchRule: "ADVANCE",
        createdBy: adminId,
      },
    });
    const csv = Buffer.from(
      "Name,Address,Contact\nLegacy Update Co,New Address,919812345670\n",
    );
    const preview = await importUpload(app, adminCookie, csv, "legacy.csv", {
      mode: "preview",
    });
    expect(preview.status).toBe(200);
    expect(preview.body.updateCount).toBe(1);
    expect(preview.body.rows[0]).toMatchObject({
      status: "UPDATE",
      mobile: "919812345670",
      existingCustomerId: legacyId,
    });
  });

  it("serialises concurrent commits for the same mobile: one created, one updated, one row", async () => {
    const csv = Buffer.from(
      "Name,Address,Contact\nConcurrent Co,Concurrent Address,+91 97000 05555\n",
    );
    const [a, b] = await Promise.all([
      importUpload(app, adminCookie, csv, "concurrent-a.csv", { mode: "commit" }),
      importUpload(app, adminCookie, csv, "concurrent-b.csv", { mode: "commit" }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const counts = [a.body.created, b.body.created].sort((x, y) => x - y);
    expect(counts).toEqual([0, 1]);
    const updated = [a.body.updated, b.body.updated].sort((x, y) => x - y);
    expect(updated).toEqual([0, 1]);
    expect(await prisma.customer.count({ where: { mobile: "919700005555" } })).toBe(1);
  });
});
