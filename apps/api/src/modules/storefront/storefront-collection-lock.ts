import type { Prisma } from '@prisma/client';

/**
 * Khoá giao dịch theo bộ sưu tập gian hàng: mọi đường thêm món vào một bộ (CTV `addItem`, đối tác `addResellProduct`, tự gắn món mới ở `createProduct`)
 * lấy khoá này TRƯỚC khi đếm và tạo, để hai lệnh cùng bộ chạy lần lượt (không vượt trần số món, không trùng sortOrder). StorefrontItem không có unique
 * (collectionId, productId) nên kiểm trùng cũng phải nằm trong khoá. Khoá hai tham số: không đụng khoá một tham số của chỗ khác.
 */
export async function lockCollection(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, collectionId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('resell-item'), hashtext(${collectionId}))`;
}

/**
 * sortOrder kế tiếp của bộ sưu tập: max(sortOrder)+1 (bộ rỗng thì 0). Gọi SAU lockCollection. Không dùng count: xoá một món giữa bộ rồi thêm món mới
 * làm count nhỏ hơn max và sortOrder trùng với món cuối.
 */
export async function nextSortOrder(tx: Pick<Prisma.TransactionClient, 'storefrontItem'>, collectionId: string): Promise<number> {
  const agg = await tx.storefrontItem.aggregate({ where: { collectionId }, _max: { sortOrder: true } });
  return (agg._max.sortOrder ?? -1) + 1;
}

/**
 * Khoá giao dịch theo GIAN HÀNG cho danh sách bộ sưu tập (tạo, áp mẫu, xoá, sắp xếp lại): đọc danh sách và ghi sortOrder thành một khối.
 * Khác lockCollection (khoá theo MỘT bộ cho món trong bộ).
 *
 * THỨ TỰ KHOÁ khi một giao dịch cần cả hai: gian hàng (lockStorefrontCollections) TRƯỚC, bộ (lockCollection) SAU. Hiện không có đường nào lấy cả hai;
 * đường nào thêm sau này phải theo thứ tự này để không đảo khoá và deadlock với deleteCollection (khoá gian hàng rồi xoá kéo theo món của bộ).
 */
export async function lockStorefrontCollections(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, storefrontId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('storefront-collections'), hashtext(${storefrontId}))`;
}
