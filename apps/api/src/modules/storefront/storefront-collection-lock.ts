import type { Prisma } from '@prisma/client';

/**
 * Khoá giao dịch theo bộ sưu tập gian hàng: mọi đường thêm món vào một bộ (CTV `addItem`, đối tác `addResellProduct`, tự gắn món mới ở `createProduct`)
 * lấy khoá này TRƯỚC khi đếm và tạo, để hai lệnh cùng bộ chạy lần lượt (không vượt trần số món, không trùng sortOrder). StorefrontItem không có unique
 * (collectionId, productId) nên kiểm trùng cũng phải nằm trong khoá. Khoá hai tham số: không đụng khoá một tham số của chỗ khác.
 */
export async function lockCollection(tx: Pick<Prisma.TransactionClient, '$executeRaw'>, collectionId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('resell-item'), hashtext(${collectionId}))`;
}
