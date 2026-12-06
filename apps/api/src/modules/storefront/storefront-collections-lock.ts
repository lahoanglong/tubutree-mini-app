import type { Prisma } from '@prisma/client';

/**
 * Khoá giao dịch theo gian hàng cho danh sách BỘ sưu tập (tạo, xoá, sắp xếp lại): đọc danh sách và ghi sortOrder thành một khối.
 * Khác lockCollection (khoá theo một bộ, dùng cho món trong bộ).
 */
export async function lockStorefrontCollections(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, storefrontId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('storefront-collections'), hashtext(${storefrontId}))`;
}
