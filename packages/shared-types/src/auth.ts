import type { UserRole } from './enums';

/** Payload nhúng trong JWT access token. */
export interface JwtPayload {
  sub: string; // userId
  role: UserRole;
  zaloId?: string;
  affiliateEnabled?: boolean;
  dealerEnabled?: boolean;
  /** Nhóm việc của STAFF (CSKH, KHO) — JwtStrategy đọc từ DB mỗi request, không ký vào token. */
  staffPermissions?: string[];
}

/** Hồ sơ user trả về client sau khi đăng nhập. */
export interface AuthUser {
  id: string;
  zaloId?: string | null;
  phone?: string | null;
  /**
   * `phone` đã xác minh qua Zalo (`phoneVerifiedAt`); false = SĐT liên hệ khách tự gõ trên Web. GET /me luôn gửi (W45); đăng nhập/refresh
   * chưa gửi nên client coi vắng là chưa biết.
   */
  phoneVerified?: boolean;
  email?: string | null;
  fullName?: string | null;
  avatarUrl?: string | null;
  role: UserRole;
  /** Đang được cấp quyền đặt thử lúc tạm ngưng đặt hàng; vắng = không. */
  canTestOrder?: boolean;
  tierId?: string | null;
  referralCode: string;
  /** Điểm Xanh lô thường (có hạn, trần % khi dùng). Tổng khách thấy = pointsBalance + pointsConvertedBalance. */
  pointsBalance: number;
  /** Điểm Xanh lô quy đổi từ xu cũ: không hết hạn, dùng ở thanh toán tới 100% giá trị hàng, không rút ra tiền. */
  pointsConvertedBalance: number;
  /** Điểm Xanh tích từ đơn sàn (W42): có hạn, chỉ dùng để giảm giá khi mua hàng. Optional: API cũ chưa trả (coi như 0). */
  pointsMarketplaceBalance?: number;
  walletBalance: number;
}

/** Thân GET /api/auth/me: hồ sơ + cờ chủ nhãn (đăng nhập/refresh không trả cờ này). */
export interface AuthMeResponse extends AuthUser {
  /** true khi user là chủ ít nhất một nhãn: client biết có nên gọi /brand/owner/me, khỏi chịu 404 của người không phải chủ. */
  ownsBrand: boolean;
  /** true khi user là nhân viên đang hoạt động của một điểm nhận đang hoạt động; tùy chọn để bản cũ vẫn type-check, API luôn gửi. */
  hasDeskPoint?: boolean;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface LoginResponse extends AuthTokens {
  user: AuthUser;
}

/** Body cho POST /api/auth/zalo-mini-app */
export interface ZaloMiniAppLoginDto {
  code: string;
  accessToken: string;
}

export interface RefreshTokenDto {
  refreshToken: string;
}
