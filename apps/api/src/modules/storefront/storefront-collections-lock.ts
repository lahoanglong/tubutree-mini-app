import type { Prisma } from '@prisma/client';

/**
 * Khoá giao dịch theo GIAN HÀNG cho danh sách bộ sưu tập (tạo, áp mẫu, xoá, sắp xếp lại): đọc danh sách và ghi sortOrder thành một khối.
 * Khác lockCollection (storefront-collection-lock.ts, khoá theo MỘT bộ cho món trong bộ; nằm ở chuỗi fix/tubu-additem-lock, gom hai tệp thành một khi gom).
 *
 * THỨ TỰ KHOÁ khi một giao dịch cần cả hai: gian hàng (lockStorefrontCollections) TRƯỚC, bộ (lockCollection) SAU. Hiện không có đường nào lấy cả hai;
 * đường nào thêm sau này phải theo thứ tự này để không đảo khoá và deadlock với deleteCollection (khoá gian hàng rồi xoá kéo theo món của bộ).
 */
export async function lockStorefrontCollections(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, storefrontId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('storefront-collections'), hashtext(${storefrontId}))`;
}
