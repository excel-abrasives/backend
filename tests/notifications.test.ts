import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { hashPassword } from "../src/services/auth.js";
import { resetDb } from "./db.js";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";

const USER_A_EMAIL = "notif-a@test.local";
const USER_A_PASSWORD = "NotifUserAPass123!";
const USER_B_EMAIL = "notif-b@test.local";
const USER_B_PASSWORD = "NotifUserBPass123!";

let app: Express;
let userAId: string;
let userBId: string;
let userACookie: string;
let userBCookie: string;

const NOTIFICATION_KEYS = [
  "id",
  "type",
  "title",
  "body",
  "entityType",
  "entityId",
  "readAt",
  "createdAt",
].sort();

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

function anonMutation(req: request.Test): request.Test {
  return req.set("X-Requested-With", "fetch").set("Origin", ORIGIN);
}

async function seedNotification(input: {
  userId: string;
  type?: string;
  title?: string;
  body?: string;
  entityType?: string | null;
  entityId?: string | null;
  readAt?: Date | null;
  createdAt: Date;
}): Promise<string> {
  const id = newId();
  await prisma.notification.create({
    data: {
      id,
      userId: input.userId,
      type: input.type ?? "payment.claim_raised",
      title: input.title ?? "New payment claim",
      body: input.body ?? "Rs. 100.00 claimed on EA/PI/2026-27/0001",
      entityType: input.entityType ?? "payment",
      entityId: input.entityId ?? null,
      readAt: input.readAt ?? null,
      createdAt: input.createdAt,
    },
  });
  return id;
}

async function registerDevice(
  cookie: string,
  body: Record<string, unknown>,
): Promise<request.Response> {
  return withCookie(request(app).post(`${API}/devices`), cookie).send(body);
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  userAId = newId();
  await prisma.user.create({
    data: {
      id: userAId,
      name: "User A",
      email: USER_A_EMAIL,
      phone: null,
      passwordHash: await hashPassword(USER_A_PASSWORD),
      role: "SALES_EXEC",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });
  userBId = newId();
  await prisma.user.create({
    data: {
      id: userBId,
      name: "User B",
      email: USER_B_EMAIL,
      phone: null,
      passwordHash: await hashPassword(USER_B_PASSWORD),
      role: "SALES_EXEC",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });

  userACookie = await login(USER_A_EMAIL, USER_A_PASSWORD);
  userBCookie = await login(USER_B_EMAIL, USER_B_PASSWORD);
});

describe("Authentication", () => {
  it("returns 401 for notifications and devices without a session", async () => {
    const list = await request(app).get(`${API}/notifications`);
    expect(list.status).toBe(401);
    expect(list.body.error.code).toBe("UNAUTHENTICATED");

    const read = await anonMutation(
      request(app).post(`${API}/notifications/x/read`),
    ).send();
    expect(read.status).toBe(401);

    const readAll = await anonMutation(
      request(app).post(`${API}/notifications/read-all`),
    ).send();
    expect(readAll.status).toBe(401);

    const clearAll = await anonMutation(
      request(app).delete(`${API}/notifications`),
    ).send();
    expect(clearAll.status).toBe(401);
    expect(clearAll.body.error.code).toBe("UNAUTHENTICATED");

    const register = await anonMutation(request(app).post(`${API}/devices`)).send({
      fcmToken: "tok",
      platform: "ANDROID",
      deviceId: "dev",
    });
    expect(register.status).toBe(401);

    const unregister = await anonMutation(
      request(app).delete(`${API}/devices/x`),
    ).send();
    expect(unregister.status).toBe(401);
  });
});

describe("GET /api/v1/notifications", () => {
  it("lists only the caller's notifications newest first with unreadCount, filter and pagination", async () => {
    await prisma.notification.deleteMany({});

    const entityId = newId();
    const n1 = await seedNotification({
      userId: userAId,
      title: "One",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const n2 = await seedNotification({
      userId: userAId,
      title: "Two",
      readAt: new Date("2026-01-05T00:00:00.000Z"),
      createdAt: new Date("2026-01-02T00:00:00.000Z"),
    });
    const n3 = await seedNotification({
      userId: userAId,
      title: "Three",
      entityId,
      createdAt: new Date("2026-01-03T00:00:00.000Z"),
    });
    const other = await seedNotification({
      userId: userBId,
      title: "Other user's",
      createdAt: new Date("2026-01-04T00:00:00.000Z"),
    });

    const all = await withCookie(request(app).get(`${API}/notifications`), userACookie);
    expect(all.status).toBe(200);
    expect(all.body.items.map((n: { id: string }) => n.id)).toEqual([n3, n2, n1]);
    expect(all.body.unreadCount).toBe(2);
    expect(all.body.nextCursor).toBeNull();
    expect(Object.keys(all.body.items[0]).sort()).toEqual(NOTIFICATION_KEYS);
    expect(all.body.items[0]).toMatchObject({
      id: n3,
      type: "payment.claim_raised",
      title: "Three",
      entityType: "payment",
      entityId,
      readAt: null,
      createdAt: "2026-01-03T00:00:00.000Z",
    });
    expect(all.body.items.map((n: { id: string }) => n.id)).not.toContain(other);

    const unread = await withCookie(
      request(app).get(`${API}/notifications?unread=true`),
      userACookie,
    );
    expect(unread.status).toBe(200);
    expect(unread.body.items.map((n: { id: string }) => n.id)).toEqual([n3, n1]);
    // unreadCount ignores the filter.
    expect(unread.body.unreadCount).toBe(2);

    const unreadFalse = await withCookie(
      request(app).get(`${API}/notifications?unread=false`),
      userACookie,
    );
    expect(unreadFalse.status).toBe(200);
    expect(unreadFalse.body.items).toHaveLength(3);
    expect(unreadFalse.body.unreadCount).toBe(2);

    const page1 = await withCookie(
      request(app).get(`${API}/notifications?limit=2`),
      userACookie,
    );
    expect(page1.status).toBe(200);
    expect(page1.body.items.map((n: { id: string }) => n.id)).toEqual([n3, n2]);
    expect(page1.body.unreadCount).toBe(2);
    expect(typeof page1.body.nextCursor).toBe("string");

    const page2 = await withCookie(
      request(app).get(`${API}/notifications?limit=2&cursor=${page1.body.nextCursor}`),
      userACookie,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items.map((n: { id: string }) => n.id)).toEqual([n1]);
    expect(page2.body.nextCursor).toBeNull();
    expect(page2.body.unreadCount).toBe(2);

    const userBList = await withCookie(
      request(app).get(`${API}/notifications`),
      userBCookie,
    );
    expect(userBList.body.items.map((n: { id: string }) => n.id)).toEqual([other]);
    expect(userBList.body.unreadCount).toBe(1);
  });

  it("rejects invalid query params, cursors and limits with 400", async () => {
    const unknown = await withCookie(
      request(app).get(`${API}/notifications?foo=bar`),
      userACookie,
    );
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details.foo).toBeDefined();

    const badUnread = await withCookie(
      request(app).get(`${API}/notifications?unread=yes`),
      userACookie,
    );
    expect(badUnread.status).toBe(400);
    expect(badUnread.body.error.details.unread).toBeDefined();

    const badCursor = await withCookie(
      request(app).get(`${API}/notifications?cursor=not-a-cursor!`),
      userACookie,
    );
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.details.cursor).toBe("Invalid cursor");

    for (const limit of ["0", "101", "abc"]) {
      const res = await withCookie(
        request(app).get(`${API}/notifications?limit=${limit}`),
        userACookie,
      );
      expect(res.status).toBe(400);
      expect(res.body.error.details.limit).toBeDefined();
    }
  });
});

describe("POST /api/v1/notifications/:id/read and /read-all", () => {
  it("marks the caller's notification read idempotently and hides other users' rows", async () => {
    await prisma.notification.deleteMany({});
    const own = await seedNotification({
      userId: userAId,
      createdAt: new Date("2026-02-01T00:00:00.000Z"),
    });
    const others = await seedNotification({
      userId: userBId,
      createdAt: new Date("2026-02-01T00:00:00.000Z"),
    });

    const first = await withCookie(
      request(app).post(`${API}/notifications/${own}/read`),
      userACookie,
    ).send();
    expect(first.status).toBe(204);
    expect(first.text).toBe("");

    const afterFirst = await prisma.notification.findUniqueOrThrow({ where: { id: own } });
    expect(afterFirst.readAt).not.toBeNull();

    const second = await withCookie(
      request(app).post(`${API}/notifications/${own}/read`),
      userACookie,
    ).send();
    expect(second.status).toBe(204);
    const afterSecond = await prisma.notification.findUniqueOrThrow({ where: { id: own } });
    expect(afterSecond.readAt!.getTime()).toBe(afterFirst.readAt!.getTime());

    const list = await withCookie(request(app).get(`${API}/notifications`), userACookie);
    expect(list.body.unreadCount).toBe(0);

    const forbidden = await withCookie(
      request(app).post(`${API}/notifications/${others}/read`),
      userACookie,
    ).send();
    expect(forbidden.status).toBe(404);
    expect(forbidden.body.error.code).toBe("NOT_FOUND");
    const stillUnread = await prisma.notification.findUniqueOrThrow({ where: { id: others } });
    expect(stillUnread.readAt).toBeNull();

    const missing = await withCookie(
      request(app).post(`${API}/notifications/${newId()}/read`),
      userACookie,
    ).send();
    expect(missing.status).toBe(404);
  });

  it("read-all marks only the caller's unread notifications read", async () => {
    await prisma.notification.deleteMany({});
    const a1 = await seedNotification({
      userId: userAId,
      createdAt: new Date("2026-03-01T00:00:00.000Z"),
    });
    const a2 = await seedNotification({
      userId: userAId,
      createdAt: new Date("2026-03-02T00:00:00.000Z"),
    });
    const b1 = await seedNotification({
      userId: userBId,
      createdAt: new Date("2026-03-01T00:00:00.000Z"),
    });

    const first = await withCookie(
      request(app).post(`${API}/notifications/read-all`),
      userACookie,
    ).send();
    expect(first.status).toBe(204);

    const aRows = await prisma.notification.findMany({ where: { userId: userAId } });
    expect(aRows).toHaveLength(2);
    expect(new Set(aRows.map((r) => r.id))).toEqual(new Set([a1, a2]));
    for (const row of aRows) expect(row.readAt).not.toBeNull();

    const bRow = await prisma.notification.findUniqueOrThrow({ where: { id: b1 } });
    expect(bRow.readAt).toBeNull();

    const second = await withCookie(
      request(app).post(`${API}/notifications/read-all`),
      userACookie,
    ).send();
    expect(second.status).toBe(204);
  });
});

describe("Devices API", () => {
  it("registers (upserts) a device and scopes rows per user/fcmToken", async () => {
    await prisma.device.deleteMany({});

    const create = await registerDevice(userACookie, {
      fcmToken: "  token-abc  ",
      platform: "ANDROID",
      deviceId: " device-1 ",
      appVersion: " 1.2.0 ",
    });
    expect(create.status).toBe(200);
    expect(Object.keys(create.body)).toEqual(["id"]);
    const deviceId = create.body.id as string;

    const row = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(row).toMatchObject({
      userId: userAId,
      platform: "ANDROID",
      fcmToken: "token-abc",
      deviceId: "device-1",
      appVersion: "1.2.0",
    });
    expect(row.lastSeenAt).toBeInstanceOf(Date);

    const update = await registerDevice(userACookie, {
      fcmToken: "token-abc",
      platform: "ANDROID",
      deviceId: "device-2",
      appVersion: "1.3.0",
    });
    expect(update.status).toBe(200);
    expect(update.body.id).toBe(deviceId);
    expect(await prisma.device.count({ where: { userId: userAId } })).toBe(1);
    const updatedRow = await prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(updatedRow).toMatchObject({ deviceId: "device-2", appVersion: "1.3.0" });

    const otherUser = await registerDevice(userBCookie, {
      fcmToken: "token-abc",
      platform: "ANDROID",
      deviceId: "device-1",
    });
    expect(otherUser.status).toBe(200);
    expect(otherUser.body.id).not.toBe(deviceId);
    expect(await prisma.device.count({ where: { fcmToken: "token-abc" } })).toBe(2);
    const otherRow = await prisma.device.findUniqueOrThrow({
      where: { id: otherUser.body.id },
    });
    expect(otherRow.appVersion).toBeNull();
  });

  it("validates the device registration body strictly", async () => {
    const cases: Array<{ body: Record<string, unknown>; detail: string }> = [
      { body: { platform: "ANDROID", deviceId: "d" }, detail: "fcmToken" },
      {
        body: { fcmToken: "  ", platform: "ANDROID", deviceId: "d" },
        detail: "fcmToken",
      },
      {
        body: { fcmToken: "t", platform: "IOS", deviceId: "d" },
        detail: "platform",
      },
      { body: { fcmToken: "t", platform: "ANDROID" }, detail: "deviceId" },
      {
        body: { fcmToken: "t", platform: "ANDROID", deviceId: "d", extra: 1 },
        detail: "extra",
      },
      {
        body: {
          fcmToken: "t",
          platform: "ANDROID",
          deviceId: "d",
          appVersion: "v".repeat(41),
        },
        detail: "appVersion",
      },
    ];

    for (const c of cases) {
      const res = await registerDevice(userACookie, c.body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details[c.detail]).toBeDefined();
    }
  });

  it("deletes only the caller's device and returns 404 otherwise", async () => {
    await prisma.device.deleteMany({});
    const registered = await registerDevice(userACookie, {
      fcmToken: "delete-me",
      platform: "ANDROID",
      deviceId: "device-del",
    });
    expect(registered.status).toBe(200);
    const id = registered.body.id as string;

    const otherDelete = await withCookie(
      request(app).delete(`${API}/devices/${id}`),
      userBCookie,
    ).send();
    expect(otherDelete.status).toBe(404);
    expect(await prisma.device.count({ where: { id } })).toBe(1);

    const ownDelete = await withCookie(
      request(app).delete(`${API}/devices/${id}`),
      userACookie,
    ).send();
    expect(ownDelete.status).toBe(204);
    expect(await prisma.device.count({ where: { id } })).toBe(0);

    const repeat = await withCookie(
      request(app).delete(`${API}/devices/${id}`),
      userACookie,
    ).send();
    expect(repeat.status).toBe(404);
  });
});

describe("P17 hardening: strict empty body on read actions", () => {
  it("read-all accepts no body and {} but rejects unknown fields", async () => {
    await prisma.notification.deleteMany({ where: { userId: userAId } });
    await seedNotification({
      userId: userAId,
      createdAt: new Date("2026-02-01T00:00:00.000Z"),
    });

    const noBody = await withCookie(
      request(app).post(`${API}/notifications/read-all`),
      userACookie,
    ).send();
    expect(noBody.status).toBe(204);

    const empty = await withCookie(
      request(app).post(`${API}/notifications/read-all`),
      userACookie,
    ).send({});
    expect(empty.status).toBe(204);

    const extra = await withCookie(
      request(app).post(`${API}/notifications/read-all`),
      userACookie,
    ).send({ extra: 1 });
    expect(extra.status).toBe(400);
    expect(extra.body.error.code).toBe("VALIDATION_ERROR");
    expect(extra.body.error.details.extra).toBe("Unknown field");
  });

  it(":id/read accepts no body and {} but rejects unknown fields", async () => {
    await prisma.notification.deleteMany({ where: { userId: userAId } });
    const id1 = await seedNotification({
      userId: userAId,
      createdAt: new Date("2026-02-02T00:00:00.000Z"),
    });
    const id2 = await seedNotification({
      userId: userAId,
      createdAt: new Date("2026-02-03T00:00:00.000Z"),
    });

    const noBody = await withCookie(
      request(app).post(`${API}/notifications/${id1}/read`),
      userACookie,
    ).send();
    expect(noBody.status).toBe(204);

    const empty = await withCookie(
      request(app).post(`${API}/notifications/${id2}/read`),
      userACookie,
    ).send({});
    expect(empty.status).toBe(204);

    const id3 = await seedNotification({
      userId: userAId,
      createdAt: new Date("2026-02-04T00:00:00.000Z"),
    });
    const extra = await withCookie(
      request(app).post(`${API}/notifications/${id3}/read`),
      userACookie,
    ).send({ extra: true });
    expect(extra.status).toBe(400);
    expect(extra.body.error.code).toBe("VALIDATION_ERROR");
    expect(extra.body.error.details.extra).toBe("Unknown field");

    const row = await prisma.notification.findUniqueOrThrow({ where: { id: id3 } });
    expect(row.readAt).toBeNull();
  });
});

describe("DELETE /api/v1/notifications (D-55 clear all read)", () => {
  it("deletes only the caller's read notifications; unread are preserved; idempotent 204", async () => {
    await prisma.notification.deleteMany({});
    const readA = await seedNotification({
      userId: userAId,
      readAt: new Date("2026-04-01T00:00:00.000Z"),
      createdAt: new Date("2026-04-01T00:00:00.000Z"),
    });
    const unreadA = await seedNotification({
      userId: userAId,
      createdAt: new Date("2026-04-02T00:00:00.000Z"),
    });
    const readB = await seedNotification({
      userId: userBId,
      readAt: new Date("2026-04-01T00:00:00.000Z"),
      createdAt: new Date("2026-04-01T00:00:00.000Z"),
    });

    const first = await withCookie(
      request(app).delete(`${API}/notifications`),
      userACookie,
    ).send();
    expect(first.status).toBe(204);
    expect(first.text).toBe("");

    const remainingA = await prisma.notification.findMany({ where: { userId: userAId } });
    expect(remainingA.map((r) => r.id)).toEqual([unreadA]);
    expect(await prisma.notification.count({ where: { id: readA } })).toBe(0);
    expect(await prisma.notification.count({ where: { id: readB } })).toBe(1);

    const repeat = await withCookie(
      request(app).delete(`${API}/notifications`),
      userACookie,
    ).send();
    expect(repeat.status).toBe(204);
    expect(await prisma.notification.count({ where: { userId: userAId } })).toBe(1);
  });

  it("clears the whole inbox once everything is read and accepts empty/{} bodies only", async () => {
    await prisma.notification.deleteMany({});
    await seedNotification({
      userId: userAId,
      readAt: new Date("2026-04-05T00:00:00.000Z"),
      createdAt: new Date("2026-04-05T00:00:00.000Z"),
    });
    await seedNotification({
      userId: userAId,
      readAt: new Date("2026-04-06T00:00:00.000Z"),
      createdAt: new Date("2026-04-06T00:00:00.000Z"),
    });
    const other = await seedNotification({
      userId: userBId,
      readAt: new Date("2026-04-06T00:00:00.000Z"),
      createdAt: new Date("2026-04-06T00:00:00.000Z"),
    });

    const withBody = await withCookie(
      request(app).delete(`${API}/notifications`),
      userACookie,
    ).send({ extra: 1 });
    expect(withBody.status).toBe(400);
    expect(withBody.body.error.code).toBe("VALIDATION_ERROR");
    expect(withBody.body.error.details.extra).toBe("Unknown field");
    expect(await prisma.notification.count({ where: { userId: userAId } })).toBe(2);

    const empty = await withCookie(
      request(app).delete(`${API}/notifications`),
      userACookie,
    ).send({});
    expect(empty.status).toBe(204);
    expect(await prisma.notification.count({ where: { userId: userAId } })).toBe(0);
    expect(await prisma.notification.count({ where: { id: other } })).toBe(1);

    const again = await withCookie(
      request(app).delete(`${API}/notifications`),
      userACookie,
    ).send();
    expect(again.status).toBe(204);
  });
});
