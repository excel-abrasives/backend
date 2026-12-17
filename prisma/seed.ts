import path from "node:path";
import fs from "node:fs";
import { PrismaClient } from "@prisma/client";
import { products, categories } from "../../public-site/lib/products.ts";
import { company, industries } from "../../public-site/lib/site.ts";
import { hashPassword } from "../src/services/auth.ts";
import { newId } from "../src/lib/ulid.ts";

// Load local env (same as src/config.ts) so SEED_* + DATABASE_URL resolve.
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

const prisma = new PrismaClient();

async function seedSettings() {
  const settings: Record<string, unknown> = {
    company: {
      name: company.name,
      legalName: company.legalName,
      address: company.address.full,
      phone: company.phone.display,
      email: company.email.display,
      gstin: "",
      website: company.url,
    },
    contact: {
      phone: company.phone.display,
      whatsapp: company.whatsapp.display,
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

  for (const [key, value] of Object.entries(settings)) {
    await prisma.setting.upsert({
      where: { key },
      create: { key, value: value as object },
      update: { value: value as object },
    });
  }
  return Object.keys(settings).length;
}

async function seedCatalogue() {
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
        // Replace nested specs for idempotency.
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
  };
}

async function seedAdmin() {
  const email = (process.env.SEED_ADMIN_EMAIL ?? "").trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD ?? "";
  if (!email || !password) {
    throw new Error("SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be set to seed the ADMIN user");
  }
  const existing = await prisma.user.findUnique({ where: { email } });
  const passwordHash = await hashPassword(password);
  if (existing) {
    await prisma.user.update({
      where: { id: existing.id },
      data: { role: "ADMIN", passwordHash, permissions: [], isActive: true, mustChangePassword: true },
    });
  } else {
    await prisma.user.create({
      data: {
        id: newId(),
        name: "Administrator",
        email,
        phone: null,
        passwordHash,
        role: "ADMIN",
        permissions: [],
        isActive: true,
        mustChangePassword: true,
      },
    });
  }
  return email;
}

async function main() {
  const settingsCount = await seedSettings();
  const catalogue = await seedCatalogue();
  const adminEmail = await seedAdmin();
  console.log(
    JSON.stringify({
      seeded: {
        categories: catalogue.categories,
        products: catalogue.products,
        variants: catalogue.variants,
        industries: catalogue.industries,
        settingsKeys: settingsCount,
        adminEmail,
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
