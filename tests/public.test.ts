import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createHmac } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { newId } from "../src/lib/ulid.js";
import { PUBLIC_CACHE_CONTROL } from "../src/routes/public.js";
import { resetDb } from "./db.js";

const API = "/api/v1/public";

let app: Express;

let catPrecisionId: string;
let catCuttingId: string;
let p1Id: string; // public, precision, rich detail fixture
let p2Id: string; // public, precision
let p3Id: string; // public, cutting
let p4Id: string; // hidden (onSite=false)
let indAutomotiveId: string;
let indAerospaceId: string;

const settingJson = (value: unknown): Prisma.InputJsonValue => value as Prisma.InputJsonValue;

const siteSettings = [
  {
    key: "company",
    value: {
      name: "Excel Abrasives Pvt. Ltd.",
      legalName: "Excel Abrasives Private Limited",
      tagline: "Precision abrasives, engineered to the application.",
      description: "Manufactures diamond, CBN, bonded and coated abrasives.",
      address: "Plot No. 794, Sector-69, IMT Faridabad 121004, Haryana, India",
      phone: "company-phone",
      email: "company@example.com",
      gstin: "06ABCDE1234F1Z5",
      website: "https://www.excelabrasive.com",
    },
  },
  {
    key: "contact",
    value: {
      phone: "+91 99903 45695",
      whatsapp: "https://wa.me/919990345695",
      email: "sales@excelabrasive.com",
      hours: "Monday to Saturday, 9:00 - 18:00 IST",
      addressLine1: "Plot No. 794, Sector-69",
      addressLine2: "IMT Faridabad 121004",
      region: "Haryana, India",
      mapQuery: "Plot No. 794, Sector 69, IMT Faridabad",
    },
  },
  { key: "socials", value: { instagram: "https://instagram.com/example", linkedin: "https://linkedin.com/company/example" } },
  { key: "analytics", value: { ga4Id: "G-TEST123" } },
  { key: "enquiryRecipients", value: ["sales@excelabrasive.com"] },
];

async function createProduct(input: {
  id: string;
  slug: string;
  categoryId: string;
  name: string;
  tagline: string;
  summary: string;
  sortIndex: number;
  onSite: boolean;
  imageTone?: string | null;
  altImage?: string | null;
  closeNote?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
}): Promise<void> {
  await prisma.product.create({
    data: {
      id: input.id,
      slug: input.slug,
      categoryId: input.categoryId,
      name: input.name,
      tagline: input.tagline,
      summary: input.summary,
      intro: ["Intro paragraph one", "Intro paragraph two"],
      highlights: ["Highlight one", "Highlight two"],
      facts: [{ label: "Material", value: "Diamond" }],
      applications: ["Hydraulic cylinders", "Valve bodies"],
      image: `/images/products/${input.slug}.jpg`,
      imageTone: input.imageTone ?? null,
      altImage: input.altImage ?? null,
      closeNote: input.closeNote ?? null,
      seoTitle: input.seoTitle ?? null,
      seoDescription: input.seoDescription ?? null,
      sortIndex: input.sortIndex,
      onSite: input.onSite,
    },
  });
}

beforeAll(async () => {
  await resetDb();
  app = createApp({ rateLimits: "off" });

  for (const row of siteSettings) {
    await prisma.setting.create({ data: { key: row.key, value: settingJson(row.value) } });
  }

  // Categories inserted out of sortIndex order to prove ordering.
  catCuttingId = newId();
  catPrecisionId = newId();
  await prisma.category.create({
    data: {
      id: catCuttingId,
      slug: "cutting",
      name: "Cutting",
      short: "Cutting",
      blurb: "Cutting tools blurb",
      sortIndex: 1,
    },
  });
  await prisma.category.create({
    data: {
      id: catPrecisionId,
      slug: "precision",
      name: "Precision",
      short: "Precision",
      blurb: "Precision tools blurb",
      sortIndex: 0,
    },
  });

  p1Id = newId();
  p2Id = newId();
  p3Id = newId();
  p4Id = newId();

  await createProduct({
    id: p1Id,
    slug: "honing-tools",
    categoryId: catPrecisionId,
    name: "Precision Honing Tools",
    tagline: "For hydraulic cylinders",
    summary: "Honing tools summary",
    sortIndex: 0,
    onSite: true,
    imageTone: "dark",
    altImage: "/images/products/honing-tools-alt.jpg",
    closeNote: "Close note text",
    seoTitle: "Honing Tools SEO",
    seoDescription: "Honing Tools SEO description",
  });
  await createProduct({
    id: p2Id,
    slug: "grinding-wheels",
    categoryId: catPrecisionId,
    name: "Grinding Wheels",
    tagline: "Long-life vitrified bond",
    summary: "Grinding wheels summary",
    sortIndex: 1,
    onSite: true,
  });
  await createProduct({
    id: p3Id,
    slug: "cutting-discs",
    categoryId: catCuttingId,
    name: "Cutting Discs",
    tagline: "Fast clean cuts",
    summary: "Cutting discs summary",
    sortIndex: 2,
    onSite: true,
  });
  await createProduct({
    id: p4Id,
    slug: "hidden-tools",
    categoryId: catCuttingId,
    name: "Hidden Product",
    tagline: "Secret tools",
    summary: "Hidden summary",
    sortIndex: 3,
    onSite: false,
  });

  // p1 variants (created out of sortIndex order), spec groups/rows/tables, images.
  const v2Id = newId();
  const v1Id = newId();
  await prisma.productVariant.create({
    data: {
      id: v2Id,
      productId: p1Id,
      variantKey: "coated",
      name: "Coated mandrels",
      group: "Group B",
      description: "Coated variant description",
      features: ["Coated feature"],
      image: "/images/variants/coated.jpg",
      note: "Coated note",
      sortIndex: 1,
    },
  });
  await prisma.productVariant.create({
    data: {
      id: v1Id,
      productId: p1Id,
      variantKey: "plated",
      name: "Plated mandrels",
      group: null,
      description: "Plated variant description",
      features: ["Plated feature 1", "Plated feature 2"],
      image: null,
      note: null,
      sortIndex: 0,
    },
  });

  const groupHighId = newId();
  const groupLowId = newId();
  await prisma.variantSpecGroup.create({
    data: { id: groupHighId, variantId: v1Id, title: "Second group", sortIndex: 1 },
  });
  await prisma.variantSpecGroup.create({
    data: { id: groupLowId, variantId: v1Id, title: "Dimensions", sortIndex: 0 },
  });
  // Rows created out of sortIndex order inside the low group.
  await prisma.variantSpecRow.create({
    data: { id: newId(), groupId: groupLowId, label: "Length", value: "100 mm", sortIndex: 1 },
  });
  await prisma.variantSpecRow.create({
    data: { id: newId(), groupId: groupLowId, label: "Diameter", value: "20 mm", sortIndex: 0 },
  });
  await prisma.variantSpecRow.create({
    data: { id: newId(), groupId: groupHighId, label: "Hardness", value: "HRC 60", sortIndex: 0 },
  });

  // Spec tables created out of sortIndex order.
  await prisma.variantSpecTable.create({
    data: {
      id: newId(),
      variantId: v1Id,
      title: "Grades",
      columns: ["Grade", "Application"],
      rows: [["A", "General"]],
      note: "Grades note",
      sortIndex: 1,
    },
  });
  await prisma.variantSpecTable.create({
    data: {
      id: newId(),
      variantId: v1Id,
      title: "Sizes",
      columns: ["Size"],
      rows: [["10"], ["20"]],
      note: null,
      sortIndex: 0,
    },
  });

  // Product images created out of sortIndex order.
  await prisma.productImage.create({
    data: {
      id: newId(),
      productId: p1Id,
      url: "/images/products/honing-tools-alt.jpg",
      alt: "Alt image",
      sortIndex: 1,
    },
  });
  await prisma.productImage.create({
    data: {
      id: newId(),
      productId: p1Id,
      url: "/images/products/honing-tools.jpg",
      alt: null,
      sortIndex: 0,
    },
  });

  // Industries inserted out of sortIndex order.
  indAerospaceId = newId();
  indAutomotiveId = newId();
  await prisma.industry.create({
    data: {
      id: indAerospaceId,
      slug: "aerospace",
      name: "Aerospace",
      description: "Aerospace description",
      image: null,
      sortIndex: 1,
    },
  });
  await prisma.industry.create({
    data: {
      id: indAutomotiveId,
      slug: "automotive",
      name: "Automotive",
      description: "Automotive description",
      image: "/images/sections/automotive.jpg",
      sortIndex: 0,
    },
  });

  // Automotive links: hidden product first (must be excluded), then p2, then p1.
  await prisma.industryProduct.createMany({
    data: [
      { industryId: indAutomotiveId, productId: p4Id, sortIndex: 0 },
      { industryId: indAutomotiveId, productId: p2Id, sortIndex: 1 },
      { industryId: indAutomotiveId, productId: p1Id, sortIndex: 2 },
    ],
  });
  await prisma.industryProduct.create({
    data: { industryId: indAerospaceId, productId: p1Id, sortIndex: 0 },
  });

  await prisma.page.create({
    data: {
      id: newId(),
      slug: "about",
      title: "About Us",
      body: "# About Excel Abrasives",
      seoTitle: "About SEO",
      seoDescription: "About SEO description",
      isPublished: true,
    },
  });
  await prisma.page.create({
    data: {
      id: newId(),
      slug: "draft-page",
      title: "Draft Page",
      body: "Not yet published",
      isPublished: false,
    },
  });

  await prisma.redirect.create({
    data: {
      id: newId(),
      fromPath: "/old-honing",
      toPath: "/products/honing-tools",
      statusCode: 301,
      note: "Renamed product",
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /public/site", () => {
  it("returns the exact company/socials/analytics shape from settings + cache header", async () => {
    const res = await request(app).get(`${API}/site`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe(PUBLIC_CACHE_CONTROL);
    expect(Object.keys(res.body).sort()).toEqual(["analytics", "company", "socials"]);
    expect(Object.keys(res.body.company).sort()).toEqual([
      "accountName",
      "accountNumber",
      "address",
      "addressLine1",
      "addressLine2",
      "bankName",
      "branch",
      "description",
      "email",
      "gstin",
      "hours",
      "ifsc",
      "legalName",
      "mapQuery",
      "name",
      "phone",
      "region",
      "tagline",
      "url",
      "whatsapp",
    ]);
    expect(res.body.company).toEqual({
      name: "Excel Abrasives Pvt. Ltd.",
      legalName: "Excel Abrasives Private Limited",
      tagline: "Precision abrasives, engineered to the application.",
      description: "Manufactures diamond, CBN, bonded and coated abrasives.",
      address: "Plot No. 794, Sector-69, IMT Faridabad 121004, Haryana, India",
      phone: "+91 99903 45695",
      whatsapp: "https://wa.me/919990345695",
      email: "sales@excelabrasive.com",
      hours: "Monday to Saturday, 9:00 - 18:00 IST",
      url: "https://www.excelabrasive.com",
      addressLine1: "Plot No. 794, Sector-69",
      addressLine2: "IMT Faridabad 121004",
      region: "Haryana, India",
      mapQuery: "Plot No. 794, Sector 69, IMT Faridabad",
      gstin: "06ABCDE1234F1Z5",
      bankName: "",
      accountName: "",
      accountNumber: "",
      ifsc: "",
      branch: "",
    });
    expect(res.body.socials).toEqual({
      instagram: "https://instagram.com/example",
      linkedin: "https://linkedin.com/company/example",
    });
    expect(res.body.analytics).toEqual({ ga4Id: "G-TEST123" });
  });

  it("returns empty-safe defaults when settings rows are missing", async () => {
    const keys = ["company", "contact", "socials", "analytics"];
    const saved = await prisma.setting.findMany({ where: { key: { in: keys } } });
    await prisma.setting.deleteMany({ where: { key: { in: keys } } });
    try {
      const res = await request(app).get(`${API}/site`);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe(PUBLIC_CACHE_CONTROL);
      expect(res.body.company).toEqual({
        name: "",
        legalName: "",
        tagline: "",
        description: "",
        address: "",
        phone: "",
        whatsapp: "",
        email: "",
        hours: "",
        url: "",
        addressLine1: "",
        addressLine2: "",
        region: "",
        mapQuery: "",
        gstin: "",
        bankName: "",
        accountName: "",
        accountNumber: "",
        ifsc: "",
        branch: "",
      });
      expect(res.body.socials).toEqual({});
      expect(res.body.analytics).toEqual({});
    } finally {
      for (const row of saved) {
        await prisma.setting.create({
          data: { key: row.key, value: valueAsInput(row.value) },
        });
      }
    }
  });

  it("falls back to company.email when contact.email is missing", async () => {
    const contact = await prisma.setting.findUniqueOrThrow({ where: { key: "contact" } });
    const original = contact.value;
    const copy = { ...(original as Record<string, unknown>) };
    delete copy.email;
    await prisma.setting.update({
      where: { key: "contact" },
      data: { value: settingJson(copy) },
    });
    try {
      const res = await request(app).get(`${API}/site`);
      expect(res.status).toBe(200);
      expect(res.body.company.email).toBe("company@example.com");
    } finally {
      await prisma.setting.update({
        where: { key: "contact" },
        data: { value: valueAsInput(original) },
      });
    }
  });
});

function valueAsInput(value: Prisma.JsonValue): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

describe("GET /public/categories", () => {
  it("returns sorted items with the exact shape", async () => {
    const res = await request(app).get(`${API}/categories`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe(PUBLIC_CACHE_CONTROL);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items.map((c: { slug: string }) => c.slug)).toEqual(["precision", "cutting"]);
    for (const item of res.body.items) {
      expect(Object.keys(item).sort()).toEqual(["blurb", "id", "name", "short", "slug", "sortIndex"]);
    }
    expect(res.body.items[0]).toEqual({
      id: catPrecisionId,
      slug: "precision",
      name: "Precision",
      short: "Precision",
      blurb: "Precision tools blurb",
      sortIndex: 0,
    });
    expect(res.body.items[1].id).toBe(catCuttingId);
  });
});

describe("GET /public/industries", () => {
  it("returns sorted industries, excludes hidden products and respects link order", async () => {
    const res = await request(app).get(`${API}/industries`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe(PUBLIC_CACHE_CONTROL);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items.map((i: { slug: string }) => i.slug)).toEqual(["automotive", "aerospace"]);
    for (const item of res.body.items) {
      expect(Object.keys(item).sort()).toEqual([
        "description",
        "id",
        "image",
        "name",
        "productSlugs",
        "slug",
        "sortIndex",
      ]);
    }
    expect(res.body.items[0]).toEqual({
      id: indAutomotiveId,
      slug: "automotive",
      name: "Automotive",
      description: "Automotive description",
      image: "/images/sections/automotive.jpg",
      sortIndex: 0,
      productSlugs: ["grinding-wheels", "honing-tools"],
    });
    expect(res.body.items[1].image).toBeNull();
    expect(res.body.items[1].productSlugs).toEqual(["honing-tools"]);
  });
});

describe("GET /public/products", () => {
  it("lists only onSite products with the exact ProductCard keys", async () => {
    const res = await request(app).get(`${API}/products`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe(PUBLIC_CACHE_CONTROL);
    expect(res.body.nextCursor).toBeNull();
    expect(res.body.items.map((p: { slug: string }) => p.slug)).toEqual([
      "honing-tools",
      "grinding-wheels",
      "cutting-discs",
    ]);
    for (const item of res.body.items) {
      expect(Object.keys(item).sort()).toEqual([
        "category",
        "id",
        "image",
        "imageTone",
        "name",
        "slug",
        "sortIndex",
        "summary",
        "tagline",
      ]);
      expect(Object.keys(item.category).sort()).toEqual(["name", "short", "slug"]);
    }
    expect(res.body.items[0]).toEqual({
      id: p1Id,
      slug: "honing-tools",
      name: "Precision Honing Tools",
      tagline: "For hydraulic cylinders",
      summary: "Honing tools summary",
      image: "/images/products/honing-tools.jpg",
      imageTone: "dark",
      category: { slug: "precision", name: "Precision", short: "Precision" },
      sortIndex: 0,
    });
    expect(res.body.items[1].imageTone).toBeNull();
  });

  it("filters by category slug; unknown category returns an empty list, not an error", async () => {
    const precision = await request(app).get(`${API}/products?category=precision`);
    expect(precision.status).toBe(200);
    expect(precision.body.items.map((p: { slug: string }) => p.slug)).toEqual([
      "honing-tools",
      "grinding-wheels",
    ]);

    const cutting = await request(app).get(`${API}/products?category=cutting`);
    expect(cutting.status).toBe(200);
    expect(cutting.body.items.map((p: { slug: string }) => p.slug)).toEqual(["cutting-discs"]);

    const unknown = await request(app).get(`${API}/products?category=does-not-exist`);
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual({ items: [], nextCursor: null });

    const empty = await request(app).get(`${API}/products?category=&q=`);
    expect(empty.status).toBe(200);
    expect(empty.body.items).toHaveLength(3);
  });

  it("searches q with case-insensitive contains on name, tagline or slug (hidden excluded)", async () => {
    const byName = await request(app).get(`${API}/products?q=GRINDING`);
    expect(byName.status).toBe(200);
    expect(byName.body.items.map((p: { slug: string }) => p.slug)).toEqual(["grinding-wheels"]);

    const byTagline = await request(app).get(`${API}/products?q=hydraulic`);
    expect(byTagline.status).toBe(200);
    expect(byTagline.body.items.map((p: { slug: string }) => p.slug)).toEqual(["honing-tools"]);

    const bySlug = await request(app).get(`${API}/products?q=honing-tools`);
    expect(bySlug.status).toBe(200);
    expect(bySlug.body.items.map((p: { slug: string }) => p.slug)).toEqual(["honing-tools"]);

    const hidden = await request(app).get(`${API}/products?q=Secret`);
    expect(hidden.status).toBe(200);
    expect(hidden.body).toEqual({ items: [], nextCursor: null });

    // % and _ are literal, never LIKE wildcards.
    const percent = await request(app).get(`${API}/products?q=%25`);
    expect(percent.status).toBe(200);
    expect(percent.body).toEqual({ items: [], nextCursor: null });
    const underscore = await request(app).get(`${API}/products?q=_`);
    expect(underscore.status).toBe(200);
    expect(underscore.body).toEqual({ items: [], nextCursor: null });
  });

  it("paginates with a keyset cursor: limit=2 page 1 has nextCursor, page 2 has the rest, no duplicates", async () => {
    const page1 = await request(app).get(`${API}/products?limit=2`);
    expect(page1.status).toBe(200);
    expect(page1.body.items.map((p: { slug: string }) => p.slug)).toEqual([
      "honing-tools",
      "grinding-wheels",
    ]);
    expect(typeof page1.body.nextCursor).toBe("string");

    const page2 = await request(app).get(
      `${API}/products?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor as string)}`,
    );
    expect(page2.status).toBe(200);
    expect(page2.body.items.map((p: { slug: string }) => p.slug)).toEqual(["cutting-discs"]);
    expect(page2.body.nextCursor).toBeNull();

    const allSlugs = [
      ...page1.body.items.map((p: { slug: string }) => p.slug),
      ...page2.body.items.map((p: { slug: string }) => p.slug),
    ];
    expect(new Set(allSlugs).size).toBe(3);
  });

  it("rejects invalid limit, cursor and unknown query params with 400 VALIDATION_ERROR", async () => {
    for (const bad of ["0", "101", "abc", "-1", ""]) {
      const res = await request(app).get(`${API}/products?limit=${encodeURIComponent(bad)}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details.limit).toBeTruthy();
    }

    const badCursor = await request(app).get(`${API}/products?cursor=not-a-real-cursor`);
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.code).toBe("VALIDATION_ERROR");
    expect(badCursor.body.error.details.cursor).toBeTruthy();

    const wrongShape = Buffer.from(JSON.stringify({ s: "x", i: "y" }), "utf8").toString("base64url");
    const badShape = await request(app).get(`${API}/products?cursor=${wrongShape}`);
    expect(badShape.status).toBe(400);
    expect(badShape.body.error.details.cursor).toBeTruthy();

    const unknown = await request(app).get(`${API}/products?utm_source=test`);
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe("VALIDATION_ERROR");
    expect(unknown.body.error.details.utm_source).toBe("Unknown field");

    const longQ = await request(app).get(`${API}/products?q=${"a".repeat(101)}`);
    expect(longQ.status).toBe(400);
    expect(longQ.body.error.details.q).toBeTruthy();
  });
});

describe("GET /public/products/:slug", () => {
  it("returns the exact ProductDetail shape with ordered nested data", async () => {
    const res = await request(app).get(`${API}/products/honing-tools`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe(PUBLIC_CACHE_CONTROL);
    expect(Object.keys(res.body).sort()).toEqual([
      "altImage",
      "applications",
      "category",
      "closeNote",
      "facts",
      "highlights",
      "id",
      "image",
      "imageTone",
      "images",
      "industries",
      "intro",
      "name",
      "seoDescription",
      "seoTitle",
      "slug",
      "sortIndex",
      "summary",
      "tagline",
      "updatedAt",
      "variants",
    ]);
    expect(res.body).not.toHaveProperty("onSite");
    expect(res.body).not.toHaveProperty("createdBy");
    expect(res.body).not.toHaveProperty("categoryId");
    expect(res.body.slug).toBe("honing-tools");
    expect(res.body.imageTone).toBe("dark");
    expect(res.body.altImage).toBe("/images/products/honing-tools-alt.jpg");
    expect(res.body.closeNote).toBe("Close note text");
    expect(res.body.seoTitle).toBe("Honing Tools SEO");
    expect(res.body.seoDescription).toBe("Honing Tools SEO description");
    expect(res.body.intro).toEqual(["Intro paragraph one", "Intro paragraph two"]);
    expect(res.body.highlights).toEqual(["Highlight one", "Highlight two"]);
    expect(res.body.facts).toEqual([{ label: "Material", value: "Diamond" }]);
    expect(res.body.applications).toEqual(["Hydraulic cylinders", "Valve bodies"]);
    expect(res.body.updatedAt).toBe(new Date(res.body.updatedAt).toISOString());
    expect(Object.keys(res.body.category).sort()).toEqual(["blurb", "id", "name", "short", "slug"]);
    expect(res.body.category).toEqual({
      id: catPrecisionId,
      slug: "precision",
      name: "Precision",
      short: "Precision",
      blurb: "Precision tools blurb",
    });

    expect(res.body.variants.map((v: { variantKey: string }) => v.variantKey)).toEqual([
      "plated",
      "coated",
    ]);
    for (const variant of res.body.variants) {
      expect(Object.keys(variant).sort()).toEqual([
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
    }
    const [v1, v2] = res.body.variants;
    expect(v1.group).toBeNull();
    expect(v1.image).toBeNull();
    expect(v1.note).toBeNull();
    expect(v2.group).toBe("Group B");
    expect(v2.image).toBe("/images/variants/coated.jpg");

    expect(v1.specGroups.map((g: { title: string }) => g.title)).toEqual([
      "Dimensions",
      "Second group",
    ]);
    for (const group of v1.specGroups) {
      expect(Object.keys(group).sort()).toEqual(["rows", "sortIndex", "title"]);
      for (const row of group.rows) {
        expect(Object.keys(row).sort()).toEqual(["label", "sortIndex", "value"]);
      }
    }
    expect(v1.specGroups[0].rows.map((r: { label: string }) => r.label)).toEqual([
      "Diameter",
      "Length",
    ]);
    expect(v1.specGroups[1].rows.map((r: { label: string }) => r.label)).toEqual(["Hardness"]);

    expect(v1.specTables.map((t: { title: string }) => t.title)).toEqual(["Sizes", "Grades"]);
    for (const table of v1.specTables) {
      expect(Object.keys(table).sort()).toEqual([
        "columns",
        "note",
        "rows",
        "sortIndex",
        "title",
      ]);
    }
    expect(v1.specTables[0].rows).toEqual([["10"], ["20"]]);
    expect(v1.specTables[0].note).toBeNull();
    expect(v1.specTables[1].columns).toEqual(["Grade", "Application"]);
    expect(v1.specTables[1].note).toBe("Grades note");

    expect(res.body.images.map((i: { url: string }) => i.url)).toEqual([
      "/images/products/honing-tools.jpg",
      "/images/products/honing-tools-alt.jpg",
    ]);
    for (const image of res.body.images) {
      expect(Object.keys(image).sort()).toEqual(["alt", "sortIndex", "url"]);
    }
    expect(res.body.images[0].alt).toBeNull();

    expect(res.body.industries).toEqual([
      { slug: "aerospace", name: "Aerospace" },
      { slug: "automotive", name: "Automotive" },
    ]);
  });

  it("returns null optional fields as stored on a sparse product", async () => {
    const res = await request(app).get(`${API}/products/grinding-wheels`);
    expect(res.status).toBe(200);
    expect(res.body.imageTone).toBeNull();
    expect(res.body.altImage).toBeNull();
    expect(res.body.closeNote).toBeNull();
    expect(res.body.seoTitle).toBeNull();
    expect(res.body.seoDescription).toBeNull();
    expect(res.body.variants).toEqual([]);
    expect(res.body.images).toEqual([]);
  });

  it("returns 404 NOT_FOUND for hidden and unknown slugs", async () => {
    const hidden = await request(app).get(`${API}/products/hidden-tools`);
    expect(hidden.status).toBe(404);
    expect(hidden.body.error.code).toBe("NOT_FOUND");
    expect(hidden.headers["cache-control"]).toBe(PUBLIC_CACHE_CONTROL);

    const unknown = await request(app).get(`${API}/products/no-such-product`);
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("NOT_FOUND");
  });
});

describe("GET /public/pages/:slug", () => {
  it("returns a published page with the exact shape", async () => {
    const res = await request(app).get(`${API}/pages/about`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe(PUBLIC_CACHE_CONTROL);
    expect(Object.keys(res.body).sort()).toEqual([
      "body",
      "seoDescription",
      "seoTitle",
      "slug",
      "title",
      "updatedAt",
    ]);
    expect(res.body).toEqual({
      slug: "about",
      title: "About Us",
      body: "# About Excel Abrasives",
      seoTitle: "About SEO",
      seoDescription: "About SEO description",
      updatedAt: expect.any(String),
    });
    expect(new Date(res.body.updatedAt).toISOString()).toBe(res.body.updatedAt);
  });

  it("returns 404 for unpublished and unknown slugs", async () => {
    const draft = await request(app).get(`${API}/pages/draft-page`);
    expect(draft.status).toBe(404);
    expect(draft.body.error.code).toBe("NOT_FOUND");

    const unknown = await request(app).get(`${API}/pages/nope`);
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("NOT_FOUND");
  });
});

describe("GET /public/redirects", () => {
  it("returns toPath and numeric statusCode on a hit", async () => {
    const res = await request(app).get(`${API}/redirects?path=${encodeURIComponent("/old-honing")}`);
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe(PUBLIC_CACHE_CONTROL);
    expect(res.body).toEqual({ toPath: "/products/honing-tools", statusCode: 301 });
    expect(typeof res.body.statusCode).toBe("number");
  });

  it("returns 404 NOT_FOUND on a miss", async () => {
    const res = await request(app).get(`${API}/redirects?path=${encodeURIComponent("/nope")}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("rejects missing or invalid path with 400 VALIDATION_ERROR", async () => {
    const missing = await request(app).get(`${API}/redirects`);
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("VALIDATION_ERROR");
    expect(missing.body.error.details.path).toBeTruthy();

    for (const bad of ["old-slug", "", `/${"a".repeat(255)}`]) {
      const res = await request(app).get(`${API}/redirects?path=${encodeURIComponent(bad)}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
      expect(res.body.error.details.path).toBeTruthy();
    }
  });
});

describe("POST /public/enquiries", () => {
  it("happy path: 201 { id }, DB row with status NEW, hashed IP, productId, sourcePage, userAgent", async () => {
    const before = await prisma.enquiry.count();
    const res = await request(app)
      .post(`${API}/enquiries`)
      .set("User-Agent", "TestAgent/1.0")
      .set("X-Forwarded-For", "203.0.113.9")
      .send({
        name: "Test Buyer",
        company: "Acme Ltd",
        phone: "9999900000",
        email: "buyer@example.com",
        productId: p1Id,
        message: "Need a quote for 50 pcs",
        sourcePage: "/products/honing-tools",
        website: "",
      });
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(Object.keys(res.body)).toEqual(["id"]);
    expect(typeof res.body.id).toBe("string");
    expect(res.body.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);

    const row = await prisma.enquiry.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.status).toBe("NEW");
    expect(row.name).toBe("Test Buyer");
    expect(row.company).toBe("Acme Ltd");
    expect(row.phone).toBe("9999900000");
    expect(row.email).toBe("buyer@example.com");
    expect(row.productId).toBe(p1Id);
    expect(row.message).toBe("Need a quote for 50 pcs");
    expect(row.sourcePage).toBe("/products/honing-tools");
    expect(row.userAgent).toBe("TestAgent/1.0");
    expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.ipHash).not.toContain("203.0.113.9");
    const expectedHash = createHmac("sha256", config.SESSION_SECRET)
      .update("203.0.113.9")
      .digest("hex");
    expect(row.ipHash).toBe(expectedHash);
    expect(await prisma.enquiry.count()).toBe(before + 1);
  });

  it("honeypot filled: 201 { id: null } and no row stored", async () => {
    const before = await prisma.enquiry.count();
    const res = await request(app).post(`${API}/enquiries`).send({
      name: "Bot",
      phone: "9999900000",
      message: "Spam message",
      website: "http://spam.example",
    });
    expect(res.status).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({ id: null });
    expect(await prisma.enquiry.count()).toBe(before);
  });

  it("rejects unknown fields with 400 VALIDATION_ERROR", async () => {
    const before = await prisma.enquiry.count();
    const res = await request(app).post(`${API}/enquiries`).send({
      name: "Test",
      phone: "9999900000",
      message: "Hello",
      extra: "nope",
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.extra).toBe("Unknown field");
    expect(await prisma.enquiry.count()).toBe(before);
  });

  it("rejects missing name/message and invalid email/phone with 400", async () => {
    const missing = await request(app)
      .post(`${API}/enquiries`)
      .send({ phone: "9999900000" });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("VALIDATION_ERROR");
    expect(missing.body.error.details.name).toBeTruthy();
    expect(missing.body.error.details.message).toBeTruthy();

    const badEmail = await request(app).post(`${API}/enquiries`).send({
      name: "Test",
      phone: "9999900000",
      email: "not-an-email",
      message: "Hello",
    });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.error.code).toBe("VALIDATION_ERROR");
    expect(badEmail.body.error.details.email).toBeTruthy();

    const shortPhone = await request(app).post(`${API}/enquiries`).send({
      name: "Test",
      phone: "12",
      message: "Hello",
    });
    expect(shortPhone.status).toBe(400);
    expect(shortPhone.body.error.details.phone).toBeTruthy();
  });

  it("treats empty optional strings as absent/null columns; truncates user agent to 255", async () => {
    const res = await request(app).post(`${API}/enquiries`).send({
      name: "Empty Opts",
      phone: "1234",
      message: "Hello there",
      company: "",
      email: "",
      productId: "",
      sourcePage: "",
    });
    expect(res.status).toBe(201);
    const row = await prisma.enquiry.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.company).toBeNull();
    expect(row.email).toBeNull();
    expect(row.productId).toBeNull();
    expect(row.sourcePage).toBeNull();
    expect(row.userAgent === null || row.userAgent.length <= 255).toBe(true);
  });

  it("accepts a productId referencing a hidden product (any existing product)", async () => {
    const res = await request(app).post(`${API}/enquiries`).send({
      name: "Hidden Link",
      phone: "9999900000",
      message: "Interested in internal product",
      productId: p4Id,
    });
    expect(res.status).toBe(201);
    const row = await prisma.enquiry.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.productId).toBe(p4Id);
  });

  it("rejects unknown productId with 400 and stores nothing", async () => {
    const before = await prisma.enquiry.count();
    const res = await request(app).post(`${API}/enquiries`).send({
      name: "Test",
      phone: "9999900000",
      message: "Hello",
      productId: newId(),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.productId).toBe("Unknown product");
    expect(await prisma.enquiry.count()).toBe(before);
  });

  it("injected turnstileVerify false: 400 turnstileToken failed, no row; missing token also 400", async () => {
    const rejectApp = createApp({ rateLimits: "off", turnstileVerify: async () => false });
    const before = await prisma.enquiry.count();

    const failed = await request(rejectApp).post(`${API}/enquiries`).send({
      name: "Turnstile Fail",
      phone: "9999900000",
      message: "Hello",
      turnstileToken: "some-token",
    });
    expect(failed.status).toBe(400);
    expect(failed.body.error.code).toBe("VALIDATION_ERROR");
    expect(failed.body.error.details.turnstileToken).toBe("Verification failed");
    expect(await prisma.enquiry.count()).toBe(before);

    const missing = await request(rejectApp).post(`${API}/enquiries`).send({
      name: "Turnstile Missing",
      phone: "9999900000",
      message: "Hello",
    });
    expect(missing.status).toBe(400);
    expect(missing.body.error.details.turnstileToken).toBe("Verification failed");
    expect(await prisma.enquiry.count()).toBe(before);
  });

  it("injected turnstileVerify true: 201 and row stored", async () => {
    const acceptApp = createApp({
      rateLimits: "off",
      turnstileVerify: async (token) => token === "good-token",
    });
    const res = await request(acceptApp).post(`${API}/enquiries`).send({
      name: "Turnstile Pass",
      phone: "9999900000",
      message: "Hello",
      turnstileToken: "good-token",
    });
    expect(res.status).toBe(201);
    const row = await prisma.enquiry.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.name).toBe("Turnstile Pass");
  });

  it("email skipped path still returns 201", async () => {
    // Test env has no RESEND_API_KEY / empty MAIL_FROM? MAIL_FROM is set in .env.local,
    // but RESEND_API_KEY is empty so Resend is "not configured" and the email is skipped.
    const res = await request(app).post(`${API}/enquiries`).send({
      name: "No Email Key",
      phone: "9999900000",
      message: "Still stored",
    });
    expect(res.status).toBe(201);
    expect(typeof res.body.id).toBe("string");
    const row = await prisma.enquiry.findUnique({ where: { id: res.body.id } });
    expect(row).not.toBeNull();
  });

  it("rate limit: enquiriesPerHour=2 → 3rd POST from the same IP is 429 RATE_LIMITED", async () => {
    const limitedApp = createApp({ rateLimits: { enquiriesPerHour: 2 } });
    const body = {
      name: "Rate Limited",
      phone: "9999900000",
      message: "Hello rate limit",
    };
    const first = await request(limitedApp).post(`${API}/enquiries`).send(body);
    expect(first.status).toBe(201);
    const second = await request(limitedApp).post(`${API}/enquiries`).send(body);
    expect(second.status).toBe(201);
    const third = await request(limitedApp).post(`${API}/enquiries`).send(body);
    expect(third.status).toBe(429);
    expect(third.headers["cache-control"]).toBe("no-store");
    expect(third.body).toEqual({
      error: { code: "RATE_LIMITED", message: "Too many enquiries. Try again later." },
    });
    expect(third.body.error.details).toBeUndefined();
    expect(third.headers["ratelimit-limit"]).toBeTruthy();
  });
});
