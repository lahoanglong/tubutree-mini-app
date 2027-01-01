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
  const detached = await db.adminAuditLog.findMany({ where: { action: BRAND_DETACH_ACTION }, select: { targetIds: true } });
  return {
    OR: [
      { brandId: brand.id },
      {
        brand: { in: [...catalogBrandSpellings(brand.name)], mode: 'insensitive' },
        id: { notIn: detached.flatMap((d) => d.targetIds) },
        OR: [{ brandId: null }, { brandRef: { name: { in: GENERIC_CATALOG_BRANDS.filter(Boolean), mode: 'insensitive' } } }],
      },
    ],
  };
}

export async function wasDetachedByAdmin(db: Pick<Prisma.TransactionClient, 'adminAuditLog'>, productId: string): Promise<boolean> {
  return (await db.adminAuditLog.findFirst({ where: { action: BRAND_DETACH_ACTION, targetIds: { has: productId } }, select: { id: true } })) !== null;
}
