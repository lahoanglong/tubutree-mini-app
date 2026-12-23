import {
  FLOWER_DELIVERY_SLOTS,
  FLOWER_STOREFRONT_SLUG,
  foodDeliveryFor,
  hasDaysOff,
  isCalendarDate,
  nextOpenDay,
  PROGRAM_PCT_MAX,
  PROGRAM_PCT_MIN,
  programWelcomePointsPct,
  type DaysOff,
  type FoodDelivery,
  type ZoneDaysOff,
} from '@tubutree/shared-types';
import { vnDateKey } from '../../common/vn-time';

export { PROGRAM_PCT_MAX, PROGRAM_PCT_MIN };

/**
 * Đặt định kỳ cho hàng của gian hàng đối tác trong hệ sinh thái: Giỏ Thực Phẩm Tươi (Chợ Deli) và Hoa Tươi Định Kỳ (La Vie Est Belle).
 * Hàng gian hàng đối tác vốn không có giảm định kỳ (cart/partner-goods.ts); chỉ hai gian hàng này được mở, mỗi gian một chương trình,
 * và chỉ khi chủ bật trong `subscribe.partner_programs`. Hàng Tubu (Refill Sống Xanh) giữ thang bậc `subscribe.discount_tiers` như cũ.
 *
 * Đơn kỳ của chương trình là đơn đối tác tự giao như đơn đặt ở giỏ: cùng phí giao của gian hàng, cùng phí sàn, cùng khuôn
 * `shippingAddress.food` / `shippingAddress.flower`. Nhờ vậy đơn Thực phẩm đi cầu nối Chợ Deli ERP (hợp đồng 17/12 mục A) và hiện
 * ở thẻ đơn MSS (mục B) mà không cần đường riêng.
 */
export const PARTNER_PROGRAMS_KEY = 'subscribe.partner_programs';

export const SUBSCRIBE_PROGRAMS = ['food', 'flower'] as const;
export type SubscribeProgram = (typeof SUBSCRIBE_PROGRAMS)[number];

/** Gian hàng của từng chương trình, theo slug (đường dẫn /s/<slug> công khai, không đổi). */
export const PROGRAM_STOREFRONT_SLUG: Record<SubscribeProgram, string> = {
  food: 'cho-deli',
  flower: FLOWER_STOREFRONT_SLUG,
};

/** Nhịp giao của chương trình: mỗi tuần, 2 tuần, mỗi tháng (4 tuần). */
export const PROGRAM_INTERVAL_WEEKS = [1, 2, 4] as const;


/** Đơn kỳ lên trước ngày giao một ngày (cron 03:00), để kho đối tác soạn kịp và Chợ Deli nhận đơn trước giờ chốt. */
export const PROGRAM_LEAD_DAYS = 1;

export interface ProgramSettings {
  enabled: boolean;
  /** % giảm từ đơn thứ hai, PROGRAM_PCT_MIN..PROGRAM_PCT_MAX (3–5%). Đơn đầu luôn nguyên giá. */
  discountPct: number;
  /** Tập con khác rỗng của PROGRAM_INTERVAL_WEEKS, tăng dần. */
  intervalWeeks: number[];
}

const DEFAULTS: Record<SubscribeProgram, ProgramSettings> = {
  food: { enabled: false, discountPct: 0.05, intervalWeeks: [1, 2, 4] },
  flower: { enabled: false, discountPct: 0.05, intervalWeeks: [1, 2, 4] },
};

/** Lỗi của một giá trị cấu hình, null khi hợp lệ. Dùng cho cả kiểm lúc admin lưu và đọc lúc chạy. */
export function programSettingsError(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return 'cần một đối tượng {"food": {...}, "flower": {...}}';
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(SUBSCRIBE_PROGRAMS as readonly string[]).includes(key))
      return `chương trình "${key}" không có (chỉ food, flower)`;
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return `${key}: cần một đối tượng`;
    const v = value as Record<string, unknown>;
    if (v.enabled !== undefined && typeof v.enabled !== 'boolean')
      return `${key}.enabled: cần true hoặc false`;
    if (
      v.discountPct !== undefined &&
      (typeof v.discountPct !== 'number' ||
        !Number.isFinite(v.discountPct) ||
        v.discountPct < PROGRAM_PCT_MIN ||
        v.discountPct > PROGRAM_PCT_MAX)
    ) {
      return `${key}.discountPct: cần số từ ${PROGRAM_PCT_MIN} đến ${PROGRAM_PCT_MAX} (0.05 = 5%)`;
    }
    if (v.intervalWeeks !== undefined) {
      const w = v.intervalWeeks;
      if (
        !Array.isArray(w) ||
        w.length === 0 ||
        !w.every((x) => (PROGRAM_INTERVAL_WEEKS as readonly unknown[]).includes(x)) ||
        new Set(w).size !== w.length
      ) {
        return `${key}.intervalWeeks: cần danh sách khác rỗng, không lặp, lấy từ ${PROGRAM_INTERVAL_WEEKS.join(', ')}`;
      }
    }
  }
  return null;
}

/** Cấu hình đọc lúc chạy: thiếu khoá dùng mặc định (đều TẮT); giá trị hỏng thì coi cả hai chương trình TẮT (không giảm theo số đoán). */
export function parsePrograms(raw: unknown): Record<SubscribeProgram, ProgramSettings> {
  if (raw === undefined || raw === null || programSettingsError(raw) !== null) {
    return {
      food: { ...DEFAULTS.food, intervalWeeks: [...DEFAULTS.food.intervalWeeks] },
      flower: { ...DEFAULTS.flower, intervalWeeks: [...DEFAULTS.flower.intervalWeeks] },
    };
  }
  const r = raw as Partial<Record<SubscribeProgram, Partial<ProgramSettings>>>;
  const one = (p: SubscribeProgram): ProgramSettings => ({
    enabled: r[p]?.enabled ?? DEFAULTS[p].enabled,
    discountPct: r[p]?.discountPct ?? DEFAULTS[p].discountPct,
    intervalWeeks: [...(r[p]?.intervalWeeks ?? DEFAULTS[p].intervalWeeks)].sort((a, b) => a - b),
  });
  return { food: one('food'), flower: one('flower') };
}

/** Chương trình của một gian hàng theo slug; null = không thuộc chương trình nào. */
export function programOfStorefrontSlug(slug: string | null | undefined): SubscribeProgram | null {
  if (!slug) return null;
  for (const p of SUBSCRIBE_PROGRAMS) if (PROGRAM_STOREFRONT_SLUG[p] === slug) return p;
  return null;
}

export function isSubscribeProgram(v: unknown): v is SubscribeProgram {
  return typeof v === 'string' && (SUBSCRIBE_PROGRAMS as readonly string[]).includes(v);
}

export const addDaysKey = (key: string, days: number): string => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * Ngày giao (YYYY-MM-DD giờ VN) của đơn kỳ ghi lúc `now`: thực phẩm theo giờ chốt như giỏ (trước giờ chốt giao mai, sau giờ chốt
 * giao ngày kia); hoa giao ngày mai. Cron 03:00 luôn trước giờ chốt nên đơn kỳ giao đúng ngày sau ngày lên đơn. Rơi vào ngày nghỉ của khu
 * (`daysOff`) thì cả hai dời sang ngày giao được kế tiếp.
 */
export function programDeliveryDate(
  program: SubscribeProgram,
  now: Date,
  cutoff: string | null,
  daysOff?: ZoneDaysOff,
): string {
  return program === 'food'
    ? foodDeliveryFor(now, cutoff, daysOff?.food).date
    : nextOpenDay(addDaysKey(vnDateKey(now), PROGRAM_LEAD_DAYS), daysOff?.flower);
}

/** Khuôn `shippingAddress.food` của đơn kỳ Thực phẩm: cùng hàm giỏ dùng, nên cầu nối Chợ Deli đọc `delivery.date` như mọi đơn. */
export function programFoodPayload(now: Date, cutoff: string | null, daysOff?: ZoneDaysOff): FoodDelivery {
  return foodDeliveryFor(now, cutoff, daysOff?.food);
}

/** Ngày lên đơn (0h VN) của một ngày giao: trước ngày giao PROGRAM_LEAD_DAYS ngày. */
export function runAtOfDelivery(deliveryDate: string): Date {
  return new Date(`${addDaysKey(deliveryDate, -PROGRAM_LEAD_DAYS)}T00:00:00+07:00`);
}

/** Ngày giao dự kiến của kỳ hẹn lên đơn lúc `nextRunAt`; `off` là ngày nghỉ của khu gói đó. */
export function deliveryOfRunAt(nextRunAt: Date, off?: DaysOff | null): string {
  return nextOpenDay(addDaysKey(vnDateKey(nextRunAt), PROGRAM_LEAD_DAYS), off);
}

/**
 * Ngày lên đơn ĐÃ HẸN (YYYY-MM-DD giờ VN) của kỳ đang chạy. Mỗi lượt thử lại dời `nextRunAt` sang hôm sau và giữ `retryCount` bằng số ngày đã dời
 * (`retryOrSkipCycle`), nên lùi lại đúng chừng ấy ngày là ra ngày đã hẹn.
 */
export function programScheduledRunKey(row: { nextRunAt: Date; retryCount: number }): string {
  return addDaysKey(vnDateKey(row.nextRunAt), -Math.max(0, row.retryCount));
}

/**
 * Kỳ kế của gói chương trình lúc cron nhận kỳ: ngày đã hẹn + nhịp, sàn là 0h VN ngày mai. Tính từ ngày chạy thật thì một lần thử lại
 * (gian hàng nghỉ một hôm, API sập lúc 03:00) dời thứ giao của mọi kỳ sau.
 * Khu nghỉ dài hơn một nhịp thì kỳ này và kỳ kế cùng dồn vào ngày mở đầu tiên: bỏ các kỳ kế trùng ngày, để khách không nhận hai đơn một ngày.
 */
export function programNextRunAt(
  row: { nextRunAt: Date; retryCount: number; intervalWeeks: number },
  claimBase: Date,
  off?: DaysOff | null,
): Date {
  const scheduled = programScheduledRunKey(row);
  const claimed = vnDateKey(claimBase);
  const floor = addDaysKey(claimed, 1);
  const step = 7 * row.intervalWeeks;
  let next = addDaysKey(scheduled, step);
  if (next < floor) next = floor;
  const nextRunAt = new Date(`${next}T00:00:00+07:00`);
  if (!hasDaysOff(off)) return nextRunAt;
  const current = nextOpenDay(addDaysKey(scheduled > claimed ? scheduled : claimed, PROGRAM_LEAD_DAYS), off);
  return programRunAfterDelivery(nextRunAt, current, row.intervalWeeks, off);
}

/** Ngày giao đã lưu trong `shippingAddress` của đơn kỳ (Thực phẩm: `food.date`, Hoa: `flower.delivery.date`); đơn cũ không có thì null. */
export function storedProgramDelivery(shippingAddress: unknown): string | null {
  const a = shippingAddress as { food?: { date?: unknown }; flower?: { delivery?: { date?: unknown } } } | null | undefined;
  const date = a?.food?.date ?? a?.flower?.delivery?.date;
  return isCalendarDate(date) ? date : null;
}

/** Kỳ đầu tiên theo nhịp, từ `runAt` trở đi, có ngày giao SAU `delivered` (ngày giao của đơn trước). Khu không có ngày nghỉ thì giữ nguyên `runAt`. */
export function programRunAfterDelivery(runAt: Date, delivered: string, intervalWeeks: number, off?: DaysOff | null): Date {
  if (!hasDaysOff(off)) return runAt;
  let key = vnDateKey(runAt);
  while (nextOpenDay(addDaysKey(key, PROGRAM_LEAD_DAYS), off) <= delivered) key = addDaysKey(key, 7 * intervalWeeks);
  return new Date(`${key}T00:00:00+07:00`);
}

/**
 * Phí giao một đơn kỳ của gói chương trình, như kiện đối tác ở checkout (shipmentTerms): phí gian hàng tự đặt (chưa đặt thì phí mặc định đối tác),
 * miễn khi tiền hàng trước giảm đạt ngưỡng của gian hàng. Một nguồn cho đơn kỳ lẫn số thẻ gói hiện.
 */
export function programShippingFee(
  store: { shippingFee: number | null; freeShipFrom: number | null },
  defaultFee: number,
  subtotal: number,
): number {
  return store.freeShipFrom != null && subtotal >= store.freeShipFrom
    ? 0
    : (store.shippingFee ?? defaultFee);
}

export function isFlowerSlot(v: unknown): v is (typeof FLOWER_DELIVERY_SLOTS)[number] {
  return typeof v === 'string' && (FLOWER_DELIVERY_SLOTS as readonly string[]).includes(v);
}

/**
 * Doanh thu lặp lại theo tháng (MRR) của một gói: tiền hàng sau giảm mỗi kỳ × số kỳ trung bình một tháng (52/12 tuần ÷ chu kỳ).
 * Làm tròn đồng. Không gồm phí giao, không gồm điểm.
 */
export function monthlyRecurring(goodsPerCycle: number, intervalWeeks: number): number {
  if (
    !Number.isFinite(goodsPerCycle) ||
    goodsPerCycle <= 0 ||
    !Number.isInteger(intervalWeeks) ||
    intervalWeeks <= 0
  )
    return 0;
  return Math.round((goodsPerCycle * 52) / 12 / intervalWeeks);
}

/**
 * Đơn định kỳ của khách ở gian hàng chương trình, chưa huỷ (đơn đã trả hàng vẫn có: nó đã được giao, đã nhận điểm chào gói).
 * Một đơn có thể gom nhiều gói: gói chính ở `subscriptionId`, mọi gói (kể cả gói chính) ở `items[].subscriptionId`.
 */
export interface ProgramHistoryOrder {
  status: string;
  subscriptionId: string | null;
  fulfillerStorefrontId: string | null;
  items: { subscriptionId: string | null }[];
}

/**
 * Chỉ đơn đã giao thành công mới mở giảm cho kỳ sau. Đơn còn huỷ được (CONFIRMED, PACKED do khách; SHIPPING do gian hàng bấm "Giao không
 * thành công") thì chưa: đặt gói, nhận đơn 2 có giảm rồi huỷ / từ chối nhận đơn 1 thì không còn lối.
 */
export const PROGRAM_UNLOCK_STATUSES: readonly string[] = ['DELIVERED'];

/**
 * Kỳ này của gói tính thế nào (chủ chốt 18/12, U3): gói đã có đơn giao thành công thì giảm % đã chốt; chưa có thì nguyên giá,
 * và tặng Điểm Xanh chào gói khi khách chưa từng có đơn định kỳ nào ở gian hàng này (mỗi khách một lần mỗi chương trình,
 * huỷ gói đăng ký lại không nhận lần hai, đơn đầu đã trả hàng cũng tính là đã nhận). `history` đã lọc bỏ đơn huỷ.
 * `ordered`: gói đã có đơn nào chưa (thẻ gói nói "đơn đầu nguyên giá" hay "chờ đơn trước giao xong").
 */
export function programLineStage(
  history: readonly ProgramHistoryOrder[],
  subId: string,
  storefrontId: string,
  intervalWeeks: number,
): { discounted: boolean; welcomePct: number | null; ordered: boolean } {
  const ofSub = history.filter((o) => o.subscriptionId === subId || o.items.some((i) => i.subscriptionId === subId));
  const ordered = ofSub.length > 0;
  const discounted = ofSub.some((o) => PROGRAM_UNLOCK_STATUSES.includes(o.status));
  if (discounted) return { discounted, welcomePct: null, ordered };
  return {
    discounted,
    welcomePct: programWelcomeTaken(history, storefrontId) ? null : programWelcomePointsPct(intervalWeeks),
    ordered,
  };
}

/** Khách đã có đơn định kỳ (chưa huỷ) ở gian hàng này: điểm chào gói đã tặng hoặc đang chờ đơn đó giao. */
export function programWelcomeTaken(history: readonly ProgramHistoryOrder[], storefrontId: string): boolean {
  return history.some((o) => o.fulfillerStorefrontId === storefrontId);
}
