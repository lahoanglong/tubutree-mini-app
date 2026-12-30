import { createHmac } from 'node:crypto';
import { phoneHmacSecret } from '../../common/crypto/phone-hmac';
import { toLocalPhone } from '../../common/phone';

/**
 * Chống một người dùng mã "mỗi khách N lần" bằng nhiều tài khoản (tubu-w125). Giới hạn của mã đếm theo `userId`, mà người dùng lạ có thể mở tài khoản mới
 * (Zalo khác, Email khác) và giao về CÙNG số điện thoại hoặc CÙNG địa chỉ. Hai dấu nhận ra "cùng một người/hộ": SĐT nhận hàng (9 số cuối, nên 0912… và +84912…
 * là một) và địa chỉ giao (số nhà + phường + quận + tỉnh, đã gấp dấu). Không dùng thiết bị hay IP: IP di động/Wi-Fi dùng chung (chặn nhầm), thiết bị chỉ có ở tài khoản vãng lai.
 *
 * Chỉ ra KẾT LUẬN "trùng", không lưu số điện thoại hay địa chỉ thô: dấu so sánh sống trong bộ nhớ, dấu ghi vào sự kiện báo cáo là HMAC có khoá.
 */
export const COUPON_ABUSE_MODES = ['off', 'report', 'block'] as const;
export type CouponAbuseMode = (typeof COUPON_ABUSE_MODES)[number];
export const COUPON_ABUSE_MODE_KEY = 'coupon.abuse_guard_mode';
/** Mặc định: chỉ ghi nhận và báo admin, không chặn (chặn nhầm người nhà là mất đơn thật). */
export const COUPON_ABUSE_DEFAULT_MODE: CouponAbuseMode = 'report';

/** Số mã đã dùng tối đa đọc để so (mã dùng chung hàng chục nghìn lượt thì chỉ xét phần gần nhất; mã khuyến mãi mùa vụ thường vài trăm lượt). */
export const COUPON_ABUSE_SCAN_LIMIT = 3000;
/** Tối đa tài khoản khác được ghi vào một sự kiện báo cáo. */
export const COUPON_ABUSE_PRIOR_USERS_IN_EVENT = 5;

export const COUPON_PER_PERSON_CODE = 'COUPON_PER_PERSON';
export const COUPON_PER_PERSON_MESSAGE =
  'Mã này mỗi khách dùng một lần. Số điện thoại hoặc địa chỉ giao hàng này đã dùng mã ở một tài khoản khác. Bạn bỏ mã để đặt đơn; nếu là người cùng nhà, nhắn Tubu Tree để được hỗ trợ nhé.';

export function isCouponAbuseMode(v: unknown): v is CouponAbuseMode {
  return typeof v === 'string' && (COUPON_ABUSE_MODES as readonly string[]).includes(v);
}

/** Đọc chế độ từ cấu hình: giá trị lạ về mặc định (không bao giờ tự bật chặn vì cấu hình hỏng). */
export const couponAbuseModeOf = (raw: unknown): CouponAbuseMode => (isCouponAbuseMode(raw) ? raw : COUPON_ABUSE_DEFAULT_MODE);

/** 9 số cuối của số điện thoại Việt Nam (bỏ 0 đầu hay 84): so được mọi dạng gõ. Dưới 9 số: null. */
export function phoneTail(raw: string | null | undefined): string | null {
  const local = raw ? toLocalPhone(raw) : null;
  if (!local) return null;
  const digits = local.replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : null;
}

const fold = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');

export interface AddressLike {
  street?: unknown;
  ward?: unknown;
  district?: unknown;
  province?: unknown;
}

/**
 * Dấu địa chỉ: số nhà/đường + phường + quận + tỉnh gộp và gấp dấu. Thiếu số nhà (dưới 4 ký tự có nghĩa) hoặc thiếu tỉnh thì null: "Hà Nội" trơn không đủ để kết luận
 * hai người ở cùng nhà.
 */
export function addressKey(a: AddressLike | null | undefined): string | null {
  if (!a) return null;
  const str = (v: unknown) => (typeof v === 'string' ? fold(v) : '');
  const street = str(a.street);
  const province = str(a.province);
  if (street.length < 4 || province.length < 2) return null;
  return `${street}|${str(a.ward)}|${str(a.district)}|${province}`;
}

/** Dấu địa chỉ theo MÃ tỉnh mới: tên tỉnh cũ khác nhau nhưng cùng mã vẫn là một nơi. Mã hệ cũ ("79", "00") không dùng. */
function addressCodeKey(a: Record<string, unknown>): string | null {
  const code = typeof a.provinceCode === 'string' ? a.provinceCode.trim() : '';
  return /^84_VN\d+$/.test(code) ? addressKey({ ...a, province: code }) : null;
}

export interface PersonMarks {
  phone: string | null;
  address: string | null;
  addressByCode?: string | null;
}

export const marksOf = (shippingAddress: unknown): PersonMarks => {
  const a = shippingAddress && typeof shippingAddress === 'object' ? (shippingAddress as Record<string, unknown>) : {};
  return { phone: phoneTail(typeof a.phone === 'string' ? a.phone : null), address: addressKey(a as AddressLike), addressByCode: addressCodeKey(a) };
};

export interface PriorRedemption {
  userId: string;
  marks: PersonMarks;
}

export type MatchedOn = 'phone' | 'address' | 'both';

export interface AbuseMatch {
  matchedOn: MatchedOn;
  /** Tài khoản KHÁC đã dùng mã với cùng dấu, mỗi tài khoản một lần, thứ tự đầu vào. */
  otherUsers: string[];
}

/**
 * So người đặt với các lượt dùng mã của TÀI KHOẢN KHÁC. Trùng khi cùng SĐT hoặc cùng địa chỉ. Mã `perUserLimit` N: chỉ tính là lạm dụng khi số LƯỢT dùng của tài khoản khác
 * trùng dấu đạt N (mã một lần: một lượt là đủ; mã 2 lần: tài khoản khác đã dùng 2 lượt thì lượt của người này là lượt thứ 3 của cùng một người); `perUserLimit` ≤ 0 (không giới hạn) thì không có gì để lạm dụng.
 */
export function matchPriorRedemptions(current: { userId: string; marks: PersonMarks }, priors: readonly PriorRedemption[], perUserLimit: number): AbuseMatch | null {
  if (!(perUserLimit > 0)) return null;
  if (!current.marks.phone && !current.marks.address) return null;
  const byPhone = new Set<string>();
  const byAddress = new Set<string>();
  let uses = 0;
  for (const p of priors) {
    if (p.userId === current.userId) continue;
    const phoneHit = !!current.marks.phone && p.marks.phone === current.marks.phone;
    const addressHit =
      (!!current.marks.address && p.marks.address === current.marks.address) ||
      (!!current.marks.addressByCode && p.marks.addressByCode === current.marks.addressByCode);
    if (phoneHit) byPhone.add(p.userId);
    if (addressHit) byAddress.add(p.userId);
    if (phoneHit || addressHit) uses += 1;
  }
  const users = [...new Set([...byPhone, ...byAddress])];
  if (uses < perUserLimit) return null;
  return { matchedOn: byPhone.size > 0 && byAddress.size > 0 ? 'both' : byPhone.size > 0 ? 'phone' : 'address', otherUsers: users };
}

/** Dấu ghi vào sự kiện báo cáo: HMAC có khoá (không lộ số điện thoại/địa chỉ, không vét cạn ngược được). Cắt 16 ký tự hex. */
export function markDigest(kind: 'phone' | 'address', value: string | null, secret: string = phoneHmacSecret()): string | null {
  if (!value) return null;
  return createHmac('sha256', secret).update(`coupon-abuse|${kind}|${value}`).digest('hex').slice(0, 16);
}

/** Luật ghi của khoá cấu hình (SystemConfigService.JSON_RULES): chỉ ba chế độ, để admin không lưu chuỗi mà máy chủ sẽ lặng lẽ đổi về mặc định. */
export const COUPON_ABUSE_RULES: Record<string, (value: unknown) => string | null> = {
  [COUPON_ABUSE_MODE_KEY]: (v) => (isCouponAbuseMode(v) ? null : 'phải là "off", "report" hoặc "block"'),
};
