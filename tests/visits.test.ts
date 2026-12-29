import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { resetDb } from "./db.js";
import { withCookie, login, createUserDirect } from "./helpers.ts";

const ORIGIN = "http://localhost:5173";
const API = "/api/v1";

const EXEC1_EMAIL = "visits-exec1@test.local";
const EXEC1_PASSWORD = "VisitsExec1Pass123!";
const EXEC2_EMAIL = "visits-exec2@test.local";
const EXEC2_PASSWORD = "VisitsExec2Pass123!";
const MANAGER_EMAIL = "visits-manager@test.local";
const MANAGER_PASSWORD = "VisitsManagerPass123!";

let app: Express;
let exec1Id: string;
let exec1Name: string;
let exec2Id: string;
let exec1Cookie: string;
let exec2Cookie: string;
let managerCookie: string;
let baseCustomerId: string;

// Minimal JPEG with SOF0 dimensions 1280x720 (matches photoFields defaults).
const JPEG_BUFFER = Buffer.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0xd0, 0x05, 0x00, 0x00,
]);

const VISIT_KEYS = [
  "id",
  "exec",
  "customerId",
  "customer",
  "placeName",
  "lat",
  "lng",
  "accuracyM",
  "notes",
  "checkedInAt",
  "checkedOutAt",
  "receivedAt",
  "createdAt",
  "photos",
].sort();

const LIST_ITEM_KEYS = [
  "id",
  "exec",
  "customerId",
  "customer",
  "placeName",
  "lat",
  "lng",
  "accuracyM",
  "notes",
  "checkedInAt",
  "checkedOutAt",
  "receivedAt",
  "createdAt",
  "photoCount",
  "syncState",
].sort();

const PHOTO_KEYS = [
  "id",
  "takenAtDevice",
  "lat",
  "lng",
  "accuracyM",
  "deviceId",
  "width",
  "height",
  "bytes",
  "sha256",
  "receivedAt",
  "fileUrl",
].sort();
async function createCustomerDirect(
  createdBy: string,
  name?: string,
  ownerId: string | null = createdBy,
): Promise<string> {
  const id = newId();
  await prisma.customer.create({
    data: {
      id,
      name: name ?? `Customer ${id}`,
      contacts: {
        create: [
          {
            id: newId(),
            name: "Ravi Kumar",
            mobile: "9876500001",
            email: "buyer@example.test",
            sortIndex: 0,
          },
        ],
      },
      mobile: "9876500001",
      email: "buyer@example.test",
      billingAddress: "12 Industrial Area, Faridabad",
      gstin: "06ABCDE1234F1Z5",
      stateCode: "06",
      dispatchRule: "ADVANCE",
      advancePctDefault: new Prisma.Decimal("50"),
      ownerId,
      createdBy,
    },
  });
  return id;
}

function visitBody(overrides: Record<string, unknown> = {}) {
  return {
    placeName: "Site A",
    lat: "28.4089123",
    lng: "77.3177894",
    accuracyM: "5.5",
    notes: "Gate closed",
    checkedInAt: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

async function createVisit(
  cookie: string,
  overrides: Record<string, unknown> = {},
): Promise<request.Response> {
  return withCookie(request(app).post(`${API}/visits`), cookie, ORIGIN).send(visitBody(overrides));
}

function photoFields(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    takenAtDevice: "2026-12-01T10:05:00.000Z",
    lat: "28.4089123",
    lng: "77.3177894",
    accuracyM: "5.5",
    deviceId: "device-1",
    width: "1280",
    height: "720",
    ...overrides,
  };
}

function uploadPhoto(
  cookie: string,
  visitId: string,
  options: {
    buffer?: Buffer;
    fields?: Record<string, string>;
    idemKey?: string;
    omitFile?: boolean;
  } = {},
): request.Test {
  let req = withCookie(request(app).post(`${API}/visits/${visitId}/photos`), cookie, ORIGIN);
  if (options.idemKey !== undefined) req = req.set("Idempotency-Key", options.idemKey);
  const fields = options.fields ?? photoFields();
  for (const [key, value] of Object.entries(fields)) {
    req = req.field(key, value);
  }
  if (!options.omitFile) {
    req = req.attach("file", options.buffer ?? JPEG_BUFFER, {
      filename: "photo.jpg",
      contentType: "image/jpeg",
    });
  }
  return req;
}

function binaryGet(url: string, cookie?: string) {
  let req = request(app).get(url);
  if (cookie) req = req.set("Cookie", cookie);
  return req
    .buffer(true)
    .parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => callback(null, Buffer.concat(chunks)));
    });
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  const exec1 = await createUserDirect({
    email: EXEC1_EMAIL,
    password: EXEC1_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["sales.work"],
    name: "Exec One",
  });
  exec1Id = exec1.id;
  exec1Name = exec1.name;
  const exec2 = await createUserDirect({
    email: EXEC2_EMAIL,
    password: EXEC2_PASSWORD,
    role: "SALES_EXEC",
    permissions: ["sales.work"],
    name: "Exec Two",
  });
  exec2Id = exec2.id;
  await createUserDirect({
    email: MANAGER_EMAIL,
    password: MANAGER_PASSWORD,
    role: "MANAGER",
    permissions: ["visits.view_all", "proformas.view_all", "sales.work"],
    name: "Meera Manager",
  });

  exec1Cookie = await login(app, EXEC1_EMAIL, EXEC1_PASSWORD, ORIGIN);
  exec2Cookie = await login(app, EXEC2_EMAIL, EXEC2_PASSWORD, ORIGIN);
  managerCookie = await login(app, MANAGER_EMAIL, MANAGER_PASSWORD, ORIGIN);

  baseCustomerId = await createCustomerDirect(exec1Id, "Base Customer");
});

describe("Visits authentication", () => {
  it("rejects unauthenticated requests", async () => {
    expect((await request(app).get(`${API}/visits`)).status).toBe(401);
    const create = await request(app)
      .post(`${API}/visits`)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send(visitBody());
    expect(create.status).toBe(401);
    expect((await request(app).get(`${API}/visits/abc`)).status).toBe(401);
    const patch = await request(app)
      .patch(`${API}/visits/abc`)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .send({ notes: "x" });
    expect(patch.status).toBe(401);
    const photo = await request(app)
      .post(`${API}/visits/abc/photos`)
      .set("X-Requested-With", "fetch")
      .set("Origin", ORIGIN)
      .attach("file", JPEG_BUFFER, { filename: "p.jpg", contentType: "image/jpeg" });
    expect(photo.status).toBe(401);
    expect((await request(app).get(`${API}/visits/photos/abc/file`)).status).toBe(401);
  });
});

describe("POST /api/v1/visits (check-in)", () => {
  it("creates a visit with the exact shape, numeric coordinates and server receivedAt", async () => {
    const before = Date.now();
    const res = await createVisit(exec1Cookie, {
      placeName: "  Site A  ",
      lat: 28.4089123,
      lng: "77.3177894",
      accuracyM: "5.5",
      notes: "   ",
      checkedInAt: "2026-12-01T10:00:00.000Z",
    });
    const after = Date.now();

    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(VISIT_KEYS);
    expect(res.body).toMatchObject({
      exec: { id: exec1Id, name: exec1Name },
      customerId: null,
      customer: null,
      placeName: "Site A",
      lat: 28.4089123,
      lng: 77.3177894,
      accuracyM: 5.5,
      notes: null,
      checkedInAt: "2026-12-01T10:00:00.000Z",
      checkedOutAt: null,
      photos: [],
    });
    expect(typeof res.body.lat).toBe("number");
    expect(typeof res.body.lng).toBe("number");
    expect(typeof res.body.accuracyM).toBe("number");
    expect(res.body.createdAt).toBe(res.body.receivedAt);
    const received = new Date(res.body.receivedAt).getTime();
    expect(received).toBeGreaterThanOrEqual(before - 1000);
    expect(received).toBeLessThanOrEqual(after + 1000);

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "visit.created", entityId: res.body.id },
    });
    expect(auditRow.actorId).toBe(exec1Id);
    expect(auditRow.entityType).toBe("visit");
    expect(auditRow.meta).toEqual({ placeName: "Site A", customerId: null });
  });

  it("links an existing customer and stores empty optional fields as null", async () => {
    const res = await createVisit(exec1Cookie, {
      customerId: baseCustomerId,
      accuracyM: "",
    });
    expect(res.status).toBe(201);
    expect(res.body.customerId).toBe(baseCustomerId);
    expect(res.body.customer).toEqual({ id: baseCustomerId, name: "Base Customer" });
    expect(res.body.accuracyM).toBeNull();
  });

  it("rejects unknown customers and invalid bodies with 400", async () => {
    const unknown = await createVisit(exec1Cookie, {
      customerId: "01J00000000000000000000000",
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe("VALIDATION_ERROR");
    expect(unknown.body.error.details.customerId).toBe("Unknown customer");

    const badDate = await createVisit(exec1Cookie, { checkedInAt: "not-a-date" });
    expect(badDate.status).toBe(400);
    expect(badDate.body.error.details.checkedInAt).toBeTruthy();

    const dateOnly = await createVisit(exec1Cookie, { checkedInAt: "2026-12-01" });
    expect(dateOnly.status).toBe(400);
    expect(dateOnly.body.error.details.checkedInAt).toBeTruthy();

    const badLat = await createVisit(exec1Cookie, { lat: "91" });
    expect(badLat.status).toBe(400);
    expect(badLat.body.error.details.lat).toBeTruthy();

    const tooManyDecimals = await createVisit(exec1Cookie, { lat: "28.12345678" });
    expect(tooManyDecimals.status).toBe(400);
    expect(tooManyDecimals.body.error.details.lat).toBeTruthy();

    const badAccuracy = await createVisit(exec1Cookie, { accuracyM: "-1" });
    expect(badAccuracy.status).toBe(400);
    expect(badAccuracy.body.error.details.accuracyM).toBeTruthy();

    const missingPlace = await createVisit(exec1Cookie, { placeName: "   " });
    expect(missingPlace.status).toBe(400);
    expect(missingPlace.body.error.details.placeName).toBeTruthy();

    const unknownField = await createVisit(exec1Cookie, { extra: "nope" });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error.details.extra).toBe("Unknown field");
  });

  it("replays an idempotent check-in without creating a duplicate or second audit row", async () => {
    const key = "visit-create-idem-1";
    const body = visitBody({ placeName: "Idempotent Site" });
    const first = await withCookie(request(app).post(`${API}/visits`), exec1Cookie, ORIGIN)
      .set("Idempotency-Key", key)
      .send(body);
    const second = await withCookie(request(app).post(`${API}/visits`), exec1Cookie, ORIGIN)
      .set("Idempotency-Key", key)
      .send(body);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.receivedAt).toBe(first.body.receivedAt);

    expect(await prisma.visit.count({ where: { id: first.body.id } })).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { action: "visit.created", entityId: first.body.id },
      }),
    ).toBe(1);
  });
});

describe("GET /api/v1/visits (list)", () => {
  it("scopes execs to their own visits and lets visits.view_all see all", async () => {
    const customerId = await createCustomerDirect(exec1Id, "Scope Customer");
    const otherCustomerId = await createCustomerDirect(exec2Id, "Scope Customer Two");
    const v1 = await createVisit(exec1Cookie, { customerId, placeName: "Exec1 Site" });
    const v2 = await createVisit(exec2Cookie, {
      customerId: otherCustomerId,
      placeName: "Exec2 Site",
    });
    const v3 = await createVisit(managerCookie, {
      customerId: otherCustomerId,
      placeName: "Manager Site",
    });
    expect([v1.status, v2.status, v3.status]).toEqual([201, 201, 201]);

    const exec1List = await withCookie(
      request(app).get(`${API}/visits?customerId=${customerId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(exec1List.status).toBe(200);
    expect(exec1List.body.items.map((v: { id: string }) => v.id)).toEqual([v1.body.id]);
    expect(exec1List.body.nextCursor).toBeNull();

    const exec2Foreign = await withCookie(
      request(app).get(`${API}/visits?customerId=${customerId}`),
      exec2Cookie,
      ORIGIN,
    );
    expect(exec2Foreign.status).toBe(200);
    expect(exec2Foreign.body.items).toEqual([]);

    const allExec1 = await withCookie(request(app).get(`${API}/visits`), exec1Cookie, ORIGIN);
    expect(allExec1.status).toBe(200);
    for (const item of allExec1.body.items) {
      expect(item.exec.id).toBe(exec1Id);
    }
    expect(allExec1.body.items.map((v: { id: string }) => v.id)).toContain(v1.body.id);
    expect(allExec1.body.items.map((v: { id: string }) => v.id)).not.toContain(v2.body.id);

    const managerList = await withCookie(
      request(app).get(`${API}/visits?customerId=${customerId}`),
      managerCookie,
      ORIGIN,
    );
    expect(managerList.status).toBe(200);
    expect(managerList.body.items.map((v: { id: string }) => v.id)).toEqual([v1.body.id]);

    const managerOtherCustomer = await withCookie(
      request(app).get(`${API}/visits?customerId=${otherCustomerId}`),
      managerCookie,
      ORIGIN,
    );
    expect(managerOtherCustomer.status).toBe(200);
    expect(new Set(managerOtherCustomer.body.items.map((v: { id: string }) => v.id))).toEqual(
      new Set([v2.body.id, v3.body.id]),
    );

    const item = exec1List.body.items[0];
    expect(Object.keys(item).sort()).toEqual(LIST_ITEM_KEYS);
    expect(item).toMatchObject({
      id: v1.body.id,
      exec: { id: exec1Id, name: exec1Name },
      customerId,
      customer: { id: customerId, name: "Scope Customer" },
      placeName: "Exec1 Site",
      photoCount: 0,
      syncState: null,
    });
    expect(typeof item.lat).toBe("number");
    expect(typeof item.lng).toBe("number");
    expect("photos" in item).toBe(false);

    const otherExec = await withCookie(
      request(app).get(`${API}/visits?execId=${exec2Id}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(otherExec.status).toBe(403);
    expect(otherExec.body.error.code).toBe("FORBIDDEN");

    const ownExecFilter = await withCookie(
      request(app).get(`${API}/visits?execId=${exec1Id}&customerId=${customerId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(ownExecFilter.status).toBe(200);
    expect(ownExecFilter.body.items.map((v: { id: string }) => v.id)).toEqual([v1.body.id]);

    const managerExecFilter = await withCookie(
      request(app).get(`${API}/visits?execId=${exec2Id}&customerId=${otherCustomerId}`),
      managerCookie,
      ORIGIN,
    );
    expect(managerExecFilter.status).toBe(200);
    expect(managerExecFilter.body.items.map((v: { id: string }) => v.id)).toEqual([v2.body.id]);
  });

  it("includes visits on customers I own created by another exec, while checkout/photo stay with the visit exec", async () => {
    const customerId = await createCustomerDirect(exec1Id, "Owner Visibility Customer");
    const otherVisitId = newId();
    await prisma.visit.create({
      data: {
        id: otherVisitId,
        execId: exec2Id,
        customerId,
        placeName: "Other Exec On Owned Customer",
        lat: new Prisma.Decimal("28.4089123"),
        lng: new Prisma.Decimal("77.3177894"),
        checkedInAt: new Date("2026-12-01T10:00:00.000Z"),
        receivedAt: new Date("2026-12-01T10:00:00.000Z"),
      },
    });
    const ownVisit = await createVisit(exec1Cookie, {
      customerId,
      placeName: "My Own Visit",
    });
    expect(ownVisit.status).toBe(201);

    const list = await withCookie(
      request(app).get(`${API}/visits?customerId=${customerId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(list.status).toBe(200);
    expect(new Set(list.body.items.map((v: { id: string }) => v.id))).toEqual(
      new Set([otherVisitId, ownVisit.body.id]),
    );

    const detail = await withCookie(
      request(app).get(`${API}/visits/${otherVisitId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(detail.status).toBe(200);

    const patchOther = await withCookie(
      request(app).patch(`${API}/visits/${otherVisitId}`),
      exec1Cookie,
      ORIGIN,
    ).send({ notes: "Not my visit" });
    expect(patchOther.status).toBe(404);
    expect(patchOther.body.error.code).toBe("NOT_FOUND");

    const uploadOther = await uploadPhoto(exec1Cookie, otherVisitId);
    expect(uploadOther.status).toBe(404);

    const otherUpload = await uploadPhoto(exec2Cookie, otherVisitId);
    expect(otherUpload.status).toBe(201);
    const ownerCanReadFile = await binaryGet(otherUpload.body.fileUrl as string, exec1Cookie);
    expect(ownerCanReadFile.status).toBe(200);
    expect((ownerCanReadFile.body as Buffer).equals(JPEG_BUFFER)).toBe(true);

    const patchOwn = await withCookie(
      request(app).patch(`${API}/visits/${ownVisit.body.id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ notes: "Mine" });
    expect(patchOwn.status).toBe(200);
    expect(patchOwn.body.notes).toBe("Mine");

    const foreignCheckIn = await createVisit(exec2Cookie, {
      customerId,
      placeName: "Foreign Checkin",
    });
    expect(foreignCheckIn.status).toBe(400);
    expect(foreignCheckIn.body.error.code).toBe("VALIDATION_ERROR");
    expect(foreignCheckIn.body.error.details.customerId).toBe("Unknown customer");
  });

  it("filters by customerId and UTC from/to dates and validates query params", async () => {
    const customerId = await createCustomerDirect(exec1Id, "Date Filter Customer", exec2Id);
    const va = await createVisit(exec2Cookie, {
      customerId,
      placeName: "Before",
      checkedInAt: "2024-03-10T23:30:00.000Z",
    });
    const vb = await createVisit(exec2Cookie, {
      customerId,
      placeName: "Start",
      checkedInAt: "2024-03-11T00:00:00.000Z",
    });
    const vc = await createVisit(exec2Cookie, {
      customerId,
      placeName: "Inside",
      checkedInAt: "2024-03-11T12:00:00.000Z",
    });
    const vd = await createVisit(exec2Cookie, {
      customerId,
      placeName: "After",
      checkedInAt: "2024-03-12T00:00:00.000Z",
    });
    expect([va.status, vb.status, vc.status, vd.status]).toEqual([201, 201, 201, 201]);

    const filtered = await withCookie(
      request(app).get(
        `${API}/visits?customerId=${customerId}&from=2024-03-11&to=2024-03-11`,
      ),
      exec2Cookie,
      ORIGIN,
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body.items.map((v: { id: string }) => v.id)).toEqual([
      vc.body.id,
      vb.body.id,
    ]);

    const invalidFrom = await withCookie(
      request(app).get(`${API}/visits?customerId=${customerId}&from=2024-02-30`),
      exec2Cookie,
      ORIGIN,
    );
    expect(invalidFrom.status).toBe(400);
    expect(invalidFrom.body.error.details.from).toBeTruthy();

    const invalidTo = await withCookie(
      request(app).get(`${API}/visits?customerId=${customerId}&to=2024-13-01`),
      exec2Cookie,
      ORIGIN,
    );
    expect(invalidTo.status).toBe(400);
    expect(invalidTo.body.error.details.to).toBeTruthy();

    const unknownQuery = await withCookie(
      request(app).get(`${API}/visits?foo=bar`),
      exec2Cookie,
      ORIGIN,
    );
    expect(unknownQuery.status).toBe(400);
    expect(unknownQuery.body.error.details.foo).toBe("Unknown field");

    const badCursor = await withCookie(
      request(app).get(`${API}/visits?cursor=%%%not-base64`),
      exec2Cookie,
      ORIGIN,
    );
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.details.cursor).toBeTruthy();

    const badLimit = await withCookie(
      request(app).get(`${API}/visits?limit=0`),
      exec2Cookie,
      ORIGIN,
    );
    expect(badLimit.status).toBe(400);
    expect(badLimit.body.error.details.limit).toBeTruthy();
  });

  it("paginates newest-first by checkedInAt with an opaque cursor", async () => {
    const customerId = await createCustomerDirect(exec1Id, "Cursor Customer", exec2Id);
    const v1 = await createVisit(exec2Cookie, {
      customerId,
      checkedInAt: "2024-04-01T10:00:00.000Z",
    });
    const v2 = await createVisit(exec2Cookie, {
      customerId,
      checkedInAt: "2024-04-01T11:00:00.000Z",
    });
    const v3 = await createVisit(exec2Cookie, {
      customerId,
      checkedInAt: "2024-04-01T12:00:00.000Z",
    });
    expect([v1.status, v2.status, v3.status]).toEqual([201, 201, 201]);

    const page1 = await withCookie(
      request(app).get(`${API}/visits?customerId=${customerId}&limit=2`),
      exec2Cookie,
      ORIGIN,
    );
    expect(page1.status).toBe(200);
    expect(page1.body.items.map((v: { id: string }) => v.id)).toEqual([
      v3.body.id,
      v2.body.id,
    ]);
    expect(typeof page1.body.nextCursor).toBe("string");
    expect(page1.body.nextCursor.length).toBeGreaterThan(0);

    const page2 = await withCookie(
      request(app).get(
        `${API}/visits?customerId=${customerId}&limit=2&cursor=${encodeURIComponent(
          page1.body.nextCursor,
        )}`,
      ),
      exec2Cookie,
      ORIGIN,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items.map((v: { id: string }) => v.id)).toEqual([v1.body.id]);
    expect(page2.body.nextCursor).toBeNull();
  });
});

describe("GET and PATCH /api/v1/visits/:id", () => {
  it("returns detail to the owner and visits.view_all; 404 to other execs", async () => {
    const created = await createVisit(exec1Cookie, { placeName: "Detail Site" });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const owner = await withCookie(request(app).get(`${API}/visits/${id}`), exec1Cookie, ORIGIN);
    expect(owner.status).toBe(200);
    expect(Object.keys(owner.body).sort()).toEqual(VISIT_KEYS);
    expect(owner.body.id).toBe(id);
    expect(owner.body.customerId).toBeNull();
    expect(owner.body.customer).toBeNull();
    expect(owner.body.photos).toEqual([]);

    const customerId = await createCustomerDirect(exec1Id, "Detail Customer");
    const linked = await createVisit(exec1Cookie, {
      customerId,
      placeName: "Linked Detail Site",
    });
    expect(linked.status).toBe(201);
    const linkedDetail = await withCookie(
      request(app).get(`${API}/visits/${linked.body.id}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(linkedDetail.status).toBe(200);
    expect(linkedDetail.body.customerId).toBe(customerId);
    expect(linkedDetail.body.customer).toEqual({ id: customerId, name: "Detail Customer" });

    const manager = await withCookie(request(app).get(`${API}/visits/${id}`), managerCookie, ORIGIN);
    expect(manager.status).toBe(200);
    expect(manager.body.id).toBe(id);

    const other = await withCookie(request(app).get(`${API}/visits/${id}`), exec2Cookie, ORIGIN);
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe("NOT_FOUND");

    const missing = await withCookie(
      request(app).get(`${API}/visits/01J00000000000000000000000`),
      exec1Cookie,
      ORIGIN,
    );
    expect(missing.status).toBe(404);
  });

  it("lets only the owner check out and edit notes; clears notes and audits changes", async () => {
    const created = await createVisit(exec1Cookie, {
      placeName: "Patch Site",
      notes: "Initial note",
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const patched = await withCookie(
      request(app).patch(`${API}/visits/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({
      checkedOutAt: "2026-12-01T11:00:00.000Z",
      notes: "Done",
    });
    expect(patched.status).toBe(200);
    expect(patched.body.checkedOutAt).toBe("2026-12-01T11:00:00.000Z");
    expect(patched.body.notes).toBe("Done");
    expect(Object.keys(patched.body).sort()).toEqual(VISIT_KEYS);

    const audit1 = await prisma.auditLog.findMany({
      where: { action: "visit.updated", entityId: id },
      orderBy: { createdAt: "asc" },
    });
    expect(audit1).toHaveLength(1);
    expect(audit1[0]!.actorId).toBe(exec1Id);
    expect(audit1[0]!.meta).toEqual({ fields: ["checkedOutAt", "notes"] });

    const cleared = await withCookie(
      request(app).patch(`${API}/visits/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ notes: "" });
    expect(cleared.status).toBe(200);
    expect(cleared.body.notes).toBeNull();
    expect(cleared.body.checkedOutAt).toBe("2026-12-01T11:00:00.000Z");

    const audit2 = await prisma.auditLog.findMany({
      where: { action: "visit.updated", entityId: id },
      orderBy: { createdAt: "asc" },
    });
    expect(audit2).toHaveLength(2);
    expect(audit2[1]!.meta).toEqual({ fields: ["notes"] });

    const noop = await withCookie(
      request(app).patch(`${API}/visits/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({});
    expect(noop.status).toBe(200);
    expect(
      await prisma.auditLog.count({ where: { action: "visit.updated", entityId: id } }),
    ).toBe(2);

    const otherExec = await withCookie(
      request(app).patch(`${API}/visits/${id}`),
      exec2Cookie,
      ORIGIN,
    ).send({ notes: "Hijack" });
    expect(otherExec.status).toBe(404);

    const manager = await withCookie(
      request(app).patch(`${API}/visits/${id}`),
      managerCookie,
      ORIGIN,
    ).send({ notes: "Manager edit" });
    expect(manager.status).toBe(404);

    const unknown = await withCookie(
      request(app).patch(`${API}/visits/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ extra: 1 });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details.extra).toBe("Unknown field");

    const badDate = await withCookie(
      request(app).patch(`${API}/visits/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ checkedOutAt: "nope" });
    expect(badDate.status).toBe(400);
    expect(badDate.body.error.details.checkedOutAt).toBeTruthy();

    const earlierCheckout = await withCookie(
      request(app).patch(`${API}/visits/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ checkedOutAt: "2026-12-01T09:00:00.000Z" });
    expect(earlierCheckout.status).toBe(400);
    expect(earlierCheckout.body.error.code).toBe("VALIDATION_ERROR");
    expect(earlierCheckout.body.error.details.checkedOutAt).toBeTruthy();

    const clearedCheckout = await withCookie(
      request(app).patch(`${API}/visits/${id}`),
      exec1Cookie,
      ORIGIN,
    ).send({ checkedOutAt: null });
    expect(clearedCheckout.status).toBe(200);
    expect(clearedCheckout.body.checkedOutAt).toBeNull();
  });
});

describe("POST /api/v1/visits/:id/photos and file serving", () => {
  it("uploads a JPEG, stores it under visits/<execId>/<yyyy-mm>/<uuid>.jpg, audits and lists it", async () => {
    const customerId = await createCustomerDirect(exec1Id, "Photo Customer");
    const visit = await createVisit(exec1Cookie, {
      customerId,
      placeName: "Photo Site",
    });
    expect(visit.status).toBe(201);
    const visitId = visit.body.id as string;

    const res = await uploadPhoto(exec1Cookie, visitId);
    expect(res.status).toBe(201);
    expect(Object.keys(res.body).sort()).toEqual(PHOTO_KEYS);
    expect(res.body).toMatchObject({
      takenAtDevice: "2026-12-01T10:05:00.000Z",
      lat: 28.4089123,
      lng: 77.3177894,
      accuracyM: 5.5,
      deviceId: "device-1",
      width: 1280,
      height: 720,
      bytes: JPEG_BUFFER.length,
      sha256: crypto.createHash("sha256").update(JPEG_BUFFER).digest("hex"),
      fileUrl: `/api/v1/visits/photos/${res.body.id}/file`,
    });
    expect(new Date(res.body.receivedAt).toISOString()).toBe(res.body.receivedAt);

    const row = await prisma.visitPhoto.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.visitId).toBe(visitId);
    expect(row.execId).toBe(exec1Id);
    expect(row.storageKey).toMatch(
      new RegExp(
        `^visits/${exec1Id}/${res.body.receivedAt.slice(0, 7)}/[0-9a-f-]{36}\\.jpg$`,
      ),
    );
    expect(row.bytes).toBe(JPEG_BUFFER.length);
    expect(row.sha256).toBe(res.body.sha256);

    const stored = await fs.readFile(path.join(config.STORAGE_DIR, row.storageKey));
    expect(stored.equals(JPEG_BUFFER)).toBe(true);

    const auditRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "visit.photo_uploaded", entityId: res.body.id },
    });
    expect(auditRow.actorId).toBe(exec1Id);
    expect(auditRow.entityType).toBe("visit_photo");
    expect(auditRow.meta).toEqual({ visitId, bytes: JPEG_BUFFER.length });

    const detail = await withCookie(
      request(app).get(`${API}/visits/${visitId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.photos).toHaveLength(1);
    expect(detail.body.photos[0]).toEqual(res.body);

    const list = await withCookie(
      request(app).get(`${API}/visits?customerId=${customerId}`),
      exec1Cookie,
      ORIGIN,
    );
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].photoCount).toBe(1);

    // Empty optional accuracyM becomes null.
    const second = await uploadPhoto(exec1Cookie, visitId, {
      fields: photoFields({ accuracyM: "", takenAtDevice: "2026-12-01T10:06:00.000Z" }),
    });
    expect(second.status).toBe(201);
    expect(second.body.accuracyM).toBeNull();
  });

  it("serves the private JPEG to the owner and visits.view_all only", async () => {
    const visit = await createVisit(exec1Cookie, { placeName: "File Site" });
    expect(visit.status).toBe(201);
    const upload = await uploadPhoto(exec1Cookie, visit.body.id as string);
    expect(upload.status).toBe(201);
    const url = upload.body.fileUrl as string;

    const ownerFile = await binaryGet(url, exec1Cookie);
    expect(ownerFile.status).toBe(200);
    expect(ownerFile.headers["content-type"]).toContain("image/jpeg");
    expect(ownerFile.headers["cache-control"]).toBe("private, max-age=3600");
    expect(ownerFile.headers["x-content-type-options"]).toBe("nosniff");
    expect(Buffer.isBuffer(ownerFile.body)).toBe(true);
    expect((ownerFile.body as Buffer).equals(JPEG_BUFFER)).toBe(true);

    const managerFile = await binaryGet(url, managerCookie);
    expect(managerFile.status).toBe(200);
    expect((managerFile.body as Buffer).equals(JPEG_BUFFER)).toBe(true);

    const otherFile = await withCookie(request(app).get(url), exec2Cookie, ORIGIN);
    expect(otherFile.status).toBe(404);
    expect(otherFile.body.error.code).toBe("NOT_FOUND");

    const missingFile = await withCookie(
      request(app).get(`${API}/visits/photos/01J00000000000000000000000/file`),
      exec1Cookie,
      ORIGIN,
    );
    expect(missingFile.status).toBe(404);
  });

  it("replays an idempotent photo upload without creating a second row", async () => {
    const visit = await createVisit(exec1Cookie, { placeName: "Photo Idem Site" });
    expect(visit.status).toBe(201);
    const visitId = visit.body.id as string;
    const key = "photo-idem-1";

    const first = await uploadPhoto(exec1Cookie, visitId, { idemKey: key });
    const second = await uploadPhoto(exec1Cookie, visitId, { idemKey: key });
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.fileUrl).toBe(first.body.fileUrl);

    expect(await prisma.visitPhoto.count({ where: { visitId } })).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { action: "visit.photo_uploaded", entityId: first.body.id },
      }),
    ).toBe(1);
  });

  it("scopes photo idempotency keys to the visit id (reuse on another visit is 409)", async () => {
    const visit1 = await createVisit(exec1Cookie, { placeName: "Photo Scope One" });
    const visit2 = await createVisit(exec1Cookie, { placeName: "Photo Scope Two" });
    expect(visit1.status).toBe(201);
    expect(visit2.status).toBe(201);
    const key = "photo-cross-visit-key";

    const first = await uploadPhoto(exec1Cookie, visit1.body.id as string, { idemKey: key });
    expect(first.status).toBe(201);

    const cross = await uploadPhoto(exec1Cookie, visit2.body.id as string, { idemKey: key });
    expect(cross.status).toBe(409);
    expect(cross.body.error.code).toBe("CONFLICT");
    expect(await prisma.visitPhoto.count({ where: { visitId: visit2.body.id } })).toBe(0);
  });

  it("rejects non-JPEG, oversized, incomplete and invalid-field uploads", async () => {
    const visit = await createVisit(exec1Cookie, { placeName: "Bad Photo Site" });
    expect(visit.status).toBe(201);
    const visitId = visit.body.id as string;

    const notJpeg = await uploadPhoto(exec1Cookie, visitId, {
      buffer: Buffer.from("hello world"),
      fields: photoFields(),
    });
    expect(notJpeg.status).toBe(400);
    expect(notJpeg.body.error.code).toBe("VALIDATION_ERROR");
    expect(notJpeg.body.error.details.file).toBe("Only JPEG images are allowed");

    const missingFile = await uploadPhoto(exec1Cookie, visitId, { omitFile: true });
    expect(missingFile.status).toBe(400);
    expect(missingFile.body.error.code).toBe("VALIDATION_ERROR");
    expect(missingFile.body.error.details.file).toBeTruthy();

    const big = Buffer.alloc(2 * 1024 * 1024 + 1, 0x41);
    big[0] = 0xff;
    big[1] = 0xd8;
    big[2] = 0xff;
    const oversized = await uploadPhoto(exec1Cookie, visitId, { buffer: big });
    expect(oversized.status).toBe(413);
    expect(oversized.body.error.code).toBe("PAYLOAD_TOO_LARGE");

    const badLat = await uploadPhoto(exec1Cookie, visitId, {
      fields: photoFields({ lat: "91" }),
    });
    expect(badLat.status).toBe(400);
    expect(badLat.body.error.details.lat).toBeTruthy();

    const noDeviceFields = photoFields();
    delete noDeviceFields.deviceId;
    const missingDevice = await uploadPhoto(exec1Cookie, visitId, {
      fields: noDeviceFields,
    });
    expect(missingDevice.status).toBe(400);
    expect(missingDevice.body.error.details.deviceId).toBeTruthy();

    const badWidth = await uploadPhoto(exec1Cookie, visitId, {
      fields: photoFields({ width: "abc" }),
    });
    expect(badWidth.status).toBe(400);
    expect(badWidth.body.error.details.width).toBeTruthy();

    const badDate = await uploadPhoto(exec1Cookie, visitId, {
      fields: photoFields({ takenAtDevice: "2026-12-01" }),
    });
    expect(badDate.status).toBe(400);
    expect(badDate.body.error.details.takenAtDevice).toBeTruthy();

    const unknownField = await uploadPhoto(exec1Cookie, visitId, {
      fields: photoFields({ extra: "x" }),
    });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error.details.extra).toBe("Unknown field");

    expect(await prisma.visitPhoto.count({ where: { visitId } })).toBe(0);
  });

  it("allows only the visit owner to upload photos", async () => {
    const otherVisit = await createVisit(exec2Cookie, { placeName: "Other Exec Site" });
    expect(otherVisit.status).toBe(201);

    const byOtherExec = await uploadPhoto(exec1Cookie, otherVisit.body.id as string);
    expect(byOtherExec.status).toBe(404);
    expect(byOtherExec.body.error.code).toBe("NOT_FOUND");

    const byManager = await uploadPhoto(managerCookie, otherVisit.body.id as string);
    expect(byManager.status).toBe(404);
    expect(byManager.body.error.code).toBe("NOT_FOUND");

    const missingVisit = await uploadPhoto(
      exec1Cookie,
      "01J00000000000000000000000",
    );
    expect(missingVisit.status).toBe(404);
  });
});

describe("P15 hardening: verified JPEG dimensions on visit photos", () => {
  it("accepts a valid JPEG whose real dimensions match and stores the verified size", async () => {
    const visit = await createVisit(exec1Cookie, { placeName: "Verify Dims Site" });
    expect(visit.status).toBe(201);
    const res = await uploadPhoto(exec1Cookie, visit.body.id as string);
    expect(res.status).toBe(201);
    expect(res.body.width).toBe(1280);
    expect(res.body.height).toBe(720);
  });

  it("rejects mismatched client-supplied width/height with 400 details", async () => {
    const visit = await createVisit(exec1Cookie, { placeName: "Mismatch Dims Site" });
    expect(visit.status).toBe(201);
    const res = await uploadPhoto(exec1Cookie, visit.body.id as string, {
      fields: photoFields({ width: "1281" }),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.width).toBe("Does not match image dimensions");
    expect(await prisma.visitPhoto.count({ where: { visitId: visit.body.id } })).toBe(0);

    const badHeight = await uploadPhoto(exec1Cookie, visit.body.id as string, {
      fields: photoFields({ height: "721" }),
    });
    expect(badHeight.status).toBe(400);
    expect(badHeight.body.error.details.height).toBe("Does not match image dimensions");
  });

  it("rejects bytes starting FF D8 FF that are not a parseable JPEG", async () => {
    const visit = await createVisit(exec1Cookie, { placeName: "Fake JPEG Site" });
    expect(visit.status).toBe(201);
    const res = await uploadPhoto(exec1Cookie, visit.body.id as string, {
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01, 0x02, 0x03]),
      fields: photoFields(),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.file).toBe("Only JPEG images are allowed");
    expect(await prisma.visitPhoto.count({ where: { visitId: visit.body.id } })).toBe(0);
  });
});

describe("P4 hardening: uploads rate limiter on visit photos", () => {
  it("limits a user to 2 uploads/min and allows a different user", async () => {
    const limited = createApp({
      rateLimits: { uploadsPerMin: 2, globalPerMin: 1000 },
    });
    const visit1 = await createVisit(exec1Cookie, { placeName: "Rate Limited Site 1" });
    expect(visit1.status).toBe(201);
    const visit1Id = visit1.body.id as string;

    const uploadAs = (appInstance: Express, cookie: string, visitId: string, name: string) => {
      let req = withCookie(
        request(appInstance).post(`${API}/visits/${visitId}/photos`),
        cookie,
        ORIGIN,
      );
      for (const [key, value] of Object.entries(photoFields())) req = req.field(key, value);
      return req.attach("file", JPEG_BUFFER, { filename: name, contentType: "image/jpeg" });
    };

    for (let i = 0; i < 2; i++) {
      const res = await uploadAs(limited, exec1Cookie, visit1Id, `rl-${i}.jpg`);
      expect(res.status).toBe(201);
    }
    const third = await uploadAs(limited, exec1Cookie, visit1Id, "rl-3.jpg");
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many uploads. Try again later." },
    });

    const visit2 = await createVisit(exec2Cookie, { placeName: "Rate Limited Site 2" });
    expect(visit2.status).toBe(201);
    const otherUser = await uploadAs(limited, exec2Cookie, visit2.body.id as string, "ok.jpg");
    expect(otherUser.status).toBe(201);
  });
});
