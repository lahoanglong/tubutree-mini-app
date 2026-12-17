import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * Gian hàng "đối tác" (tự đăng sản phẩm, tự giao, đối soát) nhận diện bằng cờ bền Storefront.isPartner, không suy từ vai trò
 * hiện tại của chủ: CTV đã mở gian hàng (Storefront.type = CTV, mỗi người một gian hàng) rồi được duyệt đại lý vẫn giữ loại CTV
 * để hoa hồng giới thiệu không đổi. Khi chủ rơi xuống CUSTOMER/AFFILIATE cờ chỉ tắt (gian hàng MERCHANT về loại CTV) lúc không còn
 * việc dở (đơn, đối soát, trả hàng không được mồ côi); còn vướng thì việc đổi vai trò bị từ chối (xem losesPartnerStore).
 */
export const PARTNER_STORE_WHERE: Prisma.StorefrontWhereInput = {
  OR: [{ type: 'MERCHANT' }, { isPartner: true }],
};

/**
 * Khoá tư vấn theo chủ gian hàng: thu hồi vai trò (kể cả khi chủ chưa có dòng gian hàng nào để khoá) và lần tạo gian hàng đầu tiên ở
 * Cổng người bán cùng giữ khoá này, để gian hàng vừa tạo luôn khớp vai trò chủ. Thứ tự: danh sách admin → khoá này → khoá phiếu →
 * dòng gian hàng → users. Đặt đơn không đụng khoá này.
 */
export async function lockStoreOwner(tx: Prisma.TransactionClient, ownerUserId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`store-owner:${ownerUserId}`}))`;
}

/**
 * Đổi vai trò làm gian hàng đối tác của chủ mất tư cách: chủ rơi xuống CUSTOMER/AFFILIATE từ DEALER/STAFF/ADMIN. DEALER lên
 * STAFF/ADMIN thì KHÔNG (thăng tạm thời, rbac chỉ trả về DEALER những đại lý có đơn đại lý đã duyệt khi bỏ quyền nhân viên).
 */
export function losesPartnerStore(from: string, to: string): boolean {
  return (to === 'CUSTOMER' || to === 'AFFILIATE') && (from === 'DEALER' || from === 'STAFF' || from === 'ADMIN');
}

export function isPartnerStore(store: { type: string; isPartner?: boolean | null }): boolean {
  return store.type === 'MERCHANT' || store.isPartner === true;
}

/** Gian hàng đã có phiếu đối soát nào chưa: cổng chung cho tab "Hàng trả về" (hasPayouts) và `listForMerchant` của chủ đã tắt cờ. */
export async function storeHasPayouts(db: { merchantPayout: { count(args: { where: { storefrontId: string } }): Promise<number> } }, storefrontId: string): Promise<boolean> {
  return (await db.merchantPayout.count({ where: { storefrontId } })) > 0;
}

/**
 * Dấu ở `reason` của dòng STOREFRONT_PARTNER false → true do admin bật tay (setStorePartner): `<id gian hàng>:ADMIN_TOGGLE`. Cờ bật từ
 * Cổng người bán hoặc duyệt đại lý ghi `<id gian hàng>` trơn. Cờ CTV có lần bật MỚI NHẤT mang dấu này là cờ admin, không bị đổi
 * CUSTOMER ↔ AFFILIATE đụng tới; cờ theo vai trò thì tắt khi chủ được đặt về CUSTOMER/AFFILIATE.
 */
export const ADMIN_TOGGLE_MARK = ':ADMIN_TOGGLE';

/**
 * Người nhận thông báo đơn mới của gian hàng đối tác: chủ HIỆN TẠI đọc lại sau khi đơn đã ghi, không dùng chủ lúc tính giá. Admin đổi chủ được
 * khi gian hàng chưa có đơn nào, nên chủ đọc từ trước lúc ghi đơn có thể đã bị thay: báo chủ cũ thì chủ mới không biết có đơn. Đọc lỗi thì dùng
 * chủ lúc tính giá (thông báo là nỗ lực tốt nhất); gian hàng mất chủ giữa chừng thì không báo ai.
 */
export async function merchantOrderRecipient(
  db: { storefront: { findUnique(args: { where: { id: string }; select: { ownerUserId: true } }): Promise<{ ownerUserId: string | null } | null> } },
  storefrontId: string,
  quotedOwnerUserId: string | null,
): Promise<string | null> {
  try {
    const row = await db.storefront.findUnique({ where: { id: storefrontId }, select: { ownerUserId: true } });
    return row ? row.ownerUserId : quotedOwnerUserId;
  } catch {
    return quotedOwnerUserId;
  }
}

export const OWNER_CHANGED_MESSAGE = 'Gian hàng vừa được giao cho người khác nên thay đổi của bạn không được lưu. Tải lại rồi kiểm tra.';

/**
 * Ghi gian hàng kèm điều kiện `ownerUserId` (chủ tìm ra lúc đầu): admin đổi chủ giữa lúc chủ cũ bấm Lưu thì lệnh ghi trượt (P2025) thay vì
 * dính thông tin (tài khoản ngân hàng, kho, ảnh) của chủ cũ vào gian hàng của chủ mới. Gọi trong catch: trượt vì đổi chủ thì ném 409, còn lại
 * ném lại lỗi gốc.
 */
export async function throwIfOwnerChanged(
  db: { storefront: { findUnique(args: { where: { id: string }; select: { ownerUserId: true } }): Promise<{ ownerUserId: string | null } | null> } },
  err: unknown,
  storefrontId: string,
  userId: string,
): Promise<void> {
  if (!(typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2025')) return;
  const row = await db.storefront.findUnique({ where: { id: storefrontId }, select: { ownerUserId: true } });
  if (!row || row.ownerUserId !== userId) throw new ConflictException(OWNER_CHANGED_MESSAGE);
}

/**
 * Bước trong transaction trước khi ghi sản phẩm tự giao: khoá dòng gian hàng FOR KEY SHARE rồi kiểm LẠI loại/cờ đối tác VÀ chủ. Admin giao gian hàng khác cho
 * người này (gỡ chủ gian hàng trống của họ) giữ FOR UPDATE cùng dòng: bước này chờ rồi thấy chủ đã đổi, nên sản phẩm không rơi vào gian hàng không chủ.
 */
export async function lockSellableStoreRow(
  tx: { $queryRaw<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T> },
  storeId: string,
  ownerUserId: string,
): Promise<{ type: string; isPartner: boolean } | null> {
  const [store] = await tx.$queryRaw<{ type: string; isPartner: boolean; ownerUserId: string | null }[]>`
    SELECT "type"::text AS "type", "isPartner", "ownerUserId" FROM "storefronts" WHERE "id" = ${storeId} FOR KEY SHARE`;
  if (!store) return null;
  if (store.ownerUserId !== ownerUserId) throw new ConflictException(OWNER_CHANGED_MESSAGE);
  return store;
}
