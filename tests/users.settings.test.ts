import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { ALL_PERMISSIONS, ROLE_DEFAULT_PERMISSIONS } from "../src/lib/permissions.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword } from "../src/services/auth.js";
import { resetDb } from "./db.js";
import { extractCookie, withCookie, login, createUserDirect } from "./helpers.ts";

const createUserId = async (input: Parameters<typeof createUserDirect>[0]): Promise<string> =>
  (await createUserDirect(input)).id;

const ORIGIN = "http://localhost:5173";
const ADMIN_EMAIL = "settings-admin@test.local";
const ADMIN_PASSWORD = "SettingsAdminPass123!";
const EXEC_EMAIL = "settings-exec@test.local";
const EXEC_PASSWORD = "SettingsExecPass123!";

let app: Express;
let adminId: string;
let adminCookie: string;
let execCookie: string;
beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  adminId = await createUserId({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    role: "ADMIN",
    permissions: [...ALL_PERMISSIONS],
  });
  await createUserId({
    email: EXEC_EMAIL,
    password: EXEC_PASSWORD,
    role: "SALES_EXEC",
    permissions: [],
  });

  adminCookie = await login(app, ADMIN_EMAIL, ADMIN_PASSWORD, ORIGIN);
  execCookie = await login(app, EXEC_EMAIL, EXEC_PASSWORD, ORIGIN);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("settings", () => {
  it("requires auth + settings.manage; GET returns merged 8 known keys with defaults", async () => {
    const anon = await request(app).get("/api/v1/settings");
    expect(anon.status).toBe(401);
    const forbidden = await request(app).get("/api/v1/settings").set("Cookie", execCookie);
    expect(forbidden.status).toBe(403);

    const res = await request(app).get("/api/v1/settings").set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([
      "analytics",
      "company",
      "contact",
      "enquiryRecipients",
      "payment",
      "piNumbering",
      "socials",
      "taxDefaults",
    ]);
    expect(res.body.company).toEqual({
      name: "",
      legalName: "",
      tagline: "",
      description: "",
      address: "",
      phone: "",
      email: "",
      gstin: "",
      website: "",
      bankName: "",
      accountName: "",
      accountNumber: "",
      ifsc: "",
      branch: "",
    });
    expect(Object.keys(res.body.contact).sort()).toEqual([
      "addressLine1",
      "addressLine2",
      "email",
      "hours",
      "mapQuery",
      "phone",
      "region",
      "whatsapp",
    ]);
    expect(res.body.socials).toEqual({});
    expect(res.body.analytics).toEqual({});
    expect(res.body.enquiryRecipients).toEqual([]);
    expect(res.body.payment).toEqual({ upiVpa: "", payeeName: "" });
    expect(res.body.piNumbering).toEqual({
      format: "EA/PI/{FY}/{SEQ}",
      fyStartMonth: 4,
      seqPadding: 4,
    });
    expect(res.body.taxDefaults).toEqual({ defaultGstPct: 18, stateCode: "06" });
  });

  it("PATCH validates known keys/shapes, upserts and returns merged; audit stores keys only", async () => {
    const res = await withCookie(request(app).patch("/api/v1/settings"), adminCookie, ORIGIN).send({
      socials: { instagram: "https://instagram.com/ea" },
      enquiryRecipients: ["sales@example.com"],
      piNumbering: { format: "EA/{FY}/{SEQ}", fyStartMonth: 4, seqPadding: 5 },
      taxDefaults: { defaultGstPct: 12, stateCode: "07" },
    });
    expect(res.status).toBe(200);
    expect(res.body.socials).toEqual({ instagram: "https://instagram.com/ea" });
    expect(res.body.enquiryRecipients).toEqual(["sales@example.com"]);
    expect(res.body.piNumbering.seqPadding).toBe(5);
    expect(res.body.taxDefaults).toEqual({ defaultGstPct: 12, stateCode: "07" });

    const auditRow = await prisma.auditLog.findFirst({
      where: { action: "settings.changed" },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRow).toBeTruthy();
    expect(auditRow!.meta).toEqual({
      keys: ["socials", "enquiryRecipients", "piNumbering", "taxDefaults"],
    });
    const metaText = JSON.stringify(auditRow!.meta);
    expect(metaText).not.toContain("sales@example.com");
    expect(metaText).not.toContain("instagram.com");

    const companyUpdate = await withCookie(
      request(app).patch("/api/v1/settings"),
      adminCookie,
      ORIGIN,
    ).send({
      company: {
        name: "Excel Abrasives",
        legalName: "Excel Abrasives Pvt Ltd",
        tagline: "Tagline",
        description: "Description",
        address: "Address",
        phone: "Phone",
        email: "info@example.com",
        gstin: "06ABCDE1234F1Z5",
        website: "https://www.excelabrasive.com",
        bankName: "State Bank of India",
        accountName: "Excel Abrasives Pvt Ltd",
        accountNumber: "50200012345678",
        ifsc: "SBIN0123456",
        branch: "Faridabad",
      },
    });
    expect(companyUpdate.status).toBe(200);
    expect(companyUpdate.body.company.name).toBe("Excel Abrasives");
    expect(companyUpdate.body.company.bankName).toBe("State Bank of India");
    expect(companyUpdate.body.company.accountName).toBe("Excel Abrasives Pvt Ltd");
    expect(companyUpdate.body.company.accountNumber).toBe("50200012345678");
    expect(companyUpdate.body.company.ifsc).toBe("SBIN0123456");
    expect(companyUpdate.body.company.branch).toBe("Faridabad");
    expect(companyUpdate.body.socials).toEqual({ instagram: "https://instagram.com/ea" });
  });

  it("rejects malformed bank details with 400 VALIDATION_ERROR", async () => {
    const base = {
      name: "Excel Abrasives",
      legalName: "Excel Abrasives Pvt Ltd",
      tagline: "Tagline",
      description: "Description",
      address: "Address",
      phone: "Phone",
      email: "info@example.com",
      gstin: "06ABCDE1234F1Z5",
      website: "https://www.excelabrasive.com",
      bankName: "State Bank of India",
      accountName: "Excel Abrasives Pvt Ltd",
      accountNumber: "50200012345678",
      ifsc: "SBIN0123456",
      branch: "Faridabad",
    };
    for (const company of [
      { ...base, ifsc: "SBIN123" },
      { ...base, ifsc: "12340123456" },
      { ...base, accountNumber: "123" },
      { ...base, accountNumber: "5020 0012 3456" },
    ]) {
      const res = await withCookie(
        request(app).patch("/api/v1/settings"),
        adminCookie,
        ORIGIN,
      ).send({ company });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    const ok = await withCookie(
      request(app).patch("/api/v1/settings"),
      adminCookie,
      ORIGIN,
    ).send({ company: { ...base, ifsc: "sbin0123456" } });
    expect(ok.status).toBe(200);
  });

  it("rejects unknown keys and invalid shapes with 400 VALIDATION_ERROR", async () => {
    const unknown = await withCookie(request(app).patch("/api/v1/settings"), adminCookie, ORIGIN).send({
      nope: { a: 1 },
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe("VALIDATION_ERROR");
    expect(unknown.body.error.details.nope).toBe("Unknown field");

    const cases: Array<Record<string, unknown>> = [
      { company: { name: "only-name" } },
      { contact: { phone: 123 } },
      { socials: { tiktok: "https://tiktok.com/x" } },
      { enquiryRecipients: [] },
      { enquiryRecipients: ["not-an-email"] },
      { piNumbering: { format: "x", fyStartMonth: 13, seqPadding: 4 } },
      { piNumbering: { format: "", fyStartMonth: 4, seqPadding: 4 } },
      { taxDefaults: { defaultGstPct: 101, stateCode: "06" } },
      { taxDefaults: { defaultGstPct: 18, stateCode: "12345" } },
    ];
    for (const body of cases) {
      const res = await withCookie(request(app).patch("/api/v1/settings"), adminCookie, ORIGIN).send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }

    const analyticsArray = await withCookie(
      request(app).patch("/api/v1/settings"),
      adminCookie,
      ORIGIN,
    ).send({ analytics: [] });
    expect(analyticsArray.status).toBe(400);
  });
});

describe("users", () => {
  it("requires users.manage; GET lists createdAt asc with effective permissions and no passwordHash", async () => {
    const anon = await request(app).get("/api/v1/users");
    expect(anon.status).toBe(401);
    const forbidden = await request(app).get("/api/v1/users").set("Cookie", execCookie);
    expect(forbidden.status).toBe(403);

    const res = await request(app).get("/api/v1/users").set("Cookie", adminCookie);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThanOrEqual(2);
    expect(res.body.items[0].id).toBe(adminId);
    const admin = res.body.items.find((u: { id: string }) => u.id === adminId);
    expect(admin.permissions).toEqual(ALL_PERMISSIONS);
    for (const user of res.body.items) {
      expect(user).not.toHaveProperty("passwordHash");
      expect(Object.keys(user).sort()).toEqual([
        "email",
        "id",
        "isActive",
        "lastLoginAt",
        "mustChangePassword",
        "name",
        "permissions",
        "phone",
        "role",
      ]);
    }
  });

  it("creates a user with a one-time temp password, audit without secrets, login works, duplicates 409", async () => {
    const missingContact = await withCookie(request(app).post("/api/v1/users"), adminCookie, ORIGIN).send({
      name: "No Contact",
      role: "EDITOR",
    });
    expect(missingContact.status).toBe(400);

    const badFlag = await withCookie(request(app).post("/api/v1/users"), adminCookie, ORIGIN).send({
      name: "Bad Flag",
      email: "badflag@test.local",
      role: "EDITOR",
      permissions: ["not.a.flag"],
    });
    expect(badFlag.status).toBe(400);
    expect(badFlag.body.error.code).toBe("VALIDATION_ERROR");

    const res = await withCookie(request(app).post("/api/v1/users"), adminCookie, ORIGIN).send({
      name: "New Editor",
      email: "New-Editor@Test.Local",
      role: "EDITOR",
      permissions: ["products.manage"],
    });
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    const temp = res.body.temporaryPassword as string;
    expect(typeof temp).toBe("string");
    expect(temp.length).toBeGreaterThanOrEqual(12);
    expect(res.body.mustChangePassword).toBe(true);
    expect(res.body.permissions).toEqual(["products.manage"]);
    expect(res.body.email).toBe("new-editor@test.local");
    expect(res.body).not.toHaveProperty("passwordHash");

    const dbUser = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(dbUser.passwordHash).not.toBe(temp);
    expect(dbUser.passwordHash.startsWith("$2")).toBe(true);

    const auditRow = await prisma.auditLog.findFirst({
      where: { action: "user.created", entityId: id },
    });
    expect(auditRow).toBeTruthy();
    const auditText = JSON.stringify(auditRow!.meta);
    expect(auditText).not.toContain(temp);
    expect(auditText).not.toContain(dbUser.passwordHash);

    const loginRes = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: "new-editor@test.local", password: temp });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.mustChangePassword).toBe(true);

    const dupEmail = await withCookie(request(app).post("/api/v1/users"), adminCookie, ORIGIN).send({
      name: "Dup",
      email: "new-editor@test.local",
      role: "EDITOR",
    });
    expect(dupEmail.status).toBe(409);
    expect(dupEmail.body.error.code).toBe("CONFLICT");

    const phoneUser = await withCookie(request(app).post("/api/v1/users"), adminCookie, ORIGIN).send({
      name: "Phone User",
      phone: "+919990001111",
      role: "SALES_EXEC",
    });
    expect(phoneUser.status).toBe(201);
    const dupPhone = await withCookie(request(app).post("/api/v1/users"), adminCookie, ORIGIN).send({
      name: "Dup Phone",
      phone: "+919990001111",
      role: "SALES_EXEC",
    });
    expect(dupPhone.status).toBe(409);

    // PATCH permissions audits before/after and changes effective permissions.
    const permPatch = await withCookie(
      request(app).patch(`/api/v1/users/${id}`),
      adminCookie,
      ORIGIN,
    ).send({ permissions: ["products.manage", "enquiries.manage"] });
    expect(permPatch.status).toBe(200);
    expect(permPatch.body.permissions).toEqual(["products.manage", "enquiries.manage"]);
    const permAudit = await prisma.auditLog.findFirst({
      where: { action: "user.permission_changed", entityId: id },
    });
    expect(permAudit).toBeTruthy();
    expect(permAudit!.meta).toEqual({
      before: ["products.manage"],
      after: ["products.manage", "enquiries.manage"],
    });

    // PATCH field email set to null is allowed when phone exists.
    const clearEmail = await withCookie(
      request(app).patch(`/api/v1/users/${phoneUser.body.id}`),
      adminCookie,
      ORIGIN,
    ).send({ email: null, name: "Phone User 2" });
    expect(clearEmail.status).toBe(200);
    expect(clearEmail.body.email).toBeNull();
  });

  it("role change without permissions resets stored permissions to the new role defaults; explicit permissions win", async () => {
    const created = await withCookie(request(app).post("/api/v1/users"), adminCookie, ORIGIN).send({
      name: "Demote Me",
      email: "demote@test.local",
      role: "ADMIN",
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const temp = created.body.temporaryPassword as string;
    expect(created.body.permissions).toEqual(ALL_PERMISSIONS);

    const demoted = await withCookie(
      request(app).patch(`/api/v1/users/${id}`),
      adminCookie,
      ORIGIN,
    ).send({ role: "EDITOR" });
    expect(demoted.status).toBe(200);
    expect(demoted.body.role).toBe("EDITOR");
    expect(demoted.body.permissions).toEqual(ROLE_DEFAULT_PERMISSIONS.EDITOR);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(stored.permissions).toEqual(ROLE_DEFAULT_PERMISSIONS.EDITOR);

    const loginRes = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email: "demote@test.local", password: temp });
    expect(loginRes.status).toBe(200);
    const cookie = extractCookie(loginRes, "ea_session")!;
    // Temp password must be changed first; /auth/me still shows editor defaults.
    const me = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(200);
    expect(me.body.user.mustChangePassword).toBe(true);
    expect(me.body.permissions).toEqual(ROLE_DEFAULT_PERMISSIONS.EDITOR);

    const auditRow = await prisma.auditLog.findFirst({
      where: { action: "user.permission_changed", entityId: id },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRow).toBeTruthy();
    expect(auditRow!.meta).toEqual({
      before: ALL_PERMISSIONS,
      after: ROLE_DEFAULT_PERMISSIONS.EDITOR,
    });

    const explicit = await withCookie(
      request(app).patch(`/api/v1/users/${id}`),
      adminCookie,
      ORIGIN,
    ).send({ role: "MANAGER", permissions: ["proformas.view_all"] });
    expect(explicit.status).toBe(200);
    expect(explicit.body.permissions).toEqual(["proformas.view_all"]);
  });

  it("deactivating a user revokes their session and refresh tokens and audits user.deactivated", async () => {
    const email = "deactivate@test.local";
    const phone = "+919990002222";
    const password = "DeactivatePass123!";
    const id = newId();
    await prisma.user.create({
      data: {
        id,
        name: "Deactivate Me",
        email,
        phone,
        passwordHash: await hashPassword(password),
        role: "SALES_EXEC",
        permissions: [],
        isActive: true,
      },
    });
    const cookie = await login(app, email, password, ORIGIN);
    const appLogin = await request(app).post("/api/v1/auth/app/login").send({
      phone,
      password,
      device: { deviceId: "dev-deactivate", platform: "ANDROID" },
    });
    expect(appLogin.status).toBe(200);
    const refreshToken = appLogin.body.refreshToken as string;

    const deactivate = await withCookie(
      request(app).patch(`/api/v1/users/${id}`),
      adminCookie,
      ORIGIN,
    ).send({ isActive: false });
    expect(deactivate.status).toBe(200);
    expect(deactivate.body.isActive).toBe(false);

    const me = await request(app).get("/api/v1/auth/me").set("Cookie", cookie);
    expect(me.status).toBe(401);

    const refresh = await request(app)
      .post("/api/v1/auth/app/refresh")
      .send({ refreshToken });
    expect(refresh.status).toBe(401);

    const activeSessions = await prisma.session.count({ where: { userId: id, revokedAt: null } });
    expect(activeSessions).toBe(0);
    const activeRefresh = await prisma.refreshToken.count({
      where: { userId: id, revokedAt: null },
    });
    expect(activeRefresh).toBe(0);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "user.deactivated", entityId: id },
    });
    expect(audit).toBeTruthy();

    const loginAfter = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email, password });
    expect(loginAfter.status).toBe(401);
  });

  it("last active ADMIN cannot be deactivated or demoted; self role/users.manage removal rejected", async () => {
    const demoteSelf = await withCookie(
      request(app).patch(`/api/v1/users/${adminId}`),
      adminCookie,
      ORIGIN,
    ).send({ role: "MANAGER" });
    expect([400, 409]).toContain(demoteSelf.status);
    expect(demoteSelf.body.error.code).toBe("CONFLICT");

    // A non-admin with users.manage tries to deactivate/demote the only active ADMIN.
    const managerEmail = "user-manager@test.local";
    const managerPassword = "ManagerPass123!";
    const managerId = await createUserId({
      email: managerEmail,
      password: managerPassword,
      role: "MANAGER",
      permissions: ["users.manage"],
    });
    const managerCookie = await login(app, managerEmail, managerPassword, ORIGIN);

    const deactivateLastAdmin = await withCookie(
      request(app).patch(`/api/v1/users/${adminId}`),
      managerCookie,
      ORIGIN,
    ).send({ isActive: false });
    expect([400, 409]).toContain(deactivateLastAdmin.status);
    expect(deactivateLastAdmin.body.error.code).toBe("CONFLICT");

    const demoteLastAdmin = await withCookie(
      request(app).patch(`/api/v1/users/${adminId}`),
      managerCookie,
      ORIGIN,
    ).send({ role: "EDITOR" });
    expect([400, 409]).toContain(demoteLastAdmin.status);
    expect(demoteLastAdmin.body.error.code).toBe("CONFLICT");

    // Self permission removal of users.manage rejected.
    const removeOwnManage = await withCookie(
      request(app).patch(`/api/v1/users/${managerId}`),
      managerCookie,
      ORIGIN,
    ).send({ permissions: ["proformas.view_all"] });
    expect(removeOwnManage.status).toBe(409);
    expect(removeOwnManage.body.error.code).toBe("CONFLICT");
  });

  it("reset-password revokes sessions, invalidates old password, audits without secrets and new temp works", async () => {
    const email = "reset@test.local";
    const oldPassword = "ResetOldPass123!";
    const id = newId();
    await prisma.user.create({
      data: {
        id,
        name: "Reset Me",
        email,
        phone: null,
        passwordHash: await hashPassword(oldPassword),
        role: "SALES_EXEC",
        permissions: [],
        isActive: true,
      },
    });
    const oldCookie = await login(app, email, oldPassword, ORIGIN);

    const reset = await withCookie(
      request(app).post(`/api/v1/users/${id}/reset-password`),
      adminCookie,
      ORIGIN,
    );
    expect(reset.status).toBe(200);
    const temp = reset.body.temporaryPassword as string;
    expect(typeof temp).toBe("string");
    expect(Object.keys(reset.body)).toEqual(["temporaryPassword"]);

    const me = await request(app).get("/api/v1/auth/me").set("Cookie", oldCookie);
    expect(me.status).toBe(401);

    const oldLogin = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email, password: oldPassword });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post("/api/v1/auth/login")
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ email, password: temp });
    expect(newLogin.status).toBe(200);
    expect(newLogin.body.user.mustChangePassword).toBe(true);

    const dbUser = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(dbUser.mustChangePassword).toBe(true);
    const auditRow = await prisma.auditLog.findFirst({
      where: { action: "user.password_reset", entityId: id },
    });
    expect(auditRow).toBeTruthy();
    expect(JSON.stringify(auditRow!.meta)).not.toContain(temp);

    const missing = await withCookie(
      request(app).post(`/api/v1/users/${newId()}/reset-password`),
      adminCookie,
      ORIGIN,
    );
    expect(missing.status).toBe(404);
  });

  it("DELETE requires users.manage, 404 unknown, 409 active", async () => {
    const forbidden = await withCookie(
      request(app).delete(`/api/v1/users/${newId()}`),
      execCookie,
      ORIGIN,
    );
    expect(forbidden.status).toBe(403);

    const unknown = await withCookie(
      request(app).delete(`/api/v1/users/${newId()}`),
      adminCookie,
      ORIGIN,
    );
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("NOT_FOUND");

    const activeId = await createUserId({
      email: "delete-active@test.local",
      password: "DeleteActivePass123!",
      role: "EDITOR",
    });
    const active = await withCookie(request(app).delete(`/api/v1/users/${activeId}`), adminCookie, ORIGIN);
    expect(active.status).toBe(409);
    expect(active.body.error).toEqual({
      code: "CONFLICT",
      message: "Deactivate the user before deleting",
    });
    expect(await prisma.user.findUnique({ where: { id: activeId } })).not.toBeNull();
  });

  it("DELETE refuses a deactivated user with business records and reports only non-zero counts", async () => {
    const id = await createUserId({
      email: "delete-records@test.local",
      password: "DeleteRecordsPass123!",
      role: "SALES_EXEC",
    });
    await prisma.user.update({ where: { id }, data: { isActive: false } });
    await prisma.customer.create({
      data: {
        id: newId(),
        name: "Blocking Customer",
        mobile: "9999900001",
        billingAddress: "Faridabad",
        createdBy: id,
      },
    });

    const res = await withCookie(request(app).delete(`/api/v1/users/${id}`), adminCookie, ORIGIN);
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({
      code: "CONFLICT",
      message: "User has business records and cannot be deleted",
      details: { records: { customers: 1 } },
    });
    expect(await prisma.user.findUnique({ where: { id } })).not.toBeNull();
  });

  it("DELETE refuses a deactivated user who only owns a customer (ownerId) without creating it", async () => {
    const id = await createUserId({
      email: "delete-owner-only@test.local",
      password: "DeleteOwnerOnlyPass123!",
      role: "SALES_EXEC",
    });
    await prisma.user.update({ where: { id }, data: { isActive: false } });
    await prisma.customer.create({
      data: {
        id: newId(),
        name: "Owner Only Customer",
        mobile: "9999900002",
        billingAddress: "Faridabad",
        ownerId: id,
        createdBy: adminId,
      },
    });

    const res = await withCookie(request(app).delete(`/api/v1/users/${id}`), adminCookie, ORIGIN);
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({
      code: "CONFLICT",
      message: "User has business records and cannot be deleted",
      details: { records: { customers: 1 } },
    });
    expect(await prisma.user.findUnique({ where: { id } })).not.toBeNull();
  });

  it("DELETE removes a deactivated user with no records, cascades children, keeps audit history with NULL actor", async () => {
    const email = "delete-ok@test.local";
    const password = "DeleteOkPass123!";
    const id = await createUserId({
      email,
      password,
      role: "DISPATCH",
      phone: "+919990003333",
    });
    // Real login creates a session and an audit row with actorId = target.
    await login(app, email, password, ORIGIN);
    await prisma.user.update({ where: { id }, data: { isActive: false } });
    await prisma.device.create({
      data: {
        id: newId(),
        userId: id,
        platform: "ANDROID",
        deviceId: "dev-delete-ok",
        fcmToken: "fcm-delete-ok",
        lastSeenAt: new Date(),
      },
    });
    await prisma.idempotencyKey.create({
      data: {
        key: "idem-delete-ok",
        userId: id,
        endpoint: "POST /api/v1/visits",
        entityType: "visit",
        entityId: newId(),
        statusCode: 201,
      },
    });
    await prisma.notification.create({
      data: {
        id: newId(),
        userId: id,
        type: "system",
        title: "Hello",
        body: "World",
      },
    });
    const loginAudit = await prisma.auditLog.findFirstOrThrow({
      where: { actorId: id, action: "auth.login" },
    });

    const res = await withCookie(request(app).delete(`/api/v1/users/${id}`), adminCookie, ORIGIN);
    expect(res.status).toBe(204);
    expect(res.text).toBe("");

    expect(await prisma.user.findUnique({ where: { id } })).toBeNull();
    expect(await prisma.session.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.refreshToken.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.device.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.idempotencyKey.count({ where: { userId: id } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: id } })).toBe(0);

    const preserved = await prisma.auditLog.findUniqueOrThrow({ where: { id: loginAudit.id } });
    expect(preserved.actorId).toBeNull();
    expect(preserved.actorName).toBe(loginAudit.actorName);
    expect(preserved.actorRole).toBe("DISPATCH");

    const deletedAudit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "user.deleted", entityId: id },
    });
    expect(deletedAudit.actorId).toBe(adminId);
    expect(deletedAudit.entityType).toBe("user");
    expect(deletedAudit.meta).toEqual({
      email,
      phone: "+919990003333",
      role: "DISPATCH",
    });
  });
});
