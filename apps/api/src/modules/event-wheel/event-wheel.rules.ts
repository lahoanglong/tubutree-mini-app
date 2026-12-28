import { createHmac } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { normalizeZaloPhone } from '../../common/phone';
import { isZaloAccountId } from '../../common/real-user';
import { parseTierRules, type TierRules } from './event-wheel-tiers';

export const EVENT_WHEEL_ENABLED_KEY = 'event_wheel.enabled';
/** Dòng vào vòng quay / Túi quà ở Tài khoản và màn Đặt hàng thành công. Tách khỏi cờ vòng quay: quà còn hạn vẫn cần lối vào khi vòng quay đã tắt. */
export const EVENT_WHEEL_ENTRY_KEY = 'event_wheel.entry_enabled';

export const LOGIN_BONUS = 'LOGIN_BONUS';
export const VIEW_PRODUCTS_3 = 'VIEW_PRODUCTS_3';
export const DAILY_CHECKIN = 'DAILY_CHECKIN';
export const REFER_FRIEND = 'REFER_FRIEND';
export const ORDER_199K = 'ORDER_199K';
/** Mã giảm trúng vòng quay dùng được trong số ngày này (hết hạn cuối ngày VN). Trang Hiệu quả khuyến mãi kéo kỳ đo theo đúng hạn này. */
export const VOUCHER_VALID_DAYS = 30;
/**
 * Mỗi bạn được mời có đơn đầu đem về thưởng Điểm Xanh đơn đầu (referral/first-order-reward, cờ growth.referral_viral_enabled) trong thời gian
 * sự kiện thì người mời được nhận lượt. Đếm theo dòng thưởng phía người mời nên kế thừa đủ luật chặn tự mời và trần tháng của thưởng đơn đầu;
 * REFER_FRIEND chỉ cần bạn đăng ký.
 */
export const FRIEND_FIRST_ORDER = 'FRIEND_FIRST_ORDER';
export const FOLLOW_PREFIX = 'FOLLOW_';

/** Sàn/mạng xã hội không có API kiểm tra follow: máy chủ chỉ đòi khách mở link trước, chờ đủ chừng này rồi mới cho nhận lượt. */
export const FOLLOW_MIN_WAIT_MS = 5_000;

export const THEME_KEYS = ['christmas', 'tet', 'tet-am', 'womens_day', 'custom'] as const;

export interface EventWheelConfig {
  color: string | null;
  rules: string[];
  milestones: number[];
  /** Trần tổng Điểm Xanh phát ra cho cả sự kiện (vòng quay và rương). null = chưa đặt: sự kiện không được bật. */
  pointsTotalCap: number | null;
  /** Trần Điểm Xanh một khách nhận được trong sự kiện. null = chưa đặt. */
  pointsPerUserCap: number | null;
  /** Suất từng giải và trần tổng Điểm Xanh mở dần theo giờ của cả sự kiện; phần chưa phát cộng dồn sang sau. */
  dailyPacing: boolean;
  /**
   * Chỉ tài khoản đăng nhập Zalo mới tham gia (chủ 20/12 13:55), có hay chưa có SĐT đều quay được (đăng nhập Zalo trên web không trả SĐT).
   * Áp cho quay, mở rương, nhiệm vụ, đố vui và trò chơi, để khách không gom lượt rồi mới bị từ chối lúc quay.
   */
  requireZalo: boolean;
  /** Ngưỡng hạng khách (Thân thiết) để bốc theo trọng số từng hạng. */
  tiers: TierRules;
}

export const BUDGET_REQUIRED =
  'Chưa đặt trần Điểm Xanh. Điền "Trần tổng Điểm Xanh của sự kiện" và "Trần Điểm Xanh mỗi khách" rồi lưu, sau đó mới bật.';

export const POINTS_CAP_MAX = 1_000_000_000;

function capOf(v: unknown): number | null {
  return Number.isInteger(v) && (v as number) > 0 && (v as number) <= POINTS_CAP_MAX ? (v as number) : null;
}

/** Cả hai trần phải có thì sự kiện mới được bật và mới quay được. */
export function hasPointsBudget(cfg: EventWheelConfig): boolean {
  return cfg.pointsTotalCap !== null && cfg.pointsPerUserCap !== null;
}

export function parseEventConfig(raw: unknown): EventWheelConfig {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const milestones = Array.isArray(o.milestones)
    ? [
        ...new Set(
          o.milestones.filter(
            (n): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) <= 1000,
          ),
        ),
      ].sort((a, b) => a - b)
    : [3, 5];
  return {
    color: typeof o.color === 'string' && isReadableOnWhiteText(o.color) ? o.color : null,
    rules: Array.isArray(o.rules)
      ? o.rules.filter((r): r is string => typeof r === 'string' && r.trim() !== '')
      : [],
    milestones,
    pointsTotalCap: capOf(o.pointsTotalCap),
    pointsPerUserCap: capOf(o.pointsPerUserCap),
    dailyPacing: o.dailyPacing === true,
    requireZalo: o.requireZalo === true,
    tiers: parseTierRules(o.tiers),
  };
}

export const NEED_ZALO_MESSAGE = 'Bạn đăng nhập bằng Zalo để quay nhé.';

/** Một luật và một lỗi cho module vòng quay lẫn module nhiệm vụ. Máy khách nhận ra lỗi bằng `code` để vẽ nút nối Zalo. */
export function assertZaloAccount(requireZalo: boolean, zaloId: string | null): void {
  if (!requireZalo || isZaloAccountId(zaloId)) return;
  throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'NEED_ZALO', message: NEED_ZALO_MESSAGE });
}

/** Nền hero luôn đi với chữ trắng: chỉ nhận màu đạt tương phản WCAG AA 4,5:1 với #ffffff. */
export function isReadableOnWhiteText(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1]!, 16);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return 1.05 / (l + 0.05) >= 4.5;
}

export function phoneHashOf(phone: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`event-wheel:${normalizeZaloPhone(phone) ?? phone}`)
    .digest('hex');
}

/** Băm mã Zalo của khách, cùng khoá với phoneHashOf: xoá tài khoản rồi đăng nhập lại cùng Zalo vẫn ra cùng giá trị. */
export function zaloHashOf(zaloId: string, secret: string): string {
  return createHmac('sha256', secret).update(`event-wheel:zalo:${zaloId}`).digest('hex');
}

export function isFollowCode(code: string): boolean {
  return code.startsWith(FOLLOW_PREFIX);
}

/**
 * Vòng chỉ còn "Thêm 1 lượt" và "Chúc may mắn": không còn gì để trúng, coi như hết quà (báo hết, giữ lượt) thay vì quay mãi miễn phí hay
 * trừ lượt chắc chắn trượt. Mảng rỗng không tính ở đây.
 */
export function nothingToWin(pool: readonly { type: string }[]): boolean {
  return pool.length > 0 && pool.every((p) => p.type === 'EXTRA_SPIN' || p.type === 'NONE');
}

/** `random` trả [0, 1). Giải có trọng số <= 0 không bao giờ trúng. */
export function pickWeighted<T extends { weight: number }>(
  pool: readonly T[],
  random: () => number,
): T | null {
  const usable = pool.filter((p) => p.weight > 0);
  const total = usable.reduce((s, p) => s + p.weight, 0);
  if (total <= 0) return null;
  let r = random() * total;
  for (const p of usable) {
    r -= p.weight;
    if (r < 0) return p;
  }
  return usable[usable.length - 1]!;
}

export interface MissionSeed {
  code: string;
  title: string;
  url: string | null;
  targetCount: number;
  ticketsReward: number;
  maxCompletions: number;
  sortOrder: number;
}

const follow = (code: string, sortOrder: number, title: string, url: string): MissionSeed => ({
  code: FOLLOW_PREFIX + code,
  title,
  url,
  targetCount: 1,
  ticketsReward: 1,
  maxCompletions: 1,
  sortOrder,
});

/** Bộ nhiệm vụ mặc định của một mùa mới (chủ chốt 16/12): Shopee, TikTok, Facebook/Zalo/YouTube, kênh còn lại, rồi việc trong app. */
export const DEFAULT_MISSIONS: readonly MissionSeed[] = [
  {
    code: LOGIN_BONUS,
    title: 'Lượt quay chào mừng',
    url: null,
    targetCount: 1,
    ticketsReward: 3,
    maxCompletions: 1,
    sortOrder: 0,
  },
  follow('SHOPEE_TUBUTREE', 10, 'Follow Shopee Tubu Tree', 'https://s.shopee.vn/5pzakfZnXC'),
  follow(
    'SHOPEE_FUWA3E_TQ',
    20,
    'Follow Shopee Fuwa3e Official (Toàn Quốc)',
    'https://s.shopee.vn/AKS0423NoB',
  ),
  follow(
    'SHOPEE_FUWA3E_HCM',
    30,
    'Follow Shopee Fuwa3e Store (HCM)',
    'https://shopee.vn/fuwa3e_store',
  ),
  follow('SHOPEE_PINEBOO', 40, 'Follow Shopee Pineboo', 'https://shopee.vn/pineboo'),
  follow(
    'SHOPEE_SOKFARM',
    50,
    'Follow Shopee Sokfarm Mật Hoa Dừa',
    'https://shopee.vn/sokfarm_mathoadua',
  ),
  follow('TIKTOK_TUBUTREE', 60, 'Follow TikTok Tubu Tree', 'https://www.tiktok.com/@tubutree.com'),
  follow('TIKTOK_FUWA3E', 70, 'Follow TikTok Fuwa3e', 'https://www.tiktok.com/@fuwa3e.com'),
  follow(
    'FACEBOOK_TUBUTREE',
    80,
    'Follow Fanpage Facebook Tubu Tree',
    'https://www.facebook.com/tubutree',
  ),
  follow('ZALO_TUBUTREE', 90, 'Quan tâm Zalo Tubu Tree', 'https://zalo.me/v/@tubutree'),
  follow('ZALO_FUWA3E', 100, 'Quan tâm Zalo OA Fuwa3e Official', 'https://zalo.me/fuwa3e_official'),
  follow(
    'YOUTUBE_TUBUTREE',
    110,
    'Subscribe YouTube Tubu Tree',
    'https://www.youtube.com/@tubu_tree',
  ),
  follow('LAZADA_TUBUTREE', 120, 'Follow Lazada Tubu Tree', 'https://www.lazada.vn/shop/tubu-tree'),
  follow('LAZADA_FUWA3E', 130, 'Follow Lazada Fuwa3e Vietnam', 'https://s.lazada.vn/s.WHi7I'),
  follow(
    'INSTAGRAM_TUBUTREE',
    140,
    'Follow Instagram Tubu Tree',
    'https://www.instagram.com/tubutree',
  ),
  follow('X_TUBUTREE', 150, 'Follow X (Twitter) Tubu Tree', 'https://x.com/tubu_tree'),
  {
    code: VIEW_PRODUCTS_3,
    title: 'Xem 3 sản phẩm hoặc đọc 1 bài Cẩm nang',
    url: null,
    targetCount: 3,
    ticketsReward: 1,
    maxCompletions: 1,
    sortOrder: 160,
  },
  {
    code: DAILY_CHECKIN,
    title: 'Điểm danh mỗi ngày',
    url: null,
    targetCount: 1,
    ticketsReward: 1,
    maxCompletions: 60,
    sortOrder: 170,
  },
  {
    code: REFER_FRIEND,
    title: 'Mời bạn bè vào Tubu Tree',
    url: null,
    targetCount: 1,
    ticketsReward: 2,
    maxCompletions: 3,
    sortOrder: 180,
  },
  {
    code: ORDER_199K,
    title: 'Đặt đơn từ {nguong}',
    url: null,
    targetCount: 1,
    ticketsReward: 2,
    maxCompletions: 1,
    sortOrder: 190,
  },
];
