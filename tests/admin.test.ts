import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { prisma } from "../src/db.js";
import { hashPassword } from "../src/services/auth.js";
import { newId } from "../src/lib/ulid.js";
import { resetDb } from "./db.js";
import { withCookie, login } from "./helpers.ts";

const ORIGIN = "http://localhost:5173";
const ADMIN_EMAIL = "admin@admin-test.local";
const ADMIN_PASSWORD = "AdminTestPass123!";
const EXEC_EMAIL = "exec@admin-test.local";
const EXEC_PASSWORD = "ExecTestPass123!";

let app: Express;
let adminId: string;
let execId: string;
let adminCookie: string;
let execCookie: string;
let catPrecisionId: string;
let catCuttingId: string;
let indAutomotiveId: string;
let indAerospaceId: string;

const json = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;
function fullProductPayload(overrides: Record<string, unknown> = {}) {
  return {
    slug: "single-pass-honing-tools",
    categoryId: catPrecisionId,
    name: "Single Pass Honing Tools",
    tagline: "High precision honing",
    summary: "Summary text",
    intro: ["Intro one", "Intro two"],
    highlights: ["Highlight one"],
    facts: [{ label: "Material", value: "Diamond" }],
    applications: ["Hydraulic cylinders"],
    image: "/images/products/single-pass-honing-tools.jpg",
    imageTone: "dark",
    altImage: null,
    closeNote: null,
    seoTitle: "SEO title",
    seoDescription: "SEO description",
    sortIndex: 1,
    onSite: true,
    industryIds: [indAutomotiveId],
    images: [{ url: "/media/products/a.png", alt: "Alt", sortIndex: 0 }],
    variants: [
      {
        variantKey: "diamond-plated",
        name: "Diamond-plated mandrels",
        group: null,
        description: "Variant description",
        features: ["Feature 1"],
        image: null,
        note: null,
        sortIndex: 0,
        specGroups: [
          {
            title: "Dimensions",
            sortIndex: 0,
            rows: [{ label: "Ø", value: "20 mm", sortIndex: 0 }],
          },
        ],
        specTables: [
          {
            title: "Grades",
            columns: ["Grade", "Application"],
            rows: [["A", "General"]],
            note: null,
            sortIndex: 0,
          },
        ],
      },
    ],
    ...overrides,
  };
}

beforeAll(async () => {
  app = createApp({ rateLimits: "off" });
  await resetDb();

  adminId = newId();
  await prisma.user.create({
    data: {
      id: adminId,
      name: "Admin",
      email: ADMIN_EMAIL,
      phone: null,
      passwordHash: await hashPassword(ADMIN_PASSWORD),
      role: "ADMIN",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });
  execId = newId();
  await prisma.user.create({
    data: {
      id: execId,
      name: "Exec",
      email: EXEC_EMAIL,
      phone: null,
      passwordHash: await hashPassword(EXEC_PASSWORD),
      role: "SALES_EXEC",
      permissions: [],
      isActive: true,
      mustChangePassword: false,
    },
  });

  catPrecisionId = newId();
  catCuttingId = newId();
  await prisma.category.createMany({
    data: [
      { id: catCuttingId, slug: "cutting", name: "Cutting", short: "Cutting", blurb: "Cutting blurb", sortIndex: 1 },
      { id: catPrecisionId, slug: "precision", name: "Precision", short: "Precision", blurb: "Precision blurb", sortIndex: 0 },
    ],
  });

  indAutomotiveId = newId();
  indAerospaceId = newId();
  await prisma.industry.createMany({
    data: [
      { id: indAerospaceId, slug: "aerospace", name: "Aerospace", description: "Aerospace desc", image: null, sortIndex: 1 },
      { id: indAutomotiveId, slug: "automotive", name: "Automotive", description: "Automotive desc", image: null, sortIndex: 0 },
    ],
  });

  adminCookie = await login(app, ADMIN_EMAIL, ADMIN_PASSWORD, ORIGIN);
  execCookie = await login(app, EXEC_EMAIL, EXEC_PASSWORD, ORIGIN);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("admin permissions + CSRF", () => {
  it("requires auth (401), permission (403) and CSRF headers on cookie mutations", async () => {
    const anon = await request(app).get("/api/v1/admin/products");
    expect(anon.status).toBe(401);
    expect(anon.body.error.code).toBe("UNAUTHENTICATED");

    const forbidden = await request(app).get("/api/v1/admin/products").set("Cookie", execCookie);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe("FORBIDDEN");

    const uploadForbidden = await withCookie(
      request(app).post("/api/v1/admin/uploads/images"),
      execCookie,
      ORIGIN,
    );
    expect(uploadForbidden.status).toBe(403);

    const enquiriesForbidden = await request(app)
      .get("/api/v1/admin/enquiries")
      .set("Cookie", execCookie);
    expect(enquiriesForbidden.status).toBe(403);

    const settingsForbidden = await request(app).get("/api/v1/settings").set("Cookie", execCookie);
    expect(settingsForbidden.status).toBe(403);

    const usersForbidden = await request(app).get("/api/v1/users").set("Cookie", execCookie);
    expect(usersForbidden.status).toBe(403);

    const noCsrf = await request(app)
      .post("/api/v1/admin/products")
      .set("Cookie", adminCookie)
      .send(fullProductPayload());
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.error.code).toBe("FORBIDDEN");
  });
});

let mainProductId = "";

describe("admin products", () => {
  it("creates a full product payload → 201 admin ProductDetail with nested data", async () => {
    const res = await withCookie(
      request(app).post("/api/v1/admin/products"),
      adminCookie,
      ORIGIN,
    ).send(fullProductPayload());
    expect(res.status).toBe(201);
    expect(res.body.id).toBeTruthy();
    mainProductId = res.body.id;
    expect(res.body.slug).toBe("single-pass-honing-tools");
    expect(res.body.onSite).toBe(true);
    expect(typeof res.body.createdAt).toBe("string");
    expect(res.body.category).toEqual({
      id: catPrecisionId,
      slug: "precision",
      name: "Precision",
      short: "Precision",
      blurb: "Precision blurb",
    });
    expect(res.body.variants).toHaveLength(1);
    expect(res.body.variants[0].variantKey).toBe("diamond-plated");
    expect(Object.keys(res.body.variants[0]).sort()).toEqual([
      "description",
      "features",
      "group",
      "id",
      "image",
      "name",
      "note",
      "sortIndex",
      "specGroups",
      "specTables",
      "variantKey",
    ]);
    expect(typeof res.body.variants[0].specGroups[0].id).toBe("string");
    expect(typeof res.body.variants[0].specGroups[0].rows[0].id).toBe("string");
    expect(typeof res.body.variants[0].specTables[0].id).toBe("string");
    expect(res.body.variants[0].specGroups[0].rows[0]).toMatchObject({
      label: "Ø",
      value: "20 mm",
      sortIndex: 0,
    });
    expect(res.body.variants[0].specTables[0].columns).toEqual(["Grade", "Application"]);
    expect(res.body.images).toEqual([
      { url: "/media/products/a.png", alt: "Alt", sortIndex: 0 },
    ]);
    expect(res.body.industries).toEqual([{ slug: "automotive", name: "Automotive" }]);
    expect(res.body).not.toHaveProperty("categoryId");

    const dbProduct = await prisma.product.findUniqueOrThrow({
      where: { id: mainProductId },
      include: { variants: { include: { specGroups: { include: { rows: true } }, specTables: true } }, images: true, industryProducts: true },
    });
    expect(dbProduct.variants).toHaveLength(1);
    expect(dbProduct.variants[0]!.specGroups).toHaveLength(1);
    expect(dbProduct.variants[0]!.specGroups[0]!.rows).toHaveLength(1);
    expect(dbProduct.variants[0]!.specTables).toHaveLength(1);
    expect(dbProduct.images).toHaveLength(1);
    expect(dbProduct.industryProducts).toHaveLength(1);

    const auditRow = await prisma.auditLog.findFirst({
      where: { action: "product.created", entityId: mainProductId },
    });
    expect(auditRow).toBeTruthy();
    expect(auditRow!.actorId).toBe(adminId);
  });

  it("validates slug, categoryId, industryIds, unknown fields and duplicates", async () => {
    const badSlug = await withCookie(request(app).post("/api/v1/admin/products"), adminCookie, ORIGIN).send(
      fullProductPayload({ slug: "Bad Slug!", sortIndex: 90 }),
    );
    expect(badSlug.status).toBe(400);
    expect(badSlug.body.error.code).toBe("VALIDATION_ERROR");
    expect(badSlug.body.error.details.slug).toBeTruthy();

    const badCat = await withCookie(request(app).post("/api/v1/admin/products"), adminCookie, ORIGIN).send(
      fullProductPayload({ slug: "bad-cat-product", categoryId: newId(), sortIndex: 91 }),
    );
    expect(badCat.status).toBe(400);
    expect(badCat.body.error.code).toBe("VALIDATION_ERROR");
    expect(badCat.body.error.details.categoryId).toBeTruthy();

    const badInd = await withCookie(request(app).post("/api/v1/admin/products"), adminCookie, ORIGIN).send(
      fullProductPayload({ slug: "bad-ind-product", industryIds: [newId()], sortIndex: 92 }),
    );
    expect(badInd.status).toBe(400);
    expect(badInd.body.error.details.industryIds).toBeTruthy();

    const unknown = await withCookie(request(app).post("/api/v1/admin/products"), adminCookie, ORIGIN).send({
      ...fullProductPayload({ slug: "unknown-field-product", sortIndex: 93 }),
      surprise: true,
    });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.details.surprise).toBe("Unknown field");

    const nestedUnknown = await withCookie(
      request(app).post("/api/v1/admin/products"),
      adminCookie,
      ORIGIN,
    ).send({
      ...fullProductPayload({ slug: "nested-unknown-product", sortIndex: 94 }),
      facts: [{ label: "x", value: "y", extra: 1 }],
    });
    expect(nestedUnknown.status).toBe(400);
    expect(nestedUnknown.body.error.details["facts.0.extra"]).toBe("Unknown field");

    const dup = await withCookie(request(app).post("/api/v1/admin/products"), adminCookie, ORIGIN).send(
      fullProductPayload({ slug: "single-pass-honing-tools", sortIndex: 95 }),
    );
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("CONFLICT");
  });

  it("gets admin detail and lists/filters/paginates with cursor", async () => {
    const detail = await request(app)
      .get(`/api/v1/admin/products/${mainProductId}`)
      .set("Cookie", adminCookie);
    expect(detail.status).toBe(200);
    expect(detail.body.onSite).toBe(true);
    expect(typeof detail.body.createdAt).toBe("string");
    expect(detail.body.variants).toHaveLength(1);

    // two more products for pagination/filter tests
    const hidden = await withCookie(request(app).post("/api/v1/admin/products"), adminCookie, ORIGIN).send(
      fullProductPayload({
        slug: "hidden-precision",
        name: "Hidden Precision Tool",
        tagline: "Secret tagline",
        categoryId: catPrecisionId,
        sortIndex: 2,
        onSite: false,
        industryIds: [],
        images: [],
        variants: [],
      }),
    );
    expect(hidden.status).toBe(201);
    const cutting = await withCookie(request(app).post("/api/v1/admin/products"), adminCookie, ORIGIN).send(
      fullProductPayload({
        slug: "cutting-product",
        name: "Cutting Product",
        tagline: "Cuts fast",
        categoryId: catCuttingId,
        sortIndex: 3,
        onSite: true,
        industryIds: [],
        images: [],
        variants: [],
      }),
    );
    expect(cutting.status).toBe(201);

    const byQ = await request(app)
      .get("/api/v1/admin/products?q=secret")
      .set("Cookie", adminCookie);
    expect(byQ.status).toBe(200);
    expect(byQ.body.items.map((p: { slug: string }) => p.slug)).toEqual(["hidden-precision"]);

    const byCategory = await request(app)
      .get("/api/v1/admin/products?category=cutting")
      .set("Cookie", adminCookie);
    expect(byCategory.body.items.map((p: { slug: string }) => p.slug)).toEqual(["cutting-product"]);

    const byOnSite = await request(app)
      .get("/api/v1/admin/products?onSite=false")
      .set("Cookie", adminCookie);
    expect(byOnSite.body.items.map((p: { slug: string }) => p.slug)).toEqual(["hidden-precision"]);

    const first = await request(app)
      .get("/api/v1/admin/products?limit=1")
      .set("Cookie", adminCookie);
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.items[0].slug).toBe("single-pass-honing-tools");
    expect(first.body.items[0].variantCount).toBe(1);
    expect(typeof first.body.items[0].updatedAt).toBe("string");
    expect(first.body.items[0].onSite).toBe(true);
    expect(typeof first.body.nextCursor).toBe("string");

    const seen = [first.body.items[0].slug as string];
    let cursor: string | null = first.body.nextCursor;
    while (cursor) {
      const page = await request(app)
        .get(`/api/v1/admin/products?limit=1&cursor=${encodeURIComponent(cursor)}`)
        .set("Cookie", adminCookie);
      expect(page.status).toBe(200);
      seen.push(...page.body.items.map((p: { slug: string }) => p.slug));
      cursor = page.body.nextCursor;
    }
    expect(seen).toEqual(["single-pass-honing-tools", "hidden-precision", "cutting-product"]);

    const badCursor = await request(app)
      .get("/api/v1/admin/products?cursor=nope")
      .set("Cookie", adminCookie);
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.details.cursor).toBeTruthy();

    const badLimit = await request(app)
      .get("/api/v1/admin/products?limit=999")
      .set("Cookie", adminCookie);
    expect(badLimit.status).toBe(400);
    expect(badLimit.body.error.details.limit).toBeTruthy();

    const badOnSite = await request(app)
      .get("/api/v1/admin/products?onSite=yes")
      .set("Cookie", adminCookie);
    expect(badOnSite.status).toBe(400);

    const unknownQuery = await request(app)
      .get("/api/v1/admin/products?utm=1")
      .set("Cookie", adminCookie);
    expect(unknownQuery.status).toBe(400);
    expect(unknownQuery.body.error.details.utm).toBe("Unknown field");
  });

  it("patches scalars, onSite, images, industryIds and slug redirect; public hide/show", async () => {
    const patched = await withCookie(
      request(app).patch(`/api/v1/admin/products/${mainProductId}`),
      adminCookie,
      ORIGIN,
    ).send({
      name: "Renamed Hone",
      onSite: false,
      images: [
        { url: "/media/products/new.png", alt: null, sortIndex: 1 },
        { url: "/media/products/first.png", alt: "First", sortIndex: 0 },
      ],
      industryIds: [indAerospaceId],
    });
    expect(patched.status).toBe(200);
    expect(patched.body.name).toBe("Renamed Hone");
    expect(patched.body.onSite).toBe(false);
    expect(patched.body.images.map((i: { url: string }) => i.url)).toEqual([
      "/media/products/first.png",
      "/media/products/new.png",
    ]);
    expect(patched.body.industries).toEqual([{ slug: "aerospace", name: "Aerospace" }]);

    const dbLinks = await prisma.industryProduct.findMany({ where: { productId: mainProductId } });
    expect(dbLinks.map((l) => l.industryId)).toEqual([indAerospaceId]);

    // hidden from public while onSite=false; admin list still returns it
    const pubList = await request(app).get("/api/v1/public/products");
    expect(pubList.body.items.map((p: { slug: string }) => p.slug)).not.toContain(
      "single-pass-honing-tools",
    );
    const pubDetailHidden = await request(app).get(
      "/api/v1/public/products/single-pass-honing-tools",
    );
    expect(pubDetailHidden.status).toBe(404);
    const adminList = await request(app)
      .get("/api/v1/admin/products?q=single-pass")
      .set("Cookie", adminCookie);
    expect(adminList.body.items).toHaveLength(1);

    // slug change → redirect row created in same transaction
    const slugChanged = await withCookie(
      request(app).patch(`/api/v1/admin/products/${mainProductId}`),
      adminCookie,
      ORIGIN,
    ).send({ slug: "rented-hone", onSite: true });
    expect(slugChanged.status).toBe(200);
    expect(slugChanged.body.slug).toBe("rented-hone");

    const redirect = await prisma.redirect.findUnique({
      where: { fromPath: "/products/single-pass-honing-tools" },
    });
    expect(redirect).toBeTruthy();
    expect(redirect!.toPath).toBe("/products/rented-hone");
    expect(redirect!.statusCode).toBe(301);

    const pubRedirect = await request(app).get(
      `/api/v1/public/redirects?path=${encodeURIComponent("/products/single-pass-honing-tools")}`,
    );
    expect(pubRedirect.status).toBe(200);
    expect(pubRedirect.body).toEqual({ toPath: "/products/rented-hone", statusCode: 301 });

    // public detail now works at the new slug
    const pubDetail = await request(app).get("/api/v1/public/products/rented-hone");
    expect(pubDetail.status).toBe(200);
    expect(pubDetail.body).not.toHaveProperty("onSite");
    expect(pubDetail.body).not.toHaveProperty("createdAt");

    const serialized = JSON.stringify(slugChanged.body);
    expect(serialized).not.toContain("categoryId");

    const badPatch = await withCookie(
      request(app).patch(`/api/v1/admin/products/${mainProductId}`),
      adminCookie,
      ORIGIN,
    ).send({ nope: true });
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.error.details.nope).toBe("Unknown field");
  });

  it("creates variants and spec sub-resources, patches, deletes and cascades", async () => {
    const created = await withCookie(request(app).post("/api/v1/admin/products"), adminCookie, ORIGIN).send(
      fullProductPayload({
        slug: "variant-spec-product",
        name: "Variant Spec Product",
        sortIndex: 10,
        industryIds: [],
        images: [],
        variants: [],
      }),
    );
    expect(created.status).toBe(201);
    const productId = created.body.id as string;

    const variantRes = await withCookie(
      request(app).post(`/api/v1/admin/products/${productId}/variants`),
      adminCookie,
      ORIGIN,
    ).send({
      variantKey: "nested",
      name: "Nested Variant",
      description: "Desc",
      features: ["f1"],
      sortIndex: 0,
      specGroups: [{ title: "Initial", sortIndex: 0, rows: [{ label: "A", value: "1", sortIndex: 0 }] }],
      specTables: [{ title: "T", columns: ["C"], rows: [["v"]], note: null, sortIndex: 0 }],
    });
    expect(variantRes.status).toBe(201);
    const variantId = variantRes.body.id as string;
    expect(variantRes.body.variantKey).toBe("nested");
    expect(variantRes.body.specGroups).toHaveLength(1);
    expect(variantRes.body.specGroups[0].rows[0].label).toBe("A");
    expect(variantRes.body.specTables[0].columns).toEqual(["C"]);

    const dupVariant = await withCookie(
      request(app).post(`/api/v1/admin/products/${productId}/variants`),
      adminCookie,
      ORIGIN,
    ).send({
      variantKey: "nested",
      name: "Duplicate Key",
      description: "Desc",
      features: [],
      sortIndex: 1,
    });
    expect(dupVariant.status).toBe(409);
    expect(dupVariant.body.error.code).toBe("CONFLICT");

    const patchedVariant = await withCookie(
      request(app).patch(`/api/v1/admin/variants/${variantId}`),
      adminCookie,
      ORIGIN,
    ).send({
      name: "Patched Variant",
      group: "Group A",
      features: ["f1", "f2"],
      image: "/media/products/v.png",
      note: "Note text",
    });
    expect(patchedVariant.status).toBe(200);
    expect(patchedVariant.body.name).toBe("Patched Variant");
    expect(patchedVariant.body.group).toBe("Group A");
    expect(patchedVariant.body.features).toEqual(["f1", "f2"]);
    expect(patchedVariant.body.image).toBe("/media/products/v.png");

    // group + rows
    const groupRes = await withCookie(
      request(app).post(`/api/v1/admin/variants/${variantId}/spec-groups`),
      adminCookie,
      ORIGIN,
    ).send({
      title: "Dimensions",
      sortIndex: 1,
      rows: [{ label: "Diameter", value: "20 mm", sortIndex: 0 }],
    });
    expect(groupRes.status).toBe(201);
    const groupId = groupRes.body.id as string;
    expect(groupRes.body.title).toBe("Dimensions");
    expect(groupRes.body.rows).toHaveLength(1);

    const patchedGroup = await withCookie(
      request(app).patch(`/api/v1/admin/spec-groups/${groupId}`),
      adminCookie,
      ORIGIN,
    ).send({ title: "Renamed Group", sortIndex: 2 });
    expect(patchedGroup.status).toBe(200);
    expect(patchedGroup.body.title).toBe("Renamed Group");
    expect(patchedGroup.body.sortIndex).toBe(2);

    const rowRes = await withCookie(
      request(app).post(`/api/v1/admin/spec-groups/${groupId}/rows`),
      adminCookie,
      ORIGIN,
    ).send({ label: "Length", value: "100 mm", sortIndex: 1 });
    expect(rowRes.status).toBe(201);
    const rowId = rowRes.body.id as string;
    expect(rowRes.body.label).toBe("Length");

    const patchedRow = await withCookie(
      request(app).patch(`/api/v1/admin/spec-rows/${rowId}`),
      adminCookie,
      ORIGIN,
    ).send({ label: "OAL", value: "101 mm", sortIndex: 0 });
    expect(patchedRow.status).toBe(200);
    expect(patchedRow.body.label).toBe("OAL");
    expect(patchedRow.body.value).toBe("101 mm");

    const deleteRow = await withCookie(
      request(app).delete(`/api/v1/admin/spec-rows/${rowId}`),
      adminCookie,
      ORIGIN,
    );
    expect(deleteRow.status).toBe(204);
    expect(await prisma.variantSpecRow.findUnique({ where: { id: rowId } })).toBeNull();

    // table
    const tableRes = await withCookie(
      request(app).post(`/api/v1/admin/variants/${variantId}/spec-tables`),
      adminCookie,
      ORIGIN,
    ).send({
      title: "Sizes",
      columns: ["Size", "Code"],
      rows: [["10", "A"]],
      note: null,
      sortIndex: 1,
    });
    expect(tableRes.status).toBe(201);
    const tableId = tableRes.body.id as string;
    const patchedTable = await withCookie(
      request(app).patch(`/api/v1/admin/spec-tables/${tableId}`),
      adminCookie,
      ORIGIN,
    ).send({ rows: [["20", "B"]], note: "Updated" });
    expect(patchedTable.status).toBe(200);
    expect(patchedTable.body.rows).toEqual([["20", "B"]]);
    expect(patchedTable.body.note).toBe("Updated");
    const deleteTable = await withCookie(
      request(app).delete(`/api/v1/admin/spec-tables/${tableId}`),
      adminCookie,
      ORIGIN,
    );
    expect(deleteTable.status).toBe(204);

    // delete group cascades rows
    const deleteGroup = await withCookie(
      request(app).delete(`/api/v1/admin/spec-groups/${groupId}`),
      adminCookie,
      ORIGIN,
    );
    expect(deleteGroup.status).toBe(204);
    expect(await prisma.variantSpecGroup.findUnique({ where: { id: groupId } })).toBeNull();
    expect(await prisma.variantSpecRow.count({ where: { groupId } })).toBe(0);

    // delete variant cascades remaining specs
    const deleteVariant = await withCookie(
      request(app).delete(`/api/v1/admin/variants/${variantId}`),
      adminCookie,
      ORIGIN,
    );
    expect(deleteVariant.status).toBe(204);
    expect(await prisma.productVariant.findUnique({ where: { id: variantId } })).toBeNull();
    expect(await prisma.variantSpecTable.count({ where: { variantId } })).toBe(0);
    expect(await prisma.variantSpecGroup.count({ where: { variantId } })).toBe(0);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "variant.created", entityId: variantId },
    });
    expect(audit).toBeTruthy();
  });

  it("blocks deleting products/variants referenced by proforma_items (409) and deletes unreferenced (204)", async () => {
    const productRes = await withCookie(request(app).post("/api/v1/admin/products"), adminCookie, ORIGIN).send(
      fullProductPayload({
        slug: "referenced-product",
        name: "Referenced Product",
        sortIndex: 20,
        industryIds: [],
        images: [],
        variants: [
          {
            variantKey: "ref-var",
            name: "Ref Variant",
            description: "d",
            features: [],
            sortIndex: 0,
          },
        ],
      }),
    );
    expect(productRes.status).toBe(201);
    const productId = productRes.body.id as string;
    const variantId = productRes.body.variants[0].id as string;

    const customerId = newId();
    await prisma.customer.create({
      data: {
        id: customerId,
        name: "Ref Customer",
        mobile: "+919999999999",
        billingAddress: "Address",
        createdBy: adminId,
      },
    });
    const proformaId = newId();
    await prisma.proforma.create({
      data: {
        id: proformaId,
        customerId,
        status: "DRAFT",
        dispatchRule: "ADVANCE",
        requiredAdvancePct: "50.00",
        subtotal: "100.00",
        taxTotal: "18.00",
        total: "118.00",
        createdBy: adminId,
      },
    });
    await prisma.proformaItem.create({
      data: {
        id: newId(),
        proformaId,
        productId,
        variantId,
        itemName: "Referenced Product — Ref Variant",
        spec: json({}),
        qty: "1.000",
        unit: "PCS",
        rate: "100.00",
        taxPct: "18.00",
        lineTotal: "100.00",
        sortIndex: 0,
      },
    });

    const deleteProduct = await withCookie(
      request(app).delete(`/api/v1/admin/products/${productId}`),
      adminCookie,
      ORIGIN,
    );
    expect(deleteProduct.status).toBe(409);
    expect(deleteProduct.body.error.code).toBe("CONFLICT");
    expect(deleteProduct.body.error.message.toLowerCase()).toContain("onsite");

    const deleteVariant = await withCookie(
      request(app).delete(`/api/v1/admin/variants/${variantId}`),
      adminCookie,
      ORIGIN,
    );
    expect(deleteVariant.status).toBe(409);
    expect(deleteVariant.body.error.code).toBe("CONFLICT");

    const freeProduct = await withCookie(
      request(app).post("/api/v1/admin/products"),
      adminCookie,
      ORIGIN,
    ).send(
      fullProductPayload({
        slug: "free-product",
        name: "Free Product",
        sortIndex: 21,
        industryIds: [],
        images: [],
        variants: [],
      }),
    );
    const freeId = freeProduct.body.id as string;
    const deleteFree = await withCookie(
      request(app).delete(`/api/v1/admin/products/${freeId}`),
      adminCookie,
      ORIGIN,
    );
    expect(deleteFree.status).toBe(204);
    expect(await prisma.product.findUnique({ where: { id: freeId } })).toBeNull();
    const audit = await prisma.auditLog.findFirst({
      where: { action: "product.deleted", entityId: freeId },
    });
    expect(audit).toBeTruthy();
  });
});

describe("categories + industries", () => {
  it("lists categories with productCount; creates/patches/deletes; slug redirect; duplicate/conflict", async () => {
    const list = await request(app)
      .get("/api/v1/admin/categories")
      .set("Cookie", adminCookie);
    expect(list.status).toBe(200);
    expect(list.body.items.map((c: { slug: string }) => c.slug)).toEqual(["precision", "cutting"]);
    const precision = list.body.items.find((c: { id: string }) => c.id === catPrecisionId);
    expect(precision.productCount).toBeGreaterThan(0);
    for (const item of list.body.items) {
      expect(Object.keys(item).sort()).toEqual([
        "blurb",
        "id",
        "name",
        "productCount",
        "short",
        "slug",
        "sortIndex",
      ]);
    }

    const created = await withCookie(request(app).post("/api/v1/admin/categories"), adminCookie, ORIGIN).send({
      slug: "coated",
      name: "Coated",
      short: "Coated",
      blurb: "Coated blurb",
      sortIndex: 5,
    });
    expect(created.status).toBe(201);
    expect(created.body.productCount).toBe(0);
    const catId = created.body.id as string;

    const dup = await withCookie(request(app).post("/api/v1/admin/categories"), adminCookie, ORIGIN).send({
      slug: "coated",
      name: "Dup",
      short: "Dup",
      blurb: "Dup",
      sortIndex: 6,
    });
    expect(dup.status).toBe(409);

    const patched = await withCookie(
      request(app).patch(`/api/v1/admin/categories/${catId}`),
      adminCookie,
      ORIGIN,
    ).send({ name: "Coated Tools", slug: "coated-tools" });
    expect(patched.status).toBe(200);
    expect(patched.body.slug).toBe("coated-tools");
    const redirect = await prisma.redirect.findUnique({
      where: { fromPath: "/products?category=coated" },
    });
    expect(redirect).toBeTruthy();
    expect(redirect!.toPath).toBe("/products?category=coated-tools");
    expect(redirect!.statusCode).toBe(301);

    const nonEmptyDelete = await withCookie(
      request(app).delete(`/api/v1/admin/categories/${catCuttingId}`),
      adminCookie,
      ORIGIN,
    );
    expect(nonEmptyDelete.status).toBe(409);

    const emptyCreate = await withCookie(request(app).post("/api/v1/admin/categories"), adminCookie, ORIGIN).send({
      slug: "empty-cat",
      name: "Empty",
      short: "Empty",
      blurb: "Empty",
      sortIndex: 7,
    });
    const del = await withCookie(
      request(app).delete(`/api/v1/admin/categories/${emptyCreate.body.id}`),
      adminCookie,
      ORIGIN,
    );
    expect(del.status).toBe(204);
  });

  it("lists industries with productIds; creates/patches productIds/validates/delete", async () => {
    const list = await request(app)
      .get("/api/v1/admin/industries")
      .set("Cookie", adminCookie);
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: { slug: string }) => i.slug)).toEqual([
      "automotive",
      "aerospace",
    ]);

    const badIds = await withCookie(
      request(app).post("/api/v1/admin/industries"),
      adminCookie,
      ORIGIN,
    ).send({
      slug: "invalid-ind",
      name: "Invalid",
      description: "Desc",
      sortIndex: 3,
      productIds: [newId()],
    });
    expect(badIds.status).toBe(400);
    expect(badIds.body.error.code).toBe("VALIDATION_ERROR");
    expect(badIds.body.error.details.productIds).toBeTruthy();

    const created = await withCookie(
      request(app).post("/api/v1/admin/industries"),
      adminCookie,
      ORIGIN,
    ).send({
      slug: "oil-gas",
      name: "Oil & Gas",
      description: "Oil and gas desc",
      image: null,
      sortIndex: 3,
    });
    expect(created.status).toBe(201);
    expect(created.body.productIds).toEqual([]);
    const indId = created.body.id as string;

    const existingProduct = await prisma.product.findFirstOrThrow();
    const patched = await withCookie(
      request(app).patch(`/api/v1/admin/industries/${indId}`),
      adminCookie,
      ORIGIN,
    ).send({ name: "Energy", productIds: [existingProduct.id] });
    expect(patched.status).toBe(200);
    expect(patched.body.name).toBe("Energy");
    expect(patched.body.productIds).toEqual([existingProduct.id]);

    const badPatch = await withCookie(
      request(app).patch(`/api/v1/admin/industries/${indId}`),
      adminCookie,
      ORIGIN,
    ).send({ productIds: [newId()] });
    expect(badPatch.status).toBe(400);

    const del = await withCookie(
      request(app).delete(`/api/v1/admin/industries/${indId}`),
      adminCookie,
      ORIGIN,
    );
    expect(del.status).toBe(204);
    expect(await prisma.industryProduct.count({ where: { industryId: indId } })).toBe(0);
  });
});

describe("pages + redirects", () => {
  it("pages CRUD with publish toggle and slug redirect", async () => {
    const created = await withCookie(request(app).post("/api/v1/admin/pages"), adminCookie, ORIGIN).send({
      slug: "quality",
      title: "Quality",
      body: "Quality body",
      isPublished: false,
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect(created.body.isPublished).toBe(false);
    expect(typeof created.body.createdAt).toBe("string");
    expect(typeof created.body.updatedAt).toBe("string");

    const list = await request(app).get("/api/v1/admin/pages").set("Cookie", adminCookie);
    expect(list.status).toBe(200);
    expect(list.body.items.some((p: { id: string }) => p.id === id)).toBe(true);

    const patched = await withCookie(
      request(app).patch(`/api/v1/admin/pages/${id}`),
      adminCookie,
      ORIGIN,
    ).send({ isPublished: true, slug: "our-quality", seoTitle: "Quality SEO" });
    expect(patched.status).toBe(200);
    expect(patched.body.isPublished).toBe(true);
    expect(patched.body.slug).toBe("our-quality");
    expect(patched.body.seoTitle).toBe("Quality SEO");

    const redirect = await prisma.redirect.findUnique({ where: { fromPath: "/pages/quality" } });
    expect(redirect).toBeTruthy();
    expect(redirect!.toPath).toBe("/pages/our-quality");
    expect(redirect!.statusCode).toBe(301);

    const del = await withCookie(
      request(app).delete(`/api/v1/admin/pages/${id}`),
      adminCookie,
      ORIGIN,
    );
    expect(del.status).toBe(204);
  });

  it("redirects CRUD; invalid fromPath 400; duplicate 409; rejects external/protocol-relative targets", async () => {
    const invalid = await withCookie(request(app).post("/api/v1/admin/redirects"), adminCookie, ORIGIN).send({
      fromPath: "no-slash",
      toPath: "/products/x",
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.details.fromPath).toBeTruthy();

    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,x",
      "https://evil.test/x",
      "//evil.test",
      "/a\\b",
      "/a\u0000b",
      "/a\nb",
    ]) {
      const badTo = await withCookie(
        request(app).post("/api/v1/admin/redirects"),
        adminCookie,
        ORIGIN,
      ).send({ fromPath: "/old-bad", toPath: bad });
      expect(badTo.status).toBe(400);
      expect(badTo.body.error.code).toBe("VALIDATION_ERROR");
      expect(badTo.body.error.details.toPath).toBeTruthy();

      const badFrom = await withCookie(
        request(app).post("/api/v1/admin/redirects"),
        adminCookie,
        ORIGIN,
      ).send({ fromPath: bad, toPath: "/products" });
      expect(badFrom.status).toBe(400);
      expect(badFrom.body.error.code).toBe("VALIDATION_ERROR");
      expect(badFrom.body.error.details.fromPath).toBeTruthy();
    }

    const badPatch = await withCookie(
      request(app).patch("/api/v1/admin/redirects/01JUNKNOWNREDIRECT000000000"),
      adminCookie,
      ORIGIN,
    ).send({ toPath: "//evil.test" });
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.error.details.toPath).toBeTruthy();

    const created = await withCookie(request(app).post("/api/v1/admin/redirects"), adminCookie, ORIGIN).send({
      fromPath: "/old-promo",
      toPath: "/products",
      note: "Promo",
    });
    expect(created.status).toBe(201);
    expect(created.body.statusCode).toBe(301);
    const id = created.body.id as string;

    const dup = await withCookie(request(app).post("/api/v1/admin/redirects"), adminCookie, ORIGIN).send({
      fromPath: "/old-promo",
      toPath: "/somewhere",
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("CONFLICT");

    const list = await request(app).get("/api/v1/admin/redirects").set("Cookie", adminCookie);
    expect(list.status).toBe(200);
    expect(list.body.items.some((r: { id: string }) => r.id === id)).toBe(true);

    const patched = await withCookie(
      request(app).patch(`/api/v1/admin/redirects/${id}`),
      adminCookie,
      ORIGIN,
    ).send({ toPath: "/products?category=precision", statusCode: 302 });
    expect(patched.status).toBe(200);
    expect(patched.body.toPath).toBe("/products?category=precision");
    expect(patched.body.statusCode).toBe(302);

    const del = await withCookie(
      request(app).delete(`/api/v1/admin/redirects/${id}`),
      adminCookie,
      ORIGIN,
    );
    expect(del.status).toBe(204);
  });
});

describe("admin enquiries", () => {
  it("lists newest first with status filter and cursor; detail; patch status + audit; hides ipHash/userAgent", async () => {
    const product = await prisma.product.findFirstOrThrow();
    const base = Date.now();
    const ids = [newId(), newId(), newId()];
    await prisma.enquiry.createMany({
      data: [
        {
          id: ids[0]!,
          name: "Old Enquiry",
          phone: "1111111111",
          message: "Old message",
          status: "NEW",
          sourcePage: "/products/a",
          ipHash: "a".repeat(64),
          userAgent: "Agent/1",
          createdAt: new Date(base - 3000),
        },
        {
          id: ids[1]!,
          name: "New Enquiry",
          phone: "2222222222",
          message: "New message",
          status: "READ",
          productId: product.id,
          sourcePage: "/products/b",
          ipHash: "b".repeat(64),
          userAgent: "Agent/2",
          createdAt: new Date(base - 1000),
        },
        {
          id: ids[2]!,
          name: "Middle Enquiry",
          phone: "3333333333",
          message: "Middle message",
          status: "NEW",
          ipHash: "c".repeat(64),
          userAgent: "Agent/3",
          createdAt: new Date(base - 2000),
        },
      ],
    });

    // public create path also works
    const createdPublic = await request(app).post("/api/v1/public/enquiries").send({
      name: "Public Enquiry",
      phone: "9999900000",
      message: "Public message",
    });
    expect(createdPublic.status).toBe(201);

    const list = await request(app)
      .get("/api/v1/admin/enquiries")
      .set("Cookie", adminCookie);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(4);
    expect(list.body.items[0].name).toBe("Public Enquiry");
    expect(list.body.items.slice(1).map((e: { id: string }) => e.id)).toEqual([
      ids[1],
      ids[2],
      ids[0],
    ]);
    for (const item of list.body.items) {
      expect(item).not.toHaveProperty("ipHash");
      expect(item).not.toHaveProperty("userAgent");
      expect(Object.keys(item).sort()).toEqual([
        "company",
        "createdAt",
        "email",
        "id",
        "message",
        "name",
        "phone",
        "product",
        "productId",
        "sourcePage",
        "status",
      ]);
    }

    const filtered = await request(app)
      .get("/api/v1/admin/enquiries?status=NEW")
      .set("Cookie", adminCookie);
    expect(filtered.status).toBe(200);
    expect(filtered.body.items.every((e: { status: string }) => e.status === "NEW")).toBe(true);

    // cursor pagination over newest-first
    const page1 = await request(app)
      .get("/api/v1/admin/enquiries?limit=2")
      .set("Cookie", adminCookie);
    expect(page1.body.items).toHaveLength(2);
    expect(typeof page1.body.nextCursor).toBe("string");
    const page2 = await request(app)
      .get(`/api/v1/admin/enquiries?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`)
      .set("Cookie", adminCookie);
    expect(page2.status).toBe(200);
    expect(page2.body.items).toHaveLength(2);
    expect(page2.body.nextCursor).toBeNull();
    const allIds = [...page1.body.items, ...page2.body.items].map((e: { id: string }) => e.id);
    expect(new Set(allIds).size).toBe(4);

    const badStatus = await request(app)
      .get("/api/v1/admin/enquiries?status=BOGUS")
      .set("Cookie", adminCookie);
    expect(badStatus.status).toBe(400);

    const detail = await request(app)
      .get(`/api/v1/admin/enquiries/${ids[1]}`)
      .set("Cookie", adminCookie);
    expect(detail.status).toBe(200);
    expect(detail.body.product).toEqual({
      id: product.id,
      slug: product.slug,
      name: product.name,
    });
    expect(detail.body).not.toHaveProperty("ipHash");

    const unknown = await request(app)
      .get(`/api/v1/admin/enquiries/${newId()}`)
      .set("Cookie", adminCookie);
    expect(unknown.status).toBe(404);

    const patch = await withCookie(
      request(app).patch(`/api/v1/admin/enquiries/${ids[0]}`),
      adminCookie,
      ORIGIN,
    ).send({ status: "CLOSED" });
    expect(patch.status).toBe(200);
    expect(patch.body.status).toBe("CLOSED");
    const row = await prisma.enquiry.findUniqueOrThrow({ where: { id: ids[0]! } });
    expect(row.status).toBe("CLOSED");
    const audit = await prisma.auditLog.findFirst({
      where: { action: "enquiry.status_changed", entityId: ids[0] },
    });
    expect(audit).toBeTruthy();
    expect(audit!.meta).toEqual({ from: "NEW", to: "CLOSED" });

    const badPatch = await withCookie(
      request(app).patch(`/api/v1/admin/enquiries/${ids[0]}`),
      adminCookie,
      ORIGIN,
    ).send({ status: "INVALID" });
    expect(badPatch.status).toBe(400);
  });

  it("DELETE /closed permanently removes only closed enquiries and audits the count", async () => {
    const closedIds = [newId(), newId()];
    await prisma.enquiry.createMany({
      data: [
        {
          id: closedIds[0]!,
          name: "Closed One",
          phone: "4444444444",
          message: "done",
          status: "CLOSED",
          ipHash: "d".repeat(64),
          createdAt: new Date(Date.now() - 5000),
        },
        {
          id: closedIds[1]!,
          name: "Closed Two",
          phone: "5555555555",
          message: "done too",
          status: "CLOSED",
          ipHash: "e".repeat(64),
          createdAt: new Date(Date.now() - 4000),
        },
        {
          id: newId(),
          name: "Still New",
          phone: "6666666666",
          message: "keep me",
          status: "NEW",
          ipHash: "f".repeat(64),
          createdAt: new Date(Date.now() - 3000),
        },
      ],
    });

    const forbidden = await withCookie(
      request(app).delete("/api/v1/admin/enquiries/closed"),
      execCookie,
      ORIGIN,
    );
    expect(forbidden.status).toBe(403);

    const res = await withCookie(
      request(app).delete("/api/v1/admin/enquiries/closed"),
      adminCookie,
      ORIGIN,
    );
    expect(res.status).toBe(200);
    // ≥2: an earlier test in this suite also leaves one CLOSED enquiry behind.
    expect(res.body.deleted).toBeGreaterThanOrEqual(2);

    const remaining = await prisma.enquiry.findMany({ where: { id: { in: closedIds } } });
    expect(remaining).toHaveLength(0);
    const kept = await prisma.enquiry.findFirst({ where: { name: "Still New" } });
    expect(kept).toBeTruthy();

    const auditRow = await prisma.auditLog.findFirst({
      where: { action: "enquiry.closed_cleared" },
      orderBy: { createdAt: "desc" },
    });
    expect(auditRow).toBeTruthy();
    expect(auditRow!.meta).toEqual({ deleted: res.body.deleted });

    const again = await withCookie(
      request(app).delete("/api/v1/admin/enquiries/closed"),
      adminCookie,
      ORIGIN,
    );
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ deleted: 0 });
  });
});

describe("authenticated sales catalogue", () => {
  it("GET /products lists hidden too with onSite; GET /products/:id returns detail by id", async () => {
    const anon = await request(app).get("/api/v1/products");
    expect(anon.status).toBe(401);

    const list = await request(app).get("/api/v1/products?limit=100").set("Cookie", execCookie);
    expect(list.status).toBe(200);
    const hidden = list.body.items.find(
      (p: { slug: string }) => p.slug === "hidden-precision",
    );
    expect(hidden).toBeTruthy();
    expect(hidden.onSite).toBe(false);
    expect(Object.keys(hidden).sort()).toEqual([
      "category",
      "id",
      "image",
      "imageTone",
      "name",
      "onSite",
      "slug",
      "sortIndex",
      "summary",
      "tagline",
    ]);

    const filtered = await request(app)
      .get("/api/v1/products?onSite=false")
      .set("Cookie", execCookie);
    expect(filtered.status).toBe(200);
    expect(filtered.body.items.map((p: { slug: string }) => p.slug)).toEqual(["hidden-precision"]);

    const detail = await request(app)
      .get(`/api/v1/products/${hidden.id}`)
      .set("Cookie", execCookie);
    expect(detail.status).toBe(200);
    expect(detail.body.onSite).toBe(false);
    expect(detail.body).not.toHaveProperty("createdAt");
    expect(detail.body.variants).toEqual([]);

    const missing = await request(app)
      .get(`/api/v1/products/${newId()}`)
      .set("Cookie", execCookie);
    expect(missing.status).toBe(404);
  });
});

describe("D-51 derived slugs", () => {
  it("derives product slugs from name and de-duplicates collisions", async () => {
    const first = await withCookie(
      request(app).post("/api/v1/admin/products"),
      adminCookie,
      ORIGIN,
    ).send(fullProductPayload({ slug: undefined, name: "Single Pass Honing Tool", sortIndex: 30 }));
    expect(first.status).toBe(201);
    expect(first.body.slug).toBe("single-pass-honing-tool");

    const productAudit = await prisma.auditLog.findFirst({
      where: { action: "product.created", entityId: first.body.id as string },
    });
    expect(productAudit!.meta).toEqual({
      slug: "single-pass-honing-tool",
      name: "Single Pass Honing Tool",
    });

    const second = await withCookie(
      request(app).post("/api/v1/admin/products"),
      adminCookie,
      ORIGIN,
    ).send(fullProductPayload({ slug: undefined, name: "Single Pass Honing Tool", sortIndex: 31 }));
    expect(second.status).toBe(201);
    expect(second.body.slug).toBe("single-pass-honing-tool-2");
  });

  it("uses the product fallback for an emoji/punctuation-only name", async () => {
    const res = await withCookie(
      request(app).post("/api/v1/admin/products"),
      adminCookie,
      ORIGIN,
    ).send(fullProductPayload({ slug: undefined, name: "🚀 — !!!", sortIndex: 32 }));
    expect(res.status).toBe(201);
    expect(res.body.slug).toBe("product");
  });

  it("keeps the slug on rename and still supports an explicit slug change redirect", async () => {
    const created = await withCookie(
      request(app).post("/api/v1/admin/products"),
      adminCookie,
      ORIGIN,
    ).send(fullProductPayload({ slug: undefined, name: "Stable Slug Product", sortIndex: 33 }));
    expect(created.status).toBe(201);
    expect(created.body.slug).toBe("stable-slug-product");

    const renamed = await withCookie(
      request(app).patch(`/api/v1/admin/products/${created.body.id as string}`),
      adminCookie,
      ORIGIN,
    ).send({ name: "Renamed Stable Product" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe("Renamed Stable Product");
    expect(renamed.body.slug).toBe("stable-slug-product");
    expect(
      await prisma.redirect.count({ where: { fromPath: "/products/stable-slug-product" } }),
    ).toBe(0);

    const slugChanged = await withCookie(
      request(app).patch(`/api/v1/admin/products/${created.body.id as string}`),
      adminCookie,
      ORIGIN,
    ).send({ slug: "stable-explicit-slug" });
    expect(slugChanged.status).toBe(200);
    expect(slugChanged.body.slug).toBe("stable-explicit-slug");
    const redirect = await prisma.redirect.findUnique({
      where: { fromPath: "/products/stable-slug-product" },
    });
    expect(redirect).toMatchObject({
      toPath: "/products/stable-explicit-slug",
      statusCode: 301,
    });
  });

  it("derives page slugs from title and de-duplicates collisions", async () => {
    const first = await withCookie(
      request(app).post("/api/v1/admin/pages"),
      adminCookie,
      ORIGIN,
    ).send({ title: "Our Quality Promise", body: "Body" });
    expect(first.status).toBe(201);
    expect(first.body.slug).toBe("our-quality-promise");
    const pageAudit = await prisma.auditLog.findFirst({
      where: { action: "page.created", entityId: first.body.id as string },
    });
    expect(pageAudit!.meta).toEqual({ slug: "our-quality-promise", title: "Our Quality Promise" });

    const second = await withCookie(
      request(app).post("/api/v1/admin/pages"),
      adminCookie,
      ORIGIN,
    ).send({ title: "Our Quality Promise", body: "Body" });
    expect(second.status).toBe(201);
    expect(second.body.slug).toBe("our-quality-promise-2");
  });

  it("derives category and industry slugs from name", async () => {
    const category = await withCookie(
      request(app).post("/api/v1/admin/categories"),
      adminCookie,
      ORIGIN,
    ).send({ name: "Bonded Abrasives", short: "Bonded", blurb: "Blurb", sortIndex: 40 });
    expect(category.status).toBe(201);
    expect(category.body.slug).toBe("bonded-abrasives");
    const catAudit = await prisma.auditLog.findFirst({
      where: { action: "category.created", entityId: category.body.id as string },
    });
    expect(catAudit!.meta).toEqual({ slug: "bonded-abrasives", name: "Bonded Abrasives" });

    const industry = await withCookie(
      request(app).post("/api/v1/admin/industries"),
      adminCookie,
      ORIGIN,
    ).send({ name: "Rail & Metro", description: "Desc", sortIndex: 40 });
    expect(industry.status).toBe(201);
    expect(industry.body.slug).toBe("rail-metro");
    const indAudit = await prisma.auditLog.findFirst({
      where: { action: "industry.created", entityId: industry.body.id as string },
    });
    expect(indAudit!.meta).toEqual({ slug: "rail-metro", name: "Rail & Metro" });
  });

  it("keeps explicit slugs, validates them and rejects explicit duplicates with 409", async () => {
    const explicit = await withCookie(
      request(app).post("/api/v1/admin/pages"),
      adminCookie,
      ORIGIN,
    ).send({ slug: "explicit-page-slug", title: "Different Title", body: "Body" });
    expect(explicit.status).toBe(201);
    expect(explicit.body.slug).toBe("explicit-page-slug");

    const invalid = await withCookie(
      request(app).post("/api/v1/admin/pages"),
      adminCookie,
      ORIGIN,
    ).send({ slug: "Bad Slug!", title: "Invalid", body: "Body" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");
    expect(invalid.body.error.details.slug).toBeTruthy();

    const duplicate = await withCookie(
      request(app).post("/api/v1/admin/pages"),
      adminCookie,
      ORIGIN,
    ).send({ slug: "explicit-page-slug", title: "Duplicate", body: "Body" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("CONFLICT");
  });
});
