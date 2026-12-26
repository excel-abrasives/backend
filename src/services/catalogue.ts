import type { Prisma } from "@prisma/client";
import type {
  VariantSpecGroup,
  VariantSpecRow,
  VariantSpecTable,
} from "@prisma/client";
import { prisma } from "../db.js";
import {
  decodeSortIndexCursor,
  encodeSortIndexCursor,
  paginate,
  sortIndexKeysetAfter,
  type SortIndexCursor,
} from "../lib/pagination.js";
import { escapeLike } from "../lib/search.js";

export const variantDetailInclude = {
  specGroups: {
    orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
    include: {
      rows: { orderBy: [{ sortIndex: "asc" }, { id: "asc" }] },
    },
  },
  specTables: { orderBy: [{ sortIndex: "asc" }, { id: "asc" }] },
} satisfies Prisma.ProductVariantInclude;

export type VariantWithSpecs = Prisma.ProductVariantGetPayload<{
  include: typeof variantDetailInclude;
}>;

/** Shared include for the public/admin/sales ProductDetail shape. */
export const productDetailInclude = {
  category: { select: { id: true, slug: true, name: true, short: true, blurb: true } },
  variants: {
    orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
    include: variantDetailInclude,
  },
  images: { orderBy: [{ sortIndex: "asc" }, { id: "asc" }] },
  industryProducts: {
    select: { industry: { select: { slug: true, name: true } } },
  },
} satisfies Prisma.ProductInclude;

export type ProductWithDetail = Prisma.ProductGetPayload<{
  include: typeof productDetailInclude;
}>;

export function serializeVariant(variant: VariantWithSpecs) {
  return {
    id: variant.id,
    variantKey: variant.variantKey,
    name: variant.name,
    group: variant.group,
    description: variant.description,
    features: variant.features,
    image: variant.image,
    note: variant.note,
    sortIndex: variant.sortIndex,
    specGroups: variant.specGroups.map((group) => ({
      title: group.title,
      sortIndex: group.sortIndex,
      rows: group.rows.map((row) => ({
        label: row.label,
        value: row.value,
        sortIndex: row.sortIndex,
      })),
    })),
    specTables: variant.specTables.map((table) => ({
      title: table.title,
      columns: table.columns,
      rows: table.rows,
      note: table.note,
      sortIndex: table.sortIndex,
    })),
  };
}

/** Exact public ProductDetail shape (no staff-only fields). */
export function serializeProductDetail(product: ProductWithDetail) {
  const industries = product.industryProducts
    .map((link) => ({ slug: link.industry.slug, name: link.industry.name }))
    .sort((a, b) => {
      if (a.name < b.name) return -1;
      if (a.name > b.name) return 1;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });

  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    tagline: product.tagline,
    summary: product.summary,
    intro: product.intro,
    highlights: product.highlights,
    facts: product.facts,
    applications: product.applications,
    image: product.image,
    imageTone: product.imageTone,
    altImage: product.altImage,
    closeNote: product.closeNote,
    seoTitle: product.seoTitle,
    seoDescription: product.seoDescription,
    sortIndex: product.sortIndex,
    updatedAt: product.updatedAt.toISOString(),
    category: {
      id: product.category.id,
      slug: product.category.slug,
      name: product.category.name,
      short: product.category.short,
      blurb: product.category.blurb,
    },
    variants: product.variants.map(serializeVariant),
    images: product.images.map((image) => ({
      url: image.url,
      alt: image.alt,
      sortIndex: image.sortIndex,
    })),
    industries,
  };
}

/**
 * Admin-only variant shape: same contract fields plus the database ids the
 * portal editor needs to address spec groups / rows / tables via the
 * sub-resource endpoints. The public serializer above stays id-free per contract.
 */
export function serializeAdminVariant(variant: ProductWithDetail["variants"][number]) {
  return {
    ...serializeVariant(variant),
    specGroups: variant.specGroups.map((group) => ({
      id: group.id,
      title: group.title,
      sortIndex: group.sortIndex,
      rows: group.rows.map((row) => ({
        id: row.id,
        label: row.label,
        value: row.value,
        sortIndex: row.sortIndex,
      })),
    })),
    specTables: variant.specTables.map((table) => ({
      id: table.id,
      title: table.title,
      columns: table.columns,
      rows: table.rows,
      note: table.note,
      sortIndex: table.sortIndex,
    })),
  };
}

export function serializeAdminProductDetail(product: ProductWithDetail) {
  return {
    ...serializeProductDetail(product),
    onSite: product.onSite,
    createdAt: product.createdAt.toISOString(),
    variants: product.variants.map(serializeAdminVariant),
  };
}

export function serializeSalesProductDetail(product: ProductWithDetail) {
  return {
    ...serializeProductDetail(product),
    onSite: product.onSite,
  };
}

export function serializeProductCard(row: {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  summary: string;
  image: string;
  imageTone: string | null;
  sortIndex: number;
  category: { slug: string; name: string; short: string };
}) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    tagline: row.tagline,
    summary: row.summary,
    image: row.image,
    imageTone: row.imageTone,
    category: {
      slug: row.category.slug,
      name: row.category.name,
      short: row.category.short,
    },
    sortIndex: row.sortIndex,
  };
}

/** Spec sub-resource serializers include database ids so the portal editor can patch/delete. */
export function serializeSpecRow(row: VariantSpecRow) {
  return {
    id: row.id,
    label: row.label,
    value: row.value,
    sortIndex: row.sortIndex,
  };
}

export function serializeSpecGroup(group: VariantSpecGroup & { rows?: VariantSpecRow[] }) {
  return {
    id: group.id,
    title: group.title,
    sortIndex: group.sortIndex,
    rows: (group.rows ?? []).map(serializeSpecRow),
  };
}

export function serializeSpecTable(table: VariantSpecTable) {
  return {
    id: table.id,
    title: table.title,
    columns: table.columns,
    rows: table.rows,
    note: table.note,
    sortIndex: table.sortIndex,
  };
}

// ------------------------------------------------------------------ product list (admin / sales / public)

export interface ProductListFilters {
  q?: string;
  category?: string;
  onSite?: boolean;
  cursor?: SortIndexCursor;
  limit: number;
}

export const productCardSelect = {
  id: true,
  slug: true,
  name: true,
  tagline: true,
  summary: true,
  image: true,
  imageTone: true,
  sortIndex: true,
  category: { select: { slug: true, name: true, short: true } },
} satisfies Prisma.ProductSelect;

export const salesProductCardSelect = {
  ...productCardSelect,
  onSite: true,
} satisfies Prisma.ProductSelect;

export const adminProductCardSelect = {
  ...salesProductCardSelect,
  updatedAt: true,
  _count: { select: { variants: true } },
} satisfies Prisma.ProductSelect;

export function decodeProductListCursor(raw: string): SortIndexCursor {
  return decodeSortIndexCursor(raw);
}

export function productListWhere(filters: Omit<ProductListFilters, "limit">): Prisma.ProductWhereInput {
  const and: Prisma.ProductWhereInput[] = [];
  if (filters.q !== undefined) {
    const needle = escapeLike(filters.q);
    and.push({
      OR: [
        { name: { contains: needle } },
        { tagline: { contains: needle } },
        { slug: { contains: needle } },
      ],
    });
  }
  if (filters.cursor !== undefined) {
    and.push(sortIndexKeysetAfter<Prisma.ProductWhereInput>(filters.cursor));
  }
  return {
    ...(filters.onSite !== undefined ? { onSite: filters.onSite } : {}),
    ...(filters.category !== undefined ? { category: { slug: filters.category } } : {}),
    ...(and.length > 0 ? { AND: and } : {}),
  };
}

async function listProductCardsWithSelect<S extends Prisma.ProductSelect>(
  filters: ProductListFilters,
  select: S,
) {
  const rows = await prisma.product.findMany({
    where: productListWhere(filters),
    orderBy: [{ sortIndex: "asc" }, { id: "asc" }],
    take: filters.limit + 1,
    select,
  });
  return paginate(rows, filters.limit, (last) => {
    const row = last as unknown as { sortIndex: number; id: string };
    return encodeSortIndexCursor({ s: row.sortIndex, i: row.id });
  });
}

export async function listPublicProductCards(filters: ProductListFilters) {
  return listProductCardsWithSelect(filters, productCardSelect);
}

export async function listSalesProductCards(filters: ProductListFilters) {
  return listProductCardsWithSelect(filters, salesProductCardSelect);
}

export async function listAdminProductCards(filters: ProductListFilters) {
  return listProductCardsWithSelect(filters, adminProductCardSelect);
}
