import type { Prisma } from '@prisma/client';
import { GENERIC_CATALOG_BRANDS, canonicalCatalogBrand, catalogBrandSpellings } from '@tubutree/shared-types';

/** `admin_audit_logs.action` khi admin gỡ món khỏi thương hiệu: món có trong sổ này không bao giờ được máy tự nối lại. */
export const BRAND_DETACH_ACTION = 'BRAND_PRODUCT_DETACH';
/** `admin_audit_logs.action` khi script nối bù món cũ: bản tin người theo dõi không gọi các món này là "món mới". */
export const BRAND_BACKFILL_ACTION = 'PRODUCT_BRAND_BACKFILL';

export interface BrandRow {
  id: string;
  name: string;
}
/** Các dòng thương hiệu khớp chữ `products.brand`; chỉ được nối khi có đúng một dòng. Chữ chung thì luôn rỗng. */
export type BrandMatcher = (brand: string) => readonly BrandRow[];

const keyOf = (name: string): string => canonicalCatalogBrand(name.normalize('NFC').trim()).toLowerCase();

const COMMON_KEYS = new Set(GENERIC_CATALOG_BRANDS.map(keyOf));
/** Chữ chung (rỗng, "Tubu Tree"), không phân biệt hoa thường như lúc khớp tên. */
export const isCommonBrandText = (brand: string): boolean => COMMON_KEYS.has(keyOf(brand));

export function brandMatcher(rows: readonly BrandRow[]): BrandMatcher {
  const byKey = new Map<string, BrandRow[]>();
  for (const row of rows) byKey.set(keyOf(row.name), [...(byKey.get(keyOf(row.name)) ?? []), row]);
  return (brand) => (isCommonBrandText(brand) ? [] : (byKey.get(keyOf(brand)) ?? []));
}

/** Tra `brandId` theo tên cho cả một lượt đồng bộ: bảng thương hiệu chỉ đọc một lần, ở món đầu tiên cần tới. Đọc lỗi thì món sau đọc lại. */
export function brandIdLookup(db: Pick<Prisma.TransactionClient, 'brand'>): (brand: string) => Promise<string | null> {
  let loading: Promise<BrandMatcher> | null = null;
  return async (brand) => {
    if (isCommonBrandText(brand)) return null;
    loading ??= db.brand.findMany({ select: { id: true, name: true } }).then(brandMatcher);
    try {
      const rows = (await loading)(brand);
      return rows.length === 1 ? rows[0]!.id : null;
    } catch (err) {
      loading = null;
      throw err;
    }
  };
}

/** Món còn gắn thương hiệu chung "Tubu Tree" trong khi cột `brand` đã ghi một thương hiệu cụ thể. */
export const isStaleCommonLink = (linkedName: string | null | undefined, brand: string): boolean =>
  !!linkedName && isCommonBrandText(linkedName) && !isCommonBrandText(brand);

/**
 * Món của trang thương hiệu: món gắn đúng thương hiệu, cộng món ghi tên thương hiệu ở `products.brand` nhưng chưa gắn hay còn gắn thương hiệu
 * chung, để số trên trang khớp danh sách lọc theo thương hiệu. Món admin đã gỡ thì không kéo lại.
 */
export async function brandProductsWhere(db: Pick<Prisma.TransactionClient, 'adminAuditLog'>, brand: BrandRow): Promise<Prisma.ProductWhereInput> {
  if (isCommonBrandText(brand.name)) return { brandId: brand.id };
  return {
    OR: [
      { brandId: brand.id },
      {
        // Gian đối tác tự gõ tên thương hiệu nên không nối theo chữ (cùng luật với script nối bù).
        storefrontId: null,
        brand: { in: [...catalogBrandSpellings(brand.name)], mode: 'insensitive' },
        id: { notIn: await detachedFrom(db, brand.id) },
        OR: [{ brandId: null }, { brandRef: { name: { in: GENERIC_CATALOG_BRANDS.filter(Boolean), mode: 'insensitive' } } }],
      },
    ],
  };
}

/** Món admin đã gỡ khỏi đúng thương hiệu này; gỡ khỏi thương hiệu khác (như "Tubu Tree") không tính. */
async function detachedFrom(db: Pick<Prisma.TransactionClient, 'adminAuditLog'>, brandId: string): Promise<string[]> {
  const logs = await db.adminAuditLog.findMany({ where: { action: BRAND_DETACH_ACTION }, select: { targetIds: true, payload: true } });
  return [...new Set(logs.filter((l) => (l.payload as { brandId?: string } | null)?.brandId === brandId).flatMap((l) => l.targetIds))];
}

/**
 * Slug trang thương hiệu của một món: theo liên kết `brandId`; món chưa gắn hay còn gắn thương hiệu chung thì tra theo chữ `brand`,
 * cùng điều kiện với `brandProductsWhere`. Thương hiệu chưa công khai thì null (trang sẽ 404).
 */
export async function publicBrandSlug(
  db: Pick<Prisma.TransactionClient, 'adminAuditLog' | 'brand'>,
  product: { id: string; brand: string; storefrontId?: string | null },
  brandRef: { name: string; slug: string; isPublished: boolean } | null | undefined,
): Promise<string | null> {
  if (brandRef === undefined) return null;
  if (brandRef && !isStaleCommonLink(brandRef.name, product.brand)) return brandRef.isPublished ? brandRef.slug : null;
  if (product.storefrontId || !product.brand || isCommonBrandText(product.brand)) return null;
  const own = await db.brand.findFirst({
    where: { isPublished: true, name: { in: [...catalogBrandSpellings(product.brand)], mode: 'insensitive' } },
    select: { id: true, slug: true },
  });
  if (!own || (await detachedFrom(db, own.id)).includes(product.id)) return null;
  return own.slug;
}

export async function wasDetachedByAdmin(db: Pick<Prisma.TransactionClient, 'adminAuditLog'>, productId: string): Promise<boolean> {
  return (await db.adminAuditLog.findFirst({ where: { action: BRAND_DETACH_ACTION, targetIds: { has: productId } }, select: { id: true } })) !== null;
}
