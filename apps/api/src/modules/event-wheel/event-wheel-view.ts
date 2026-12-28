import { formatVndText } from '../../common/format-vnd';
import { formatVnDate } from '../../common/vn-time';
// Chữ, màu và hình múi của trang quay quà dựng ở máy chủ: web và Mini App đọc chung một nguồn, và gói Mini App (có trần dung lượng) không phải chở phần này.
import type { SeasonalPrizeType } from '@prisma/client';
import { isBuyerOnlyCode } from './event-wheel-buyer';
import {
  DAILY_CHECKIN,
  FRIEND_FIRST_ORDER,
  ORDER_199K,
  REFER_FRIEND,
  VIEW_PRODUCTS_3,
  VOUCHER_VALID_DAYS,
  isFollowCode,
} from './event-wheel.rules';

/** Mọi màu đi với chữ trắng đạt tương phản từ 4,5:1 (spec kiểm). */
export const WHEEL_THEMES: Record<string, readonly [string, string, string]> = {
  christmas: ['#8c1c13', '#1f4d35', '#7a5608'],
  tet: ['#9b1c1c', '#7a5608', '#7c2d12'],
  'tet-am': ['#9b1c1c', '#7a5608', '#7c2d12'],
  womens_day: ['#9d174d', '#be185d', '#7a5608'],
  custom: ['#1b4b31', '#245e3e', '#7a5608'],
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Các múi của vòng quay trong viewBox -100..100, múi 0 bắt đầu ở 12 giờ và đi theo chiều kim đồng hồ. */
export function wheelSlices(n: number): { d: string; angle: number }[] {
  const step = 360 / Math.max(1, n);
  const pt = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return `${r2(Math.cos(rad) * 98)} ${r2(Math.sin(rad) * 98)}`;
  };
  return Array.from({ length: n }, (_, i) => ({
    d:
      n === 1
        ? 'M0 -98A98 98 0 1 1 0 98A98 98 0 1 1 0 -98Z'
        : `M0 0L${pt(i * step)}A98 98 0 ${step > 180 ? 1 : 0} 1 ${pt((i + 1) * step)}Z`,
    angle: (i + 0.5) * step,
  }));
}

/** Tên giải rút gọn cho vừa múi quay; chỉ để vẽ, tên lưu vẫn theo trần của DTO. */
export function wheelLabel(full: string): string {
  return full.length > 15 ? `${full.slice(0, 14)}…` : full;
}

interface MissionFacts {
  /** Việc mỗi ngày đã làm xong phần hôm nay (giờ Việt Nam), dù chưa đủ `max`. */
  doneToday?: boolean;
  code: string;
  title: string;
  url: string | null;
  reward: number;
  done: number;
  max: number;
  progress: number;
  target: number;
  claimable: boolean;
  waitMs: number | null;
}

type MissionTarget = 'products' | 'checkin' | 'invite';
type MissionButton =
  | { kind: 'done' | 'claim' | 'open'; label: string }
  | { kind: 'go'; label: string; to: MissionTarget };

const GO: Record<string, { label: string; to: MissionTarget }> = {
  [VIEW_PRODUCTS_3]: { label: 'Xem sản phẩm', to: 'products' },
  [DAILY_CHECKIN]: { label: 'Điểm danh', to: 'checkin' },
  [REFER_FRIEND]: { label: 'Mời bạn', to: 'invite' },
  [FRIEND_FIRST_ORDER]: { label: 'Mời bạn', to: 'invite' },
  [ORDER_199K]: { label: 'Mua sắm', to: 'products' },
};

/** Mỗi nhiệm vụ đúng một nút. Nhiệm vụ kênh đã mở trả nút nhận; app tự hiện đếm ngược khi `waitMs` chưa hết. */
export function missionButton(m: MissionFacts): MissionButton {
  if (m.done >= m.max) return { kind: 'done', label: 'Đã nhận' };
  const claim = { kind: 'claim' as const, label: `Nhận +${m.reward} lượt` };
  // Google cấm đổi quà lấy đánh giá: lượt tính cho việc mở trang, nút không nhắc đánh giá.
  if (isFollowCode(m.code))
    return m.waitMs === null ? { kind: 'open', label: isBuyerOnlyCode(m.code) ? 'Ghé xem' : 'Mở & Follow' } : claim;
  if (m.claimable) return claim;
  if (m.doneToday) return { kind: 'done', label: 'Đã nhận' };
  const go = GO[m.code];
  return go ? { kind: 'go', ...go } : { kind: 'done', label: 'Sắp mở' };
}

export function missionSub(m: MissionFacts): string {
  const reward = `+${m.reward} lượt`;
  if (m.code === VIEW_PRODUCTS_3 && m.done === 0 && !m.claimable)
    return `${reward} · ${m.progress}/${m.target}`;
  if (m.max > 1) return `${reward} · đã nhận ${m.done} lần`;
  return reward;
}

const GROUPS: { title: string; collapsed: boolean; test: (code: string) => boolean }[] = [
  { title: 'Shopee · Ưu tiên', collapsed: false, test: (c) => c.startsWith('FOLLOW_SHOPEE_') },
  { title: 'TikTok', collapsed: false, test: (c) => c.startsWith('FOLLOW_TIKTOK_') },
  {
    title: 'Facebook, Zalo, YouTube',
    collapsed: false,
    test: (c) => /^FOLLOW_(FACEBOOK|ZALO|YOUTUBE)_/.test(c),
  },
  { title: 'Trên Tubu Tree', collapsed: false, test: (c) => !isFollowCode(c) },
  { title: 'Xem thêm kênh khác', collapsed: true, test: () => true },
];

export function missionGroups<T extends MissionFacts>(missions: readonly T[]) {
  const out = GROUPS.map(({ title, collapsed }) => ({
    title,
    collapsed,
    items: [] as (T & MissionButton & { sub: string })[],
  }));
  for (const m of missions) {
    out[GROUPS.findIndex((g) => g.test(m.code))]!.items.push({
      ...m,
      ...missionButton(m),
      sub: missionSub(m),
    });
  }
  return out.filter((g) => g.items.length > 0);
}

export function welcomeMessage(tickets: number, themeKey: string): string {
  return `Chào mừng! Bạn nhận ngay ${tickets} lượt quay ${themeKey === 'christmas' ? 'Giáng Sinh ' : ''}miễn phí`;
}

export function chestName(index: number, total: number): string {
  if (total === 2) return index === 0 ? 'Rương Bạc' : 'Rương Vàng';
  return `Rương ${index + 1}`;
}

export function giftDaysLeft(expiresAt: Date, nowMs: number): string {
  const ms = expiresAt.getTime() - nowMs;
  if (!(ms > 0)) return 'Đã hết hạn';
  if (ms < 86_400_000) return `Còn ${Math.max(1, Math.floor(ms / 3_600_000))} giờ để nhận`;
  return `Còn ${Math.floor(ms / 86_400_000)} ngày để nhận`;
}

export function giftView(status: string, expiresAt: Date, nowMs: number) {
  if (status === 'AVAILABLE' || status === 'IN_CART')
    return { live: true, sub: giftDaysLeft(expiresAt, nowMs) };
  if (status === 'REDEEMED') return { live: false, sub: 'Đã gửi kèm đơn' };
  if (status === 'CANCELLED') return { live: false, sub: 'Đã huỷ' };
  return { live: false, sub: 'Đã hết hạn' };
}


/** `inCartUntil` có giá trị khi quà hiện vật đã tự vào giỏ (hạn giữ quà); thiếu thì quà còn nằm trong Túi quà. */
export function wheelResultLine(r: {
  type: SeasonalPrizeType;
  label: string;
  inCartUntil?: Date | null;
}): string {
  const won = `Chúc mừng bạn nhận được ${r.label}!`;
  if (r.type === 'PHYSICAL_GIFT')
    return r.inCartUntil
      ? `${won} Quà đã nằm trong giỏ, giữ đến ${formatVnDate(r.inCartUntil).slice(0, 5)}. Đặt đơn trước hạn để Tubu giao quà cùng đơn nhé.`
      : `${won} Quà nằm trong Túi quà, bấm Nhận quà ngay để giao kèm đơn với giá 0đ.`;
  if (r.type === 'VOUCHER')
    return `${won} Mã đã lưu trong tài khoản, dùng được trong ${VOUCHER_VALID_DAYS} ngày khi thanh toán.`;
  if (r.type === 'EXTRA_SPIN') return 'Bạn được cộng thêm 1 lượt quay.';
  if (r.type === 'NONE') return 'Lượt này chưa trúng quà. Chúc bạn may mắn ở lượt sau nhé!';
  return `${won} Điểm đã cộng vào tài khoản, dùng trừ tiền ở lần mua tới.`;
}

/** Dòng dưới món quà trong giỏ khi kho hết. Quà không giữ kho và không được gia hạn, nên câu chỉ hứa tới hết hạn của quà. */
export function giftOutOfStockLine(expiresAt: Date): string {
  return `Quà tạm hết nên chưa kèm được vào đơn. Quà giữ đến hết ngày ${formatVnDate(expiresAt).slice(0, 5)}, có lại trước đó thì tự vào giỏ, sau đó quà hết hạn.`;
}

export const GIFT_SHIP_LINES = {
  freeLine: 'Đơn đã được miễn phí giao',
  moreLine: 'Mua thêm {0} để được miễn phí giao',
};

/** Thể lệ và tên nhiệm vụ lưu `{nguong}`, `{phi}` thay cho số tiền, để khách luôn đọc đúng mức của sự kiện và phí giao đang cấu hình. */
export function fillShipText(text: string, thresholdVnd: number, flatFeeVnd: number): string {
  const vnd = (n: number) => `${formatVndText(n)}`;
  return text.replaceAll('{nguong}', vnd(thresholdVnd)).replaceAll('{phi}', vnd(flatFeeVnd));
}

export function presentEvent(themeKey: string, color: string | null) {
  const colors = WHEEL_THEMES[themeKey] ?? WHEEL_THEMES.custom!;
  return { hero: color ?? colors[0], accent: colors[1], colors };
}

export function presentPrizes<T extends { label: string }>(
  prizes: readonly T[],
  colors: readonly string[],
) {
  const n = prizes.length;
  const slices = wheelSlices(n);
  return prizes.map((p, i) => ({
    ...p,
    ...slices[i]!,
    text: wheelLabel(p.label),
    // Múi cuối trùng màu múi đầu thì đổi sang màu giữa để hai múi kề nhau không dính liền.
    fill: colors[i === n - 1 && i % 3 === 0 ? 1 : i % 3]!,
  }));
}
