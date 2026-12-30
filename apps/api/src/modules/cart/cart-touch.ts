import type { Prisma } from '@prisma/client';

/**
 * Đẩy `carts.updatedAt` lên giờ hiện tại khi khách đổi món (`@updatedAt` chỉ chạy khi ghi chính dòng `carts`). Nhắc giỏ bỏ quên đếm giờ để
 * yên từ mốc này, nên không đẩy thì khách đang mua vẫn bị nhắc.
 *
 * `reopen` false: giỏ đã nhắc thì vẫn tính là đã nhắc (dời cả `abandonRemindedAt`), để đổi món không sinh thêm tin nhắc. Lệnh có điều kiện
 * phải chạy TRƯỚC: ghi `updatedAt` rồi mới so thì không còn giỏ nào khớp. Giỏ đã bị gộp tài khoản xoá giữa chừng thì không dòng nào khớp.
 */
export async function touchCartRow(db: Pick<Prisma.TransactionClient, 'cart'>, cartId: string, reopen: boolean): Promise<void> {
  const now = new Date();
  if (!reopen) {
    const kept = await db.cart.updateMany({
      where: { id: cartId, abandonRemindedAt: { gte: db.cart.fields.updatedAt } },
      data: { updatedAt: now, abandonRemindedAt: now },
    });
    if (kept.count > 0) return;
  }
  await db.cart.updateMany({ where: { id: cartId }, data: { updatedAt: now } });
}
