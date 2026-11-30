import { Prisma } from '@prisma/client';

/** zaloId của phiên khách vãng lai theo deviceId (`guest_<deviceId>`, cả dòng đã gộp `guest_..._merged_...`). */
const GUEST_ZALO_PREFIX = 'guest_';
/** zaloId của tài khoản đăng nhập web bằng email (`email_<băm hộp thư>`, EMAIL_LOGIN_ZALO_PREFIX ở auth/web-login/email-otp.rules.ts). */
export const EMAIL_ZALO_PREFIX = 'email_';

/**
 * "User thật" (Q-05, siết theo PO A3 30/11): có SĐT, hoặc zaloId của Zalo thật. Hai loại zaloId không phải Zalo:
 * - `guest_<deviceId>`: tạo vô hạn chỉ bằng deviceId mới.
 * - `email_<băm>`: tài khoản web đăng nhập bằng email, chưa chứng minh SĐT hay Zalo.
 * Không phải user thật thì không nhận hay được đếm vào quyền lợi khuyến mãi (voucher chào mừng, mã công khai, freeship đơn đầu, mua chung,
 * nhiệm vụ mời bạn, Điểm Xanh từ điểm danh, game, nhiệm vụ và chặng mùa); vẫn mua hàng và tích điểm đơn như thường. Có SĐT thì là user thật
 * kể cả khi dòng vẫn mang zaloId guest_/email_ (SĐT từ phoneToken Zalo, hay SĐT liên hệ tài khoản web tự lưu: UsersService.setContactPhone).
 * Việc chỉ cần biết "đã đăng nhập, không phải phiên vãng lai" (chat CSKH, link đơn, nhắc đơn) dùng `isSignedInUser`.
 */
export const REAL_USER_WHERE: Prisma.UserWhereInput = {
  OR: [
    { phone: { not: null } },
    {
      AND: [
        { zaloId: { not: null } },
        { NOT: { zaloId: { startsWith: GUEST_ZALO_PREFIX } } },
        { NOT: { zaloId: { startsWith: EMAIL_ZALO_PREFIX } } },
      ],
    },
  ],
};

/** Bản SQL của REAL_USER_WHERE, bảng users phải có alias `u`. `left()` thay LIKE vì `_` là ký tự đại diện; hai tiền tố cùng dài 6 ký tự. */
export const REAL_USER_SQL = Prisma.sql`(u.phone IS NOT NULL OR (u."zaloId" IS NOT NULL AND left(u."zaloId", 6) NOT IN ('guest_', 'email_')))`;

export function isRealUser(u: { phone?: string | null; zaloId?: string | null } | null | undefined): boolean {
  if (!u) return false;
  if (u.phone) return true;
  return !!u.zaloId && !u.zaloId.startsWith(GUEST_ZALO_PREFIX) && !u.zaloId.startsWith(EMAIL_ZALO_PREFIX);
}

/**
 * Tài khoản đã đăng nhập (Zalo, email hay có SĐT), không phải phiên khách vãng lai `guest_`: luật trước PO A3. Cho các việc phục vụ đơn và
 * hỗ trợ, không phải quyền lợi khuyến mãi: chat CSKH, link chi tiết đơn trong tin, nhãn nguồn đơn ở admin, nhắc mua lại / đánh giá / giỏ bỏ dở,
 * trần ảnh chờ duyệt của Cộng đồng.
 */
export const SIGNED_IN_USER_WHERE: Prisma.UserWhereInput = {
  OR: [{ phone: { not: null } }, { AND: [{ zaloId: { not: null } }, { NOT: { zaloId: { startsWith: GUEST_ZALO_PREFIX } } }] }],
};

/** Bản SQL của SIGNED_IN_USER_WHERE, bảng users phải có alias `u`. */
export const SIGNED_IN_USER_SQL = Prisma.sql`(u.phone IS NOT NULL OR (u."zaloId" IS NOT NULL AND left(u."zaloId", 6) <> 'guest_'))`;

export function isSignedInUser(u: { phone?: string | null; zaloId?: string | null } | null | undefined): boolean {
  if (!u) return false;
  if (u.phone) return true;
  return !!u.zaloId && !u.zaloId.startsWith(GUEST_ZALO_PREFIX);
}

export const REAL_USER_REQUIRED_MSG =
  'Ưu đãi này chỉ dành cho tài khoản đã đăng nhập Zalo. Bạn đăng nhập bằng Zalo rồi thử lại nhé.';

/** Câu báo khi khách vãng lai làm việc có thưởng Điểm Xanh: điểm chỉ dành cho tài khoản đã đăng nhập Zalo. */
export const GUEST_POINTS_MSG = 'Đăng nhập Zalo để nhận Điểm Xanh';

/** Lý do không cộng Điểm Xanh cho `u`: 'GUEST' = chưa là user thật (xem REAL_USER_WHERE); undefined = được nhận. */
export function pointsBlockedFor(u: { phone?: string | null; zaloId?: string | null } | null | undefined): 'GUEST' | undefined {
  return isRealUser(u) ? undefined : 'GUEST';
}
