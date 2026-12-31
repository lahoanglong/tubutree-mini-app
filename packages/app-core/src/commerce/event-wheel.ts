import { errorCode } from '../api/error-status';
import type { EventGift, WheelAttribution, WheelMission, WheelState } from '../api/event-wheel';

type WheelEventFacts = Pick<WheelState['event'], 'title' | 'endsAt' | 'welcomeTickets' | 'giftClaimExpireDays'>;

const turns = (ev: Pick<WheelEventFacts, 'welcomeTickets'>) => (ev.welcomeTickets ? `${ev.welcomeTickets} lượt` : 'lượt');

/** Chữ trang quay dùng chung cho web và Mini App. */
export const wheelCopy = {
  guest: (ev: Pick<WheelEventFacts, 'welcomeTickets'>) => `Đăng nhập để nhận ${turns(ev)} quay miễn phí.`,
  needPhone: (ev: Pick<WheelEventFacts, 'welcomeTickets'>) =>
    `Để nhận ${turns(ev)} quay, bạn cần thêm số điện thoại vào tài khoản. Mỗi số điện thoại được quay ${turns(ev)} và nhận tối đa 1 quà hiện vật.`,
  addPhone: 'Thêm số điện thoại',
  needZalo: 'Vòng quay này dành cho tài khoản Zalo. Bạn đăng nhập bằng Zalo để quay nhé.',
  loginZalo: 'Đăng nhập bằng Zalo',
  linkZaloFailed: 'Chưa nối được Zalo. Bạn thử lại nhé.',
  outOfTickets: (ev: Pick<WheelState['event'], 'welcomeTickets' | 'dailyCheckin' | 'endsAt'>, nowMs: number) =>
    `Bạn đã dùng hết ${ev.dailyCheckin && nowMs + untilTomorrow(nowMs) < Date.parse(ev.endsAt) ? 'lượt hôm nay. Mai điểm danh để có thêm 1 lượt nhé' : `${turns(ev)} quay. Cảm ơn bạn đã tham gia`}! Quà và mã của bạn nằm trong Túi quà.`,
  chestReady: (at: number, name: string) => `Bạn đã quay đủ ${at} lượt! Mở ${name} để nhận thêm một món quà nhỏ.`,
  ended: (ev: WheelEventFacts) => {
    // endsAt là 00:00 ngày sau; ngày cuối là ngày liền trước theo giờ VN.
    const last = new Date(Date.parse(ev.endsAt) - 1 + 7 * 3_600_000);
    const day = `${String(last.getUTCDate()).padStart(2, '0')}/${String(last.getUTCMonth() + 1).padStart(2, '0')}`;
    const keep = ev.giftClaimExpireDays ? `Quà đã trúng vẫn giữ đủ ${ev.giftClaimExpireDays} ngày` : 'Quà đã trúng vẫn giữ tới hạn';
    return `${ev.title} đã kết thúc ngày ${day}. ${keep}, mã giảm giá vẫn dùng được tới hạn ghi trên mã.`;
  },
  giftsOnly: 'Vòng quay đã đóng. Quà còn hạn vẫn giao kèm đơn của bạn với giá 0đ.',
  viewCart: 'Xem giỏ hàng',
  viewProducts: 'Xem sản phẩm',
  outButton: 'Đã hết lượt quay',
  /** Tên cho trình đọc màn hình của vùng chạm phủ cả vòng quay. */
  tapWheel: 'Chạm vòng để quay',
  retry: 'Thử lại',
  working: 'Đang xử lý…',
  openingZalo: 'Đang mở Zalo…',
  missionBack: 'Theo dõi xong, bạn quay lại đây bấm nhận lượt nhé.',
  claimed: (n: number) => (n > 0 ? `Đã cộng ${n} lượt quay cho bạn.` : 'Đã ghi nhận.'),
  switchToZalo: 'Đăng xuất và vào bằng Zalo',
};

/** Máy chủ từ chối vì sự kiện chỉ cho tài khoản Zalo: màn hiện nút nối Zalo thay cho câu lỗi. */
export function isNeedZaloError(err: unknown): boolean {
  return errorCode(err) === 'NEED_ZALO';
}

export function wheelEnded(ev: Pick<WheelEventFacts, 'endsAt'>, nowMs: number): boolean {
  return nowMs >= Date.parse(ev.endsAt);
}

type WheelClock = Pick<WheelState['event'], 'open' | 'startsAt' | 'endsAt'>;

/**
 * Sự kiện đã đóng theo máy chủ (`open`), không phải chưa tới giờ mở. So cả `startsAt` vì điện thoại chạy chậm vài phút vẫn thấy mình ở trước giờ
 * kết thúc trong khi máy chủ đã đóng.
 */
export function wheelOver(ev: WheelClock, nowMs: number): boolean {
  return !ev.open && (wheelEnded(ev, nowMs) || (!!ev.startsAt && nowMs >= Date.parse(ev.startsAt)));
}

/**
 * Ghép kết quả lần hỏi lại vào màn đang mở. Route xem sự kiện là @Public: token hết hạn thì máy chủ coi là khách và trả `me: null` chứ không trả 401, nên
 * khách đang có phần của mình thì chỉ lấy trạng thái sự kiện, giữ lượt và túi quà đã biết; lần bấm kế gọi route cần đăng nhập và tự làm mới token.
 */
export function wheelRechecked(prev: WheelState, next: WheelState): WheelState {
  return prev.me && !next.me ? { ...prev, event: next.event } : next;
}

const RECHECK_MS = 60_000;

/** Số ms tới 00:00 giờ VN kế tiếp. */
const untilTomorrow = (nowMs: number) => 86_400_000 - ((nowMs + 25_200_000) % 86_400_000);

/**
 * Bao lâu nữa thì hỏi lại máy chủ; null khi đã đóng. Qua nửa đêm thì hỏi vì việc mỗi ngày (điểm danh) mở lại, màn để qua đêm không giữ nút đã khoá;
 * trễ 5 giây vì đồng hồ lệch mà hỏi sớm thì phải chờ tới nửa đêm sau. Trang không tự đóng theo đồng hồ điện thoại (máy chạy nhanh thì khách mất
 * lượt oan): tới giờ kết thúc thì hỏi, máy chủ nói còn mở thì hỏi lại mỗi phút.
 */
export function wheelRecheckDelay(ev: WheelClock, nowMs: number): number | null {
  if (!ev.open) return null;
  const left = Date.parse(ev.endsAt) - nowMs;
  if (!Number.isFinite(left)) return null;
  return left > 0 ? Math.min(left + 50, untilTomorrow(nowMs) + 5000) : RECHECK_MS;
}

const TOKEN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const REF = /^[A-Za-z0-9_-]{1,64}$/;
const token = (raw: string | null) => {
  const v = raw?.trim().toLowerCase();
  return v && TOKEN.test(v) ? v : undefined;
};

/** Nguồn mời đọc từ link trang quay (`?src`, `utm_source`, `utm_campaign`, `utm_medium`, `ref`). Không có nguồn dùng được → null. */
export function wheelAttributionFrom(params: URLSearchParams): WheelAttribution | null {
  const out: WheelAttribution = {};
  const source = token(params.get('src')) ?? token(params.get('utm_source'));
  const campaign = token(params.get('utm_campaign'));
  const medium = token(params.get('utm_medium'));
  const ref = params.get('ref')?.trim();
  if (source) out.source = source;
  if (campaign) out.campaign = campaign;
  if (medium) out.medium = medium;
  if (ref && REF.test(ref)) out.ref = ref;
  return Object.keys(out).length > 0 ? out : null;
}

/** Góc quay mới để giữa múi `index` dừng dưới kim ở 12 giờ, luôn quay tới ít nhất 5 vòng từ góc hiện tại. */
export function wheelStopAngle(current: number, index: number, n: number): number {
  const target = 360 - (index + 0.5) * (360 / n);
  const base = current + 5 * 360;
  return base + ((((target - base) % 360) + 360) % 360);
}

export const WHEEL_SPIN_MS = 4200;
export const WHEEL_EASING = 'cubic-bezier(.17,.67,.12,.99)';

export function newSpinKey(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Nút của nhiệm vụ tại thời điểm vẽ: máy chủ trả nút nhận, còn trong thời gian chờ thì hiện đếm ngược. */
export function missionNow(m: WheelMission, elapsedMs: number): { kind: WheelMission['kind'] | 'wait'; label: string } {
  const left = (m.waitMs ?? 0) - elapsedMs;
  return m.kind === 'claim' && left > 0 ? { kind: 'wait', label: `Chờ ${Math.ceil(left / 1000)} giây` } : m;
}

/** Dòng dưới món quà 0đ ở giỏ và thanh toán: còn thiếu bao nhiêu để miễn phí giao. */
export function giftShipLine(subtotal: number, gift: Pick<EventGift, 'freeshipThresholdVnd' | 'flatFee' | 'freeLine' | 'moreLine'>, fmt: (vnd: number) => string): string {
  const short = gift.freeshipThresholdVnd - subtotal;
  return short > 0 ? gift.moreLine.replace('{0}', fmt(short)) : gift.freeLine;
}

/** Chữ trên múi: dọc bán kính, đầu chữ về phía vành. Múi nửa trái xoay thêm 180° để chữ không lộn đầu. */
export function wheelLabelPlacement(sliceAngle: number): { transform: string; anchor: 'start' | 'end' } {
  const a = sliceAngle - 90;
  return Math.cos((a * Math.PI) / 180) < -1e-9
    ? { transform: `rotate(${a + 180}) translate(-91)`, anchor: 'start' }
    : { transform: `rotate(${a}) translate(91)`, anchor: 'end' };
}
