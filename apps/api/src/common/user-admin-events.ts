import type { Prisma, PrismaClient } from '@prisma/client';

/** WALLET_FORFEIT: xoá tài khoản, số dư Ví bị trừ về 0 (from = số dư trước, to = 0); khách đã đồng ý bỏ, hoặc admin xử lý dù chưa đồng ý (reason nêu rõ, kèm lý do admin).
 * COMMISSION_FORFEIT: admin huỷ hoa hồng chờ rút của người đã bị thu hồi quyền CTV (from = tổng tiền, to = 0, reason = số khoản và lý do admin).
 * AFFILIATE_REVOKE: dấu thu hồi quyền CTV đổi giá trị (from/to = ISO của dấu, null khi không có dấu); ghi cả khi vai trò không đổi.
 * SESSIONS_REVOKED: admin cắt mọi phiên đăng nhập mà không khoá (reason = lý do admin, to = số refresh token đã thu hồi).
 * STOREFRONT_PARTNER: admin bật/tắt cờ đối tác của gian hàng do người này làm chủ (reason = id gian hàng).
 * STOREFRONT_OWNER: admin đổi chủ gian hàng đối tác (from = id chủ cũ hoặc null, to = id chủ mới, reason = id gian hàng); ghi ở cả chủ cũ và chủ mới.
 * ZALO_LINKED: tài khoản Email tự gắn Zalo trên web (from = EMAIL, to = ZALO), hệ thống ghi, actor null.
 * ZALO_LINK_CONFLICT: lượt gắn Zalo bị từ chối vì Zalo đó đã thuộc tài khoản khác; ghi ở cả hai tài khoản, to = id tài khoản bên kia.
 * ACCOUNT_MERGED: admin gộp tài khoản Email vào tài khoản Zalo của ca ZALO_LINK_CONFLICT (W81-04); ghi ở cả hai tài khoản,
 *   from/to = JSON số dòng theo bảng và số dư trước/sau gộp, reason nêu tài khoản bên kia và mã xem trước.
 * DATA_EXPORT: khách tự xuất dữ liệu cá nhân (GET /me/data-export); dòng này cũng là mốc hạn mức 1 lần mỗi 24 giờ, actor null.
 * POINTS_TRANSFER_LOSS: R61 E2, ADMIN chuyển điểm đơn sàn đã cộng của người này sang người nhận đúng mà người này đã dùng bớt điểm
 *   (from = điểm đã cộng, to = điểm thu hồi được, reason = mã đơn đã che và số điểm không thu hồi được). Dấu để CSKH chú ý tài khoản.
 * PHONE_LINKED: khách tự gắn SĐT bằng mã trên web (tubu-r60; from/to = số đã che, from null khi trước đó chưa có số), hệ thống ghi, actor null.
 * PHONE_LINK_CONFLICT: lượt gắn SĐT bị từ chối vì số đã thuộc tài khoản khác; ghi ở cả hai tài khoản, to = id tài khoản bên kia, không chứa số.
 * PHONE_UNLINKED: số liên hệ tự gõ (chưa xác minh) của một tài khoản khách bị gỡ vì tài khoản khác xác minh số đó bằng mã (R63); from = số đã che, actor null. */
export type UserAdminEventKind =
  | 'ROLE'
  | 'STAFF_PERMISSIONS'
  | 'BLOCK'
  | 'UNBLOCK'
  | 'STOREFRONT_PARTNER'
  | 'STOREFRONT_OWNER'
  | 'WALLET_FORFEIT'
  | 'COMMISSION_FORFEIT'
  | 'AFFILIATE_REVOKE'
  | 'SESSIONS_REVOKED'
  | 'CONTACT_PHONE_SET'
  | 'ZALO_LINKED'
  | 'ZALO_LINK_CONFLICT'
  | 'ACCOUNT_MERGED'
  | 'DATA_EXPORT'
  | 'POINTS_TRANSFER_LOSS'
  | 'PHONE_LINKED'
  | 'PHONE_LINK_CONFLICT'
  | 'PHONE_UNLINKED';

type Db = Pick<PrismaClient, 'userAdminEvent'> | Prisma.TransactionClient;

/**
 * Ghi một dòng vào sổ việc admin làm trên tài khoản (bảng user_admin_events) — màn chi tiết người dùng đọc lại lịch sử
 * vai trò và khoá. Gọi trong cùng transaction với thay đổi khi có, để không có thay đổi nào thiếu dòng sổ.
 */
export function recordUserAdminEvent(
  db: Db,
  e: { userId: string; kind: UserAdminEventKind; from?: string | null; to?: string | null; reason?: string | null; actorId?: string | null },
) {
  return db.userAdminEvent.create({
    data: {
      userId: e.userId,
      kind: e.kind,
      fromValue: e.from ?? null,
      toValue: e.to ?? null,
      reason: e.reason ?? null,
      actorId: e.actorId ?? null,
    },
  });
}
