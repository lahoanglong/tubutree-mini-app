import { floorMoneyByRate, programWelcomePointsPct } from '@tubutree/shared-types';
import { fillTemplate } from './copy-template';
import { vnd } from './commerce/money';
import {
  RESCHEDULE_MAX_DAYS_AHEAD,
  type SubscriptionDTO,
  type SubscriptionFirstOrder,
} from './api/subscriptions';

/**
 * Chữ của các thao tác tự phục vụ trên gói định kỳ (Mini App và web cùng dùng): bỏ qua kỳ này ngay trên thẻ, "Đặt kỳ này ngay",
 * dời ngày giao kỳ tới trong sheet Sửa, viên bậc giảm kế tiếp. Ngân sách độ dài sau khi điền giá trị xấu nhất ở `SUBSCRIPTION_SELF_SERVE_MAX`.
 */
export const SUBSCRIPTION_SELF_SERVE_COPY = {
  skip: 'Bỏ qua kỳ này',
  skipDone: 'Đã bỏ qua kỳ này, lần kế {date}',
  runNow: 'Đặt kỳ này ngay',
  runNowTitle: 'Đặt đơn kỳ này ngay?',
  runNowBody: 'Tubu tạo đơn {name} ngay, giá định kỳ như mọi kỳ. Kỳ kế giao ngày {date}.',
  runNowConfirm: 'Đặt ngay',
  runNowCancel: 'Để sau',
  runNowDone: 'Đã đặt đơn {code}, Tubu giao sớm nhé',
  runNowAwaitTransfer: 'Đã tạo đơn {code}, bạn chuyển khoản để Tubu giao nhé',
  rescheduleLabel: 'Ngày giao kỳ tới',
  plusDays: '+{n} ngày',
  pickDate: 'Chọn ngày',
  rescheduleHint: 'Chọn một ngày từ mai tới {max} ngày tới.',
  rescheduleNext: 'Kỳ tới giao ngày {date}',
  dayOff: 'Ngày {date} nghỉ giao. Bạn chọn ngày khác nhé.',
  earliestOn: 'Giao sớm nhất ngày {date}.',
  tierPill: 'Thêm {n} gói định kỳ để được giảm {pct}%',
  programCost: '{goods} + {fee} phí giao',
  programCostFreeShip: '{goods}, miễn phí giao',
  programCta: 'Đặt định kỳ — giảm {pct}% từ đơn 2',
  programFirst: 'Đơn đầu: {cost}',
  programFirstPoints: 'Đơn đầu: {cost} · tặng {points} Điểm Xanh',
  programNext: 'Từ đơn 2: {cost}, giảm {pct}%',
  programCardWelcome: 'Đơn đầu tặng {w}% Điểm Xanh, từ đơn 2 giảm {pct}%',
  programCardPending: 'Giảm {pct}% từ kỳ sau khi đơn trước giao xong',
  programCardFirst: 'Đơn đầu nguyên giá, từ đơn 2 giảm {pct}%',
  programGroupNote:
    'Gói cùng gian hàng, địa chỉ, ngày giao và cách trả được gộp một đơn, chỉ tính phí giao một lần.',
  programGroupNoteFlower:
    'Gói hoa cùng ngày giao, khung giờ, lời chúc, địa chỉ và cách trả được gộp một đơn, chỉ tính phí giao một lần.',
} as const;

export type SubscriptionSelfServeCopyKey = keyof typeof SUBSCRIPTION_SELF_SERVE_COPY;

/** Số ký tự tối đa sau khi điền giá trị xấu nhất; null = câu trong tấm xác nhận (xuống dòng tự do, có tên sản phẩm). Chỉ spec đọc. */
export const SUBSCRIPTION_SELF_SERVE_MAX: Record<SubscriptionSelfServeCopyKey, number | null> = {
  skip: 16,
  skipDone: 44,
  runNow: 18,
  runNowTitle: 24,
  runNowBody: null,
  runNowConfirm: 12,
  runNowCancel: 12,
  runNowDone: 48,
  runNowAwaitTransfer: 64,
  rescheduleLabel: 20,
  plusDays: 10,
  pickDate: 12,
  rescheduleHint: 44,
  rescheduleNext: 32,
  dayOff: 50,
  earliestOn: 32,
  tierPill: 44,
  programCost: 36,
  programCostFreeShip: 28,
  programCta: 32,
  programFirst: 46,
  programFirstPoints: 70,
  programNext: 56,
  programCardWelcome: 48,
  programCardPending: 48,
  programCardFirst: 44,
  programGroupNote: 100,
  programGroupNoteFlower: 110,
};

export function selfServeCopy(key: SubscriptionSelfServeCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(SUBSCRIPTION_SELF_SERVE_COPY[key], vars, key);
}

const VN_OFFSET_MS = 7 * 3600e3;
const DAY_MS = 864e5;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Ngày lịch giờ Việt Nam 'yyyy-mm-dd' của một mốc. */
const vnDay = (ms: number): string => new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
/** 'yyyy-mm-dd' + n ngày (tính trên ngày lịch, không qua giờ máy). */
const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** "2026-12-01" thành "01/12/2026". */
export function dayKeyText(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}/${m}/${y}`;
}

/** Bước dời nhanh trong sheet Sửa (ngày), tính từ ngày giao kỳ tới đang hẹn. */
export const RESCHEDULE_STEPS = [7, 14] as const;

/** Khoảng được dời: từ ngày mai (hôm nay là "Đặt kỳ này ngay") tới hết `RESCHEDULE_MAX_DAYS_AHEAD` ngày, như API. */
export function rescheduleRange(now: Date = new Date()): { min: string; max: string } {
  const today = vnDay(now.getTime());
  return { min: addDays(today, 1), max: addDays(today, RESCHEDULE_MAX_DAYS_AHEAD) };
}

/** Đúng dạng 'yyyy-mm-dd' và trong khoảng dời được. Ngày không có thật (30/02) do ô ngày không cho chọn; lọt tới API thì API báo "không hợp lệ". */
export function isRescheduleDateAllowed(day: string, now: Date = new Date()): boolean {
  const { min, max } = rescheduleRange(now);
  return DAY_KEY.test(day) && day >= min && day <= max;
}

export interface RescheduleOption {
  days: number;
  /** Ngày mới 'yyyy-mm-dd' giờ VN. */
  date: string;
  /** Nằm trong khoảng API nhận; ngoài khoảng thì nút khoá. */
  allowed: boolean;
}

/**
 * "+7 ngày" / "+14 ngày" tính từ ngày giao kỳ tới đang hẹn; kỳ đã đến hạn hay đang thử lại (ngày hẹn không sau hôm nay) thì tính từ hôm nay.
 * `nextRunAt` hỏng thì không có bước nào.
 */
export function rescheduleOptions(nextRunAt: string, now: Date = new Date()): RescheduleOption[] {
  const at = Date.parse(nextRunAt);
  if (Number.isNaN(at)) return [];
  const today = vnDay(now.getTime());
  const scheduled = vnDay(at);
  const base = scheduled > today ? scheduled : today;
  return RESCHEDULE_STEPS.map((days) => {
    const date = addDays(base, days);
    return { days, date, allowed: isRescheduleDateAllowed(date, now) };
  });
}

/** Ngày giao kế tiếp sau "Đặt kỳ này ngay": hôm nay (giờ VN) + chu kỳ, cùng luật API. */
export function runNowNextDay(intervalWeeks: number, now: Date = new Date()): string {
  return addDays(vnDay(now.getTime()), intervalWeeks * 7);
}

/** Câu trong tấm xác nhận "Đặt kỳ này ngay". */
export function runNowConfirmBody(sub: Pick<SubscriptionDTO, 'productName' | 'intervalWeeks'>, now: Date = new Date()): string {
  return selfServeCopy('runNowBody', { name: sub.productName, date: dayKeyText(runNowNextDay(sub.intervalWeeks, now)) });
}

/** Lời báo sau "Đặt kỳ này ngay": đơn chuyển khoản còn chờ tiền thì nhắc chuyển khoản. */
export function runNowDoneText(order: Pick<SubscriptionFirstOrder, 'code' | 'status'> | null | undefined): string {
  const code = order?.code ?? '';
  return order?.status === 'PENDING_PAYMENT' ? selfServeCopy('runNowAwaitTransfer', { code }) : selfServeCopy('runNowDone', { code });
}

/** Lời báo sau khi bỏ qua kỳ trên thẻ, kèm ngày kỳ kế do máy chủ trả; thiếu ngày thì chỉ câu đầu. */
export function skipDoneText(nextRunAt: string | null | undefined): string {
  const at = Date.parse(nextRunAt ?? '');
  const text = selfServeCopy('skipDone', { date: Number.isNaN(at) ? '' : dayKeyText(vnDay(at)) });
  return Number.isNaN(at) ? text.split(',')[0]! : text;
}

/**
 * Số tiền khách thấy trên thẻ lịch định kỳ (tab Định kỳ, trang Tiết kiệm với Refill). Ưu tiên số server tính (cùng hàm với đơn kỳ); API cũ chưa trả
 * thì tính lại bằng đúng công thức đó: phần giảm = floor(tiền hàng × %), tiền hàng không âm.
 */
export function subscriptionCycleView(
  s: Pick<SubscriptionDTO, 'unitPrice' | 'quantity' | 'effectiveDiscountPct' | 'cycleSubtotal' | 'cycleDiscount' | 'cycleGoods'>,
) {
  const subtotal = s.cycleSubtotal ?? s.unitPrice * s.quantity;
  const discount = s.cycleDiscount ?? floorMoneyByRate(subtotal, s.effectiveDiscountPct);
  const goods = s.cycleGoods ?? Math.max(0, subtotal - discount);
  return { subtotal, discount, goods, savePct: Math.round(s.effectiveDiscountPct * 100) };
}

/** Phí giao gian hàng đối tác (trường `fulfiller` của trang chi tiết): phí đã gồm phí mặc định khi gian hàng chưa đặt; ngưỡng null = không miễn. */
export interface ProgramShipping {
  shippingFee: number | null;
  freeShipFrom: number | null;
}

/**
 * Tiền một kỳ của gói chương trình đối tác khi gói đứng riêng một đơn: cùng công thức đơn kỳ của máy chủ (giảm làm tròn xuống đồng,
 * miễn phí giao khi tiền hàng TRƯỚC giảm đạt ngưỡng). Thiếu phí giao thì null: không đoán số.
 */
export function programCycleQuote(input: {
  unitPrice: number;
  quantity: number;
  pct: number;
  shipping: ProgramShipping | null | undefined;
}): {
  goods: number;
  fee: number;
} | null {
  const { unitPrice, quantity, pct, shipping } = input;
  if (
    !shipping ||
    typeof shipping.shippingFee !== 'number' ||
    !(unitPrice >= 0) ||
    !(quantity >= 1)
  )
    return null;
  const subtotal = unitPrice * quantity;
  const goods = Math.max(0, subtotal - floorMoneyByRate(subtotal, pct));
  const fee =
    shipping.freeShipFrom != null && subtotal >= shipping.freeShipFrom ? 0 : shipping.shippingFee;
  return { goods, fee };
}

/** "33.250đ + 30.000đ phí giao" hoặc "350.000đ, miễn phí giao". */
export function programCostText(goods: number, fee: number): string {
  return fee > 0
    ? selfServeCopy('programCost', { goods: vnd(goods), fee: vnd(fee) })
    : selfServeCopy('programCostFreeShip', { goods: vnd(goods) });
}

/** Câu báo gộp đơn của gói chương trình: gói hoa gộp thêm điều kiện khung giờ và lời chúc (một đơn chỉ có một khung, một thiệp). */
export const programGroupNote = (program: 'food' | 'flower'): string =>
  selfServeCopy(program === 'flower' ? 'programGroupNoteFlower' : 'programGroupNote');

/** Nhãn nút Đặt định kỳ của gói chương trình (trang sản phẩm, tiêu đề phiếu): chủ chốt 18/12 đơn đầu nguyên giá, nên nói rõ giảm từ đơn 2. */
export const programCtaText = (pct: number): string =>
  selfServeCopy('programCta', { pct: Math.round(pct * 100) });

/**
 * Hai dòng tiền trên phiếu đăng ký gói chương trình (chủ chốt 18/12): đơn đầu nguyên giá kèm Điểm Xanh chào gói (5% giao mỗi tuần, 2 tuần;
 * 8% mỗi tháng; 1 điểm = 1đ), từ đơn 2 giảm % gian hàng; mỗi dòng kèm phí giao như `programCycleQuote`. Chỉ hứa điểm khi `welcome` = true
 * (GET /me/subscriptions/program-welcome): khách đã có đơn định kỳ ở gian hàng này thì máy chủ không tặng lại; chưa biết thì không hứa.
 */
export function programSheetLines(input: {
  unitPrice: number;
  quantity: number;
  pct: number;
  weeks: number;
  shipping: ProgramShipping | null | undefined;
  welcome: boolean;
}): { first: string; next: string } | null {
  const first = programCycleQuote({ ...input, pct: 0 });
  const next = programCycleQuote(input);
  if (!first || !next) return null;
  const points = input.welcome
    ? floorMoneyByRate(first.goods, programWelcomePointsPct(input.weeks))
    : 0;
  return {
    first: selfServeCopy(points > 0 ? 'programFirstPoints' : 'programFirst', {
      cost: programCostText(first.goods, first.fee),
      points: points.toLocaleString('vi-VN'),
    }),
    next: selfServeCopy('programNext', {
      cost: programCostText(next.goods, next.fee),
      pct: Math.round(input.pct * 100),
    }),
  };
}

/**
 * Dòng giai đoạn trên thẻ gói chương trình khi kỳ tới chưa được giảm: đơn đầu (có hay không điểm tặng) hay chờ đơn trước giao xong. null khi
 * kỳ tới đã giảm, với hàng Tubu, và với API cũ chưa trả giai đoạn.
 */
export function programStageText(
  sub: Pick<
    SubscriptionDTO,
    'program' | 'discountActive' | 'programDiscountPct' | 'welcomePointsPct' | 'programOrdered'
  >,
): string | null {
  if (!sub.program || sub.discountActive !== false || sub.programDiscountPct == null) return null;
  const pct = Math.round(sub.programDiscountPct * 100);
  if (sub.welcomePointsPct != null && sub.welcomePointsPct > 0) {
    return selfServeCopy('programCardWelcome', { w: Math.round(sub.welcomePointsPct * 100), pct });
  }
  // Gói chưa có đơn nào mà khách đã nhận điểm chào gói ở gian hàng (gói thứ hai, đăng ký lại): chưa có "đơn trước" để chờ.
  return selfServeCopy(sub.programOrdered === false ? 'programCardFirst' : 'programCardPending', {
    pct,
  });
}

/** Bỏ qua kỳ và "Đặt kỳ này ngay" chỉ cho gói đang chạy (API trả 400 với gói khác). */
export const canActOnCycle = (sub: Pick<SubscriptionDTO, 'status'>): boolean => sub.status === 'ACTIVE';

/**
 * Viên "Thêm {n} gói định kỳ để được giảm {pct}%" từ `nextTier` máy chủ trả (cùng giá trị trên mọi gói, đọc gói đầu). Không có, API cũ hay số hỏng: null.
 */
export function nextTierText(subs: readonly Pick<SubscriptionDTO, 'nextTier'>[]): string | null {
  const t = subs[0]?.nextTier;
  if (!t || !(t.countNeeded >= 1) || t.countNeeded % 1 || !(t.discountPct > 0 && t.discountPct < 1)) return null;
  return selfServeCopy('tierPill', { n: t.countNeeded, pct: Math.round(t.discountPct * 100) });
}
