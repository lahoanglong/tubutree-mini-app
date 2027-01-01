/**
 * Khoá cấu hình của vòng giới thiệu (thưởng đơn đầu, thẻ thành tích). File không import gì để admin-config-rules, cấu hình công khai và
 * luồng thưởng dùng chung mà không kéo theo service nào (vòng import làm Nest không dựng được module).
 */
export const REFERRAL_VIRAL_ENABLED_KEY = 'growth.referral_viral_enabled';
export const REFERRAL_FIRST_ORDER_POINTS_KEY = 'growth.referral_first_order_points';
export const REFERRAL_FIRST_ORDER_MIN_KEY = 'growth.referral_first_order_min';
export const REFERRAL_MONTHLY_CAP_KEY = 'growth.referral_monthly_cap';
/** Khách đặt hàng không đăng nhập được mời bạn; cần REFERRAL_VIRAL_ENABLED_KEY bật. Luật ở guest-invite.ts. */
export const GUEST_INVITE_ENABLED_KEY = 'referral.guest_invite_enabled';
/**
 * Số lượt quay tặng cho MỖI bên cùng lúc thưởng đơn đầu (game_profiles.bonusSpins). Mặc định 0 = tắt: một lượt đáng `game.spin_buy_cost_points`
 * Điểm (gấp nhiều lần 100 điểm thưởng), không thu khi trả đơn, nên PO phải tự đặt số ở trang Tăng trưởng.
 */
export const REFERRAL_SPINS_KEY = 'growth.referral_spins';
/**
 * Mã voucher (mã CLAIM do admin tạo) bỏ thêm vào ví của CẢ HAI bên cùng lúc thưởng đơn đầu: voucher trong ví là thứ làm "Giá sau voucher" hiện cho
 * khách đã đăng nhập (giá thành viên); khách chưa đăng nhập không có ví nên không thấy giảm giá. Rỗng/thiếu = tắt, không đổi hành vi cũ.
 */
export const REFERRAL_VOUCHER_CODE_KEY = 'growth.referral_voucher_code';
/** Cùng khuôn mã của `brands.follow_voucher_codes` (admin-config-rules). */
export const REFERRAL_VOUCHER_CODE_RE = /^[A-Za-z0-9_-]{3,40}$/;

export const REFERRAL_FIRST_ORDER_POINTS_DEFAULT = 100;
export const REFERRAL_FIRST_ORDER_MIN_DEFAULT = 199_000;
export const REFERRAL_MONTHLY_CAP_DEFAULT = 10;
/** Biên admin được lưu (admin-config-rules) và biên đọc ở đây: một nguồn. */
export const REFERRAL_FIRST_ORDER_POINTS_MAX = 10_000;
export const REFERRAL_FIRST_ORDER_MIN_MAX = 100_000_000;
export const REFERRAL_MONTHLY_CAP_MAX = 1_000;
export const REFERRAL_SPINS_DEFAULT = 0;
export const REFERRAL_SPINS_MAX = 10;

export interface ConfigReader {
  get<T>(key: string, fallback?: T): Promise<T>;
}

export interface ViralRules {
  enabled: boolean;
  points: number;
  minOrder: number;
  monthlyCap: number;
  /** Lượt quay tặng mỗi bên. */
  spins: number;
  /** Mã voucher chuẩn hoá (chữ hoa) hoặc null khi tắt/hỏng. */
  voucherCode: string | null;
}

const intOr = (v: unknown, fallback: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback;

/** Số lượt quay tặng mỗi bên từ giá trị cấu hình thô; hỏng hoặc thiếu thì 0 (cùng biên với admin-config-rules). */
export const referralSpinsOf = (v: unknown): number => intOr(v, REFERRAL_SPINS_DEFAULT, 0, REFERRAL_SPINS_MAX);

/** Đọc cờ và số. Chỉ boolean true thật mới bật; số hỏng rơi về mặc định (cùng biên với admin-config-rules). */
export async function readViralRules(config: ConfigReader): Promise<ViralRules> {
  const [enabled, points, minOrder, cap, voucher, spins] = await Promise.all([
    config.get<unknown>(REFERRAL_VIRAL_ENABLED_KEY, false),
    config.get<unknown>(REFERRAL_FIRST_ORDER_POINTS_KEY, REFERRAL_FIRST_ORDER_POINTS_DEFAULT),
    config.get<unknown>(REFERRAL_FIRST_ORDER_MIN_KEY, REFERRAL_FIRST_ORDER_MIN_DEFAULT),
    config.get<unknown>(REFERRAL_MONTHLY_CAP_KEY, REFERRAL_MONTHLY_CAP_DEFAULT),
    config.get<unknown>(REFERRAL_VOUCHER_CODE_KEY, ''),
    config.get<unknown>(REFERRAL_SPINS_KEY, REFERRAL_SPINS_DEFAULT),
  ]);
  return {
    enabled: enabled === true,
    points: intOr(points, REFERRAL_FIRST_ORDER_POINTS_DEFAULT, 0, REFERRAL_FIRST_ORDER_POINTS_MAX),
    minOrder: intOr(minOrder, REFERRAL_FIRST_ORDER_MIN_DEFAULT, 0, REFERRAL_FIRST_ORDER_MIN_MAX),
    monthlyCap: intOr(cap, REFERRAL_MONTHLY_CAP_DEFAULT, 0, REFERRAL_MONTHLY_CAP_MAX),
    spins: referralSpinsOf(spins),
    voucherCode: typeof voucher === 'string' && REFERRAL_VOUCHER_CODE_RE.test(voucher.trim()) ? voucher.trim().toUpperCase() : null,
  };
}

