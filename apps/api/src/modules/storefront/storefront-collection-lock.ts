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
