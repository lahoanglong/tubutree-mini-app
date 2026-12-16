import type { EventGift, WheelMission, WheelState } from '../api/event-wheel';

/** Màu múi quay và nền hero theo mùa. Mọi màu đi với chữ trắng đạt tương phản từ 4,5:1 (spec kiểm). */
export const WHEEL_THEMES: Record<string, readonly [string, string, string]> = {
  christmas: ['#8c1c13', '#1f4d35', '#7a5608'],
  tet: ['#9b1c1c', '#7a5608', '#7c2d12'],
  womens_day: ['#9d174d', '#6b21a8', '#1f4d35'],
  custom: ['#1f4d35', '#365314', '#7a5608'],
};

export function wheelTheme(event: Pick<WheelState['event'], 'themeKey' | 'color'>) {
  const colors = WHEEL_THEMES[event.themeKey] ?? WHEEL_THEMES.custom!;
  return { colors, hero: event.color ?? colors[0] };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Các múi của vòng quay trong viewBox -100..100, múi 0 bắt đầu ở 12 giờ và đi theo chiều kim đồng hồ. */
export function wheelSlices(n: number): { d: string; angle: number }[] {
  const step = 360 / Math.max(1, n);
  const pt = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return `${r2(Math.cos(rad) * 98)} ${r2(Math.sin(rad) * 98)}`;
  };
  return Array.from({ length: n }, (_, i) => ({
    d: n === 1 ? 'M0 -98A98 98 0 1 1 0 98A98 98 0 1 1 0 -98Z' : `M0 0L${pt(i * step)}A98 98 0 ${step > 180 ? 1 : 0} 1 ${pt((i + 1) * step)}Z`,
    angle: (i + 0.5) * step,
  }));
}

/** Góc quay mới để giữa múi `index` dừng dưới kim ở 12 giờ, luôn quay tới ít nhất 5 vòng từ góc hiện tại. */
export function wheelStopAngle(current: number, index: number, n: number): number {
  const target = 360 - (index + 0.5) * (360 / n);
  const base = current + 5 * 360;
  return base + ((((target - base) % 360) + 360) % 360);
}

export const WHEEL_SPIN_MS = 4200;
export const WHEEL_EASING = 'cubic-bezier(.17,.67,.12,.99)';

export function wheelLabel(label: string): string {
  return label.length > 15 ? `${label.slice(0, 14)}…` : label;
}

export function newSpinKey(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export type MissionGroup = { title: string; collapsed: boolean; items: WheelMission[] };

const GROUPS: { title: string; collapsed: boolean; test: (code: string) => boolean }[] = [
  { title: 'Shopee · Ưu tiên', collapsed: false, test: (c) => c.startsWith('FOLLOW_SHOPEE_') },
  { title: 'TikTok', collapsed: false, test: (c) => c.startsWith('FOLLOW_TIKTOK_') },
  { title: 'Facebook, Zalo, YouTube', collapsed: false, test: (c) => /^FOLLOW_(FACEBOOK|ZALO|YOUTUBE)_/.test(c) },
  { title: 'Trên Tubu Tree', collapsed: false, test: (c) => !c.startsWith('FOLLOW_') },
  { title: 'Xem thêm kênh khác', collapsed: true, test: () => true },
];

export function missionGroups(missions: readonly WheelMission[]): MissionGroup[] {
  const out: MissionGroup[] = GROUPS.map(({ title, collapsed }) => ({ title, collapsed, items: [] }));
  for (const m of missions) out[GROUPS.findIndex((g) => g.test(m.code))]!.items.push(m);
  return out.filter((g) => g.items.length > 0);
}

export type MissionAction =
  | { kind: 'done'; label: string }
  | { kind: 'claim'; label: string }
  | { kind: 'open'; label: string }
  | { kind: 'wait'; label: string }
  | { kind: 'go'; label: string; to: MissionTarget };

export type MissionTarget = 'products' | 'checkin' | 'invite';

const GO: Record<string, { label: string; to: MissionTarget }> = {
  VIEW_PRODUCTS_3: { label: 'Xem sản phẩm', to: 'products' },
  DAILY_CHECKIN: { label: 'Điểm danh', to: 'checkin' },
  REFER_FRIEND: { label: 'Mời bạn', to: 'invite' },
  ORDER_199K: { label: 'Mua sắm', to: 'products' },
};

/** Mỗi nhiệm vụ đúng một nút. `waitLeftMs` là thời gian còn chờ do app đếm từ `waitMs` máy chủ trả. */
export function missionAction(m: WheelMission, waitLeftMs: number | null): MissionAction {
  if (m.done >= m.max) return { kind: 'done', label: 'Đã nhận' };
  if (m.code.startsWith('FOLLOW_')) {
    if (waitLeftMs === null) return { kind: 'open', label: 'Mở & Follow' };
    if (waitLeftMs > 0) return { kind: 'wait', label: `Chờ ${Math.ceil(waitLeftMs / 1000)} giây` };
    return { kind: 'claim', label: `Nhận +${m.reward} lượt` };
  }
  if (m.claimable) return { kind: 'claim', label: `Nhận +${m.reward} lượt` };
  const go = GO[m.code];
  return go ? { kind: 'go', ...go } : { kind: 'done', label: 'Sắp mở' };
}

export function missionSub(m: WheelMission): string {
  const reward = `+${m.reward} lượt`;
  if (m.code === 'VIEW_PRODUCTS_3' && m.done === 0 && !m.claimable) return `${reward} · ${m.progress}/${m.target}`;
  if (m.max > 1) return `${reward} · đã nhận ${m.done} lần`;
  return reward;
}

export function welcomeMessage(tickets: number, themeKey: string): string {
  return `Chào mừng! Bạn nhận ngay ${tickets} lượt quay ${themeKey === 'christmas' ? 'Giáng Sinh ' : ''}miễn phí`;
}

export function chestName(index: number, total: number): string {
  if (total === 2) return index === 0 ? 'Rương Bạc' : 'Rương Vàng';
  return `Rương ${index + 1}`;
}

export function giftDaysLeft(expiresAt: string, nowMs: number): string {
  const ms = Date.parse(expiresAt) - nowMs;
  if (!(ms > 0)) return 'Đã hết hạn';
  if (ms < 86_400_000) return `Còn ${Math.max(1, Math.floor(ms / 3_600_000))} giờ để nhận`;
  return `Còn ${Math.floor(ms / 86_400_000)} ngày để nhận`;
}

export function giftStatusLabel(status: string): string {
  if (status === 'REDEEMED') return 'Đã gửi kèm đơn';
  if (status === 'CANCELLED') return 'Đã huỷ';
  return 'Đã hết hạn';
}

export function wheelResultLine(type: string): string {
  if (type === 'PHYSICAL_GIFT') return 'Quà đã vào Túi quà. Bấm Nhận quà ngay để giao kèm đơn với giá 0đ.';
  if (type === 'VOUCHER') return 'Mã giảm giá đã nằm trong tài khoản của bạn, dùng khi thanh toán.';
  if (type === 'EXTRA_SPIN') return 'Bạn được cộng thêm 1 lượt quay.';
  return 'Điểm Xanh đã cộng vào tài khoản của bạn.';
}

/** Dòng dưới món quà 0đ ở giỏ và thanh toán: còn thiếu bao nhiêu để miễn phí giao. */
export function giftShipLine(subtotal: number, gift: Pick<EventGift, 'freeshipThresholdVnd' | 'flatFee' | 'themeKey'>, fmt: (vnd: number) => string): string {
  const name = `món quà${gift.themeKey === 'christmas' ? ' Giáng Sinh' : ''} của bạn`;
  return subtotal >= gift.freeshipThresholdVnd
    ? `Đã MIỄN PHÍ SHIP cho ${name}.`
    : `Mua thêm ${fmt(gift.freeshipThresholdVnd - subtotal)} để được MIỄN PHÍ SHIP ${fmt(gift.flatFee)} cho ${name}!`;
}
