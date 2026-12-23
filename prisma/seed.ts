import path from "node:path";
import fs from "node:fs";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { ulid } from "ulid";
import { products, categories } from "./seed-data/products.ts";
import { company, industries } from "./seed-data/site.ts";

// Load local env (same as src/config.ts) so SEED_* + DATABASE_URL resolve.
// Seed catalogue/site data is vendored in prisma/seed-data/ so this script has no
// dependency on the sibling public-site folder.
for (const file of [".env.local", ".env"]) {
  const p = path.resolve(process.cwd(), file);
  if (fs.existsSync(p)) {
    try {
      process.loadEnvFile(p);
    } catch {
      // ignore
    }
  }
}

// Decoupled from src/: keep the tiny constants the seed needs local so the seed has
// no dependency on src/config.ts, src/db.ts or src/services/auth.ts.
const BCRYPT_COST = 12;
const ALL_PERMISSIONS = [
  "products.manage",
  "enquiries.manage",
  "settings.manage",
  "users.manage",
  "payments.approve",
  "dispatch.mark",
  "reports.export",
  "proformas.view_all",
  "visits.view_all",
  "customers.assign",
  "data.import",
  "sales.work",
] as const;

const FORCE = process.argv.includes("--force");

const prisma = new PrismaClient();

function newId(): string {
  return ulid();
}

async function seedSettings(): Promise<{ inserted: number; skipped: number }> {
  const settings: Record<string, unknown> = {
    company: {
      name: company.name,
      legalName: company.legalName,
      tagline: company.tagline,
      description: company.description,
      address: company.address.full,
      phone: company.phone.display,
      email: company.email.display,
      gstin: "",
      website: company.url,
    },
    contact: {
      phone: company.phone.display,
      whatsapp: company.whatsapp.href,
      email: company.email.display,
      hours: company.hours,
      addressLine1: company.address.line1,
      addressLine2: company.address.line2,
      region: company.address.region,
      mapQuery: company.address.mapQuery,
    },
    socials: {},
    analytics: {},
    enquiryRecipients: ["sales@excelabrasive.com"],
    payment: {
      upiVpa: process.env.UPI_VPA || "",
      payeeName: process.env.UPI_PAYEE_NAME || "",
    },
    piNumbering: { format: "EA/PI/{FY}/{SEQ}", fyStartMonth: 4, seqPadding: 4 },
    taxDefaults: { defaultGstPct: 18, stateCode: "06" },
  };

  let inserted = 0;
  let skipped = 0;
  for (const [key, value] of Object.entries(settings)) {
    const existing = await prisma.setting.findUnique({ where: { key } });
    if (existing && !FORCE) {
      skipped++;
      continue;
    }
    await prisma.setting.upsert({
      where: { key },
      create: { key, value: value as object },
      update: { value: value as object },
    });
    inserted++;
  }
  return { inserted, skipped };
}

async function seedCatalogue(): Promise<{
  categories: number;
  products: number;
  variants: number;
  industries: number;
  skipped: boolean;
}> {
  const existingProducts = await prisma.product.count();
  if (existingProducts > 0 && !FORCE) {
    console.log(
      `[seed] products table not empty (${existingProducts} rows) — skipping catalogue import (use --force to overwrite)`,
    );
    return { categories: 0, products: 0, variants: 0, industries: 0, skipped: true };
  }

  const categoryIdBySlug = new Map<string, string>();
  for (let i = 0; i < categories.length; i++) {
    const c = categories[i]!;
    const existing = await prisma.category.findUnique({ where: { slug: c.id } });
    const row = existing
      ? await prisma.category.update({
          where: { id: existing.id },
          data: { name: c.name, short: c.short, blurb: c.blurb, sortIndex: i },
        })
      : await prisma.category.create({
          data: { id: newId(), slug: c.id, name: c.name, short: c.short, blurb: c.blurb, sortIndex: i },
        });
    categoryIdBySlug.set(c.id, row.id);
  }

  const productIdBySlug = new Map<string, string>();
  let variantCount = 0;

  for (const p of products) {
    const categoryId = categoryIdBySlug.get(p.category);
    if (!categoryId) throw new Error(`Unknown category ${p.category} for ${p.slug}`);
    const sortIndex = Number(p.index) || products.findIndex((x) => x.slug === p.slug) + 1;

    const existing = await prisma.product.findUnique({ where: { slug: p.slug } });
    const base = {
      categoryId,
      name: p.name,
      tagline: p.tagline,
      summary: p.summary,
      intro: p.intro,
      highlights: p.highlights,
      facts: p.facts,
      applications: p.applications,
      image: p.image,
      imageTone: p.imageTone ?? null,
      altImage: p.altImage ?? null,
      closeNote: p.closeNote ?? null,
      seoTitle: p.seo.title ?? null,
      seoDescription: p.seo.description ?? null,
      sortIndex,
      onSite: true,
    };
    const row = existing
      ? await prisma.product.update({ where: { id: existing.id }, data: base })
      : await prisma.product.create({
          data: { id: newId(), slug: p.slug, ...base },
        });
    productIdBySlug.set(p.slug, row.id);

    for (let vi = 0; vi < p.variants.length; vi++) {
      const v = p.variants[vi]!;
      const variantBase = {
        name: v.name,
        group: v.group ?? null,
        description: v.description,
        features: v.features ?? [],
        image: v.image ?? null,
        note: v.note ?? null,
        sortIndex: vi,
      };
      const existingVariant = await prisma.productVariant.findUnique({
        where: { productId_variantKey: { productId: row.id, variantKey: v.id } },
      });
      let variantRow;
      if (existingVariant) {
        variantRow = await prisma.productVariant.update({
          where: { id: existingVariant.id },
          data: variantBase,
        });
        // Replace nested specs so re-runs keep the DB matching the source files.
        await prisma.variantSpecGroup.deleteMany({ where: { variantId: variantRow.id } });
        await prisma.variantSpecTable.deleteMany({ where: { variantId: variantRow.id } });
      } else {
        variantRow = await prisma.productVariant.create({
          data: { id: newId(), productId: row.id, variantKey: v.id, ...variantBase },
        });
      }
      variantCount++;

      if (v.specs) {
        await prisma.variantSpecGroup.create({
          data: {
            id: newId(),
            variantId: variantRow.id,
            title: v.specs.title ?? null,
            sortIndex: 0,
            rows: {
              create: v.specs.rows.map((r, ri) => ({
                id: newId(),
                label: r.label,
                value: r.value,
                sortIndex: ri,
              })),
            },
          },
        });
      }
      if (v.tables && v.tables.length) {
        for (let ti = 0; ti < v.tables.length; ti++) {
          const t = v.tables[ti]!;
          await prisma.variantSpecTable.create({
            data: {
              id: newId(),
              variantId: variantRow.id,
              title: t.title ?? null,
              columns: t.columns,
              rows: t.rows,
              note: t.note ?? null,
              sortIndex: ti,
            },
          });
        }
      }
    }
  }

  // Industries + links
  for (let ii = 0; ii < industries.length; ii++) {
    const ind = industries[ii]!;
    const existing = await prisma.industry.findUnique({ where: { slug: ind.id } });
    const indBase = { name: ind.name, description: ind.description, image: ind.image, sortIndex: ii };
    const indRow = existing
      ? await prisma.industry.update({ where: { id: existing.id }, data: indBase })
      : await prisma.industry.create({ data: { id: newId(), slug: ind.id, ...indBase } });

    await prisma.industryProduct.deleteMany({ where: { industryId: indRow.id } });
    const links = ind.products
      .map((slug, idx) => {
        const productId = productIdBySlug.get(slug);
        return productId ? { industryId: indRow.id, productId, sortIndex: idx } : null;
      })
      .filter((x): x is { industryId: string; productId: string; sortIndex: number } => x !== null);
    if (links.length) await prisma.industryProduct.createMany({ data: links });
  }

  return {
    categories: categories.length,
    products: products.length,
    variants: variantCount,
    industries: industries.length,
    skipped: false,
  };
}

async function seedAdmin(): Promise<{ email: string; action: "created" | "updated" | "unchanged" }> {
  const email = (process.env.SEED_ADMIN_EMAIL ?? "").trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD ?? "";
  if (!email || !password) {
    throw new Error("SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be set to seed the ADMIN user");
  }
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing && !FORCE) {
    return { email, action: "unchanged" };
  }
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  if (existing) {
    await prisma.user.update({
      where: { id: existing.id },
      data: {
        role: "ADMIN",
        passwordHash,
        permissions: [...ALL_PERMISSIONS],
        isActive: true,
        mustChangePassword: true,
      },
    });
    return { email, action: "updated" };
  }
  await prisma.user.create({
    data: {
      id: newId(),
      name: "Administrator",
      email,
      phone: null,
      passwordHash,
      role: "ADMIN",
      permissions: [...ALL_PERMISSIONS],
      isActive: true,
      mustChangePassword: true,
    },
  });
  return { email, action: "created" };
}

async function main() {
  if (FORCE && process.env.NODE_ENV === "production") {
    throw new Error("Refusing to run seed with --force when NODE_ENV=production");
  }
  const adminPassword = process.env.SEED_ADMIN_PASSWORD ?? "";
  if (Buffer.byteLength(adminPassword, "utf8") > 72) {
    throw new Error("SEED_ADMIN_PASSWORD must be at most 72 UTF-8 bytes (bcrypt limit)");
  }
  const settings = await seedSettings();
  const catalogue = await seedCatalogue();
  const admin = await seedAdmin();
  console.log(
    JSON.stringify({
      mode: FORCE ? "force" : "create-missing-only",
      seeded: {
        categories: catalogue.categories,
        products: catalogue.products,
        variants: catalogue.variants,
        industries: catalogue.industries,
        catalogueSkipped: catalogue.skipped,
        settingsInserted: settings.inserted,
        settingsSkipped: settings.skipped,
        adminEmail: admin.email,
        adminAction: admin.action,
      },
    }),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
