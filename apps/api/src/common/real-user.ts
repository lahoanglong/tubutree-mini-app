import { Prisma } from '@prisma/client';

/** zaloId của phiên khách vãng lai theo deviceId (`guest_<deviceId>`, cả dòng đã gộp `guest_..._merged_...`). */
const GUEST_ZALO_PREFIX = 'guest_';
/** zaloId của tài khoản đăng nhập web bằng email (`email_<băm hộp thư>`, EMAIL_LOGIN_ZALO_PREFIX ở auth/web-login/email-otp.rules.ts). */
export const EMAIL_ZALO_PREFIX = 'email_';

/** zaloId là id Zalo thật (đăng nhập Zalo), không phải id tự đặt của khách vãng lai hay tài khoản Email. Id `guest_<deviceId>` cũ là bí mật đăng nhập: đừng gửi ra ngoài. */
export function isZaloAccountId(zaloId: string | null | undefined): zaloId is string {
  return !!zaloId && !zaloId.startsWith(GUEST_ZALO_PREFIX) && !zaloId.startsWith(EMAIL_ZALO_PREFIX);
}

/**
 * Tài khoản chỉ có OTP SĐT: có SĐT, không zaloId (không Zalo, không email, không khách). Đăng nhập duy nhất của nó là OTP SIM nên chưa được làm CTV,
 * đại lý hay nhân viên: SIM tái cấp sẽ chiếm tiền/quyền, và đổi vai trò xong thì OTP từ chối đăng nhập (khoá chính chủ). Chờ có đường liên kết Zalo.
 */
export const OTP_ONLY_ROLE_MESSAGE =
  'Tài khoản này chỉ đăng nhập bằng mã SMS nên chưa thể làm CTV, đại lý hay nhân viên. Cần liên kết Zalo trước; hiện chưa có cách tự liên kết nên tính năng này chưa mở cho tài khoản này.';
export function isOtpOnlyAccount(u: { zaloId?: string | null; phone?: string | null } | null | undefined): boolean {
  return !!u && u.zaloId === null && !!u.phone;
}

/**
 * "User thật" (Q-05, siết theo PO A3 và W71 30/11): zaloId của Zalo thật, hoặc có SĐT. Hai loại zaloId không phải Zalo:
 * - `guest_<deviceId>`: tạo vô hạn chỉ bằng deviceId mới. Có SĐT (từ phoneToken Zalo) thì là user thật.
 * - `email_<băm>`: tài khoản web đăng nhập bằng email. Chỉ là user thật khi SĐT ĐÃ XÁC MINH (`phoneVerifiedAt` khác null). SĐT liên hệ
 *   tự gõ (UsersService.setContactPhone, không OTP, giữ `phoneVerifiedAt = null`) không tính: ai cũng gõ được số bất kỳ để mở lại quyền lợi.
 * Không phải user thật thì không nhận hay được đếm vào quyền lợi khuyến mãi (voucher chào mừng, mã công khai, freeship đơn đầu, mua chung,
 * nhiệm vụ mời bạn, Điểm Xanh từ điểm danh, game, nhiệm vụ và chặng mùa); vẫn mua hàng và tích điểm đơn như thường.
 * Việc chỉ cần biết "đã đăng nhập, không phải phiên vãng lai" (chat CSKH, link đơn, nhắc đơn) dùng `isSignedInUser`.
 */
export const REAL_USER_WHERE: Prisma.UserWhereInput = {
  OR: [
    // `zaloId: null` viết rõ: NOT (zaloId LIKE ...) trên zaloId NULL ra NULL và làm rơi dòng có SĐT mà không có zaloId.
    {
      AND: [
        { phone: { not: null } },
        { OR: [{ zaloId: null }, { NOT: { zaloId: { startsWith: EMAIL_ZALO_PREFIX } } }, { phoneVerifiedAt: { not: null } }] },
      ],
    },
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
export const REAL_USER_SQL = Prisma.sql`((u.phone IS NOT NULL AND (u."zaloId" IS NULL OR left(u."zaloId", 6) <> 'email_' OR u."phoneVerifiedAt" IS NOT NULL)) OR (u."zaloId" IS NOT NULL AND left(u."zaloId", 6) NOT IN ('guest_', 'email_')))`;

/**
 * Dữ kiện để xét user thật. `phoneVerifiedAt` là khoá BẮT BUỘC (được phép null/undefined) để mọi chỗ gọi phải select cột này: thiếu thì
 * tài khoản Email đã xác minh SĐT bị coi nhầm là chưa xác minh.
 */
export type RealUserFacts = { phone?: string | null; zaloId?: string | null; phoneVerifiedAt: Date | string | null | undefined };

export function isRealUser(u: RealUserFacts | null | undefined): boolean {
  if (!u) return false;
  if (u.zaloId?.startsWith(EMAIL_ZALO_PREFIX)) return !!u.phone && u.phoneVerifiedAt != null;
  if (u.phone) return true;
  return !!u.zaloId && !u.zaloId.startsWith(GUEST_ZALO_PREFIX);
}

/**
 * Tài khoản đã đăng nhập (Zalo, email hay có SĐT), không phải phiên khách vãng lai `guest_`: luật trước PO A3. Cho các việc phục vụ đơn và
 * hỗ trợ, không phải quyền lợi khuyến mãi: chat CSKH, link chi tiết đơn trong tin, nhãn nguồn đơn ở admin, nhắc mua lại / đánh giá / giỏ bỏ dở,
 * trần ảnh chờ duyệt của Cộng đồng.
 */
export const SIGNED_IN_USER_WHERE: Prisma.UserWhereInput = {
  OR: [{ phone: { not: null } }, { AND: [{ zaloId: { not: null } }, { NOT: { zaloId: { startsWith: GUEST_ZALO_PREFIX } } }] }],
};

/**
 * Tài khoản còn dùng được: chưa bị admin khoá và chưa gộp vào tài khoản khác (tổng chi và quyền lợi nay nằm ở tài khoản đích). Voucher tự động theo
 * ngày/mốc chi tiêu ghép với REAL_USER_SQL; bảng users phải có alias `u`.
 */
export const ACTIVE_ACCOUNT_SQL = Prisma.sql`(u."isBlocked" = false AND u."mergedIntoId" IS NULL)`;

/** Bản SQL của SIGNED_IN_USER_WHERE, bảng users phải có alias `u`. */
export const SIGNED_IN_USER_SQL = Prisma.sql`(u.phone IS NOT NULL OR (u."zaloId" IS NOT NULL AND left(u."zaloId", 6) <> 'guest_'))`;

/**
 * Tài khoản đăng nhập thật VÀ chưa bị khoá: dùng cho nơi GỬI tin/nhắc cho khách (cron nhắc, mời đánh giá, remarketing). Admin khoá tài khoản chỉ đặt
 * `isBlocked` (xoá tài khoản ẩn danh cũng chỉ đặt cờ này), nên SIGNED_IN_USER_* một mình vẫn cho qua người đã bị khoá. Không đổi SIGNED_IN_USER_*:
 * `community-feed.service` dùng `NOT SIGNED_IN_USER_SQL` để nhận ra khách vãng lai, người bị khoá không phải khách vãng lai.
 */
export const SIGNED_IN_ACTIVE_USER_SQL = Prisma.sql`(${SIGNED_IN_USER_SQL} AND u."isBlocked" = false)`;
export const SIGNED_IN_ACTIVE_USER_WHERE: Prisma.UserWhereInput = { AND: [SIGNED_IN_USER_WHERE, { isBlocked: false }] };

export function isSignedInUser(u: { phone?: string | null; zaloId?: string | null } | null | undefined): boolean {
  if (!u) return false;
  if (u.phone) return true;
  return !!u.zaloId && !u.zaloId.startsWith(GUEST_ZALO_PREFIX);
}

export const REAL_USER_REQUIRED_MSG =
  'Ưu đãi này chỉ dành cho tài khoản đã đăng nhập Zalo. Bạn đăng nhập bằng Zalo rồi thử lại nhé.';

/** Câu báo khi khách vãng lai làm việc có thưởng Điểm Xanh: điểm chỉ dành cho tài khoản đã đăng nhập Zalo. */
export const GUEST_POINTS_MSG = 'Đăng nhập Zalo để nhận Điểm Xanh';

/** Tài khoản web đăng nhập bằng email: thứ còn thiếu là SĐT đã xác minh, không phải đăng nhập Zalo. */
export const VERIFY_PHONE_MSG = 'Ưu đãi này cần tài khoản đã xác minh số điện thoại. Bạn nhắn Tubu Tree để được hỗ trợ nhé.';
const isEmailAccount = (u: { zaloId?: string | null } | null | undefined): boolean => !!u?.zaloId && u.zaloId.startsWith(EMAIL_ZALO_PREFIX);

/** Câu báo theo loại tài khoản: email thì bảo xác minh SĐT, còn lại giữ câu đăng nhập Zalo. */
export const realUserRequiredMsgFor = (u: { zaloId?: string | null } | null | undefined): string => (isEmailAccount(u) ? VERIFY_PHONE_MSG : REAL_USER_REQUIRED_MSG);
export const guestPointsMsgFor = (u: { zaloId?: string | null } | null | undefined): string => (isEmailAccount(u) ? VERIFY_PHONE_MSG : GUEST_POINTS_MSG);

/** Lý do không cộng Điểm Xanh cho `u`: 'GUEST' = chưa là user thật (xem REAL_USER_WHERE); undefined = được nhận. */
export function pointsBlockedFor(u: RealUserFacts | null | undefined): 'GUEST' | undefined {
  return isRealUser(u) ? undefined : 'GUEST';
}
