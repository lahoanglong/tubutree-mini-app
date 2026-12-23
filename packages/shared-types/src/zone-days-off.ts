/**
 * Ngày nghỉ giao của hai khu Thực phẩm (Chợ Deli) và Hoa (La Vie Est Belle), và ngày giao Thực phẩm. Phần thuần dùng chung cho API, Mini App và web:
 * mọi nơi nói hay lưu ngày giao đi qua đây để trang món, giỏ, thanh toán và đơn ra cùng một ngày. Không import gì để Trang chủ web không kéo theo khu Hoa.
 */

/** Khoá cấu hình `{"food": {"dates": ["YYYY-MM-DD"], "weekdays": [0..6]}, "flower": {…}}`; mặc định rỗng = giao mọi ngày. */
export const ZONE_DAYS_OFF_KEY = 'shipping.zone_days_off';
export const ZONE_DAYS_OFF_MAX_DATES = 60;

export interface DaysOff {
  /** Ngày nghỉ YYYY-MM-DD (giờ Việt Nam). */
  dates: readonly string[];
  /** Thứ nghỉ hằng tuần: 0 = Chủ nhật … 6 = Thứ Bảy. */
  weekdays: readonly number[];
}
/** Khu không có ngày nghỉ thì không có khoá. */
export interface ZoneDaysOff {
  food?: DaysOff;
  flower?: DaysOff;
}

/** Giờ chốt đơn Thực phẩm do chủ chốt 09/12 (giờ Việt Nam): đặt trước giờ này giao ngày mai, quá giờ thì cộng thêm một ngày. */
export const FOOD_CUTOFF_DEFAULT = '21:00';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Chuỗi nghỉ dài nhất còn hữu hạn: 6 thứ nghỉ và 60 ngày lẻ phủ hết thứ còn lại là 61 tuần. */
const MAX_SKIP = 7 * (ZONE_DAYS_OFF_MAX_DATES + 1);

export function isCalendarDate(v: unknown): v is string {
  if (typeof v !== 'string' || !DATE.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
}
export const isWeekday = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 6;

/** Đọc cấu hình đã lưu. Phần tử sai thì bỏ riêng phần tử đó; cả bảy thứ đều nghỉ thì bỏ phần thứ (khu không bao giờ giao là cấu hình hỏng). */
export function parseZoneDaysOff(raw: unknown): ZoneDaysOff {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const one = (v: unknown): DaysOff | null => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const o = v as Record<string, unknown>;
    const dates = Array.isArray(o.dates) ? [...new Set(o.dates.filter(isCalendarDate))].sort().slice(-ZONE_DAYS_OFF_MAX_DATES) : [];
    const days = Array.isArray(o.weekdays) ? [...new Set(o.weekdays.filter(isWeekday))].sort((a, b) => a - b) : [];
    const weekdays = days.length === 7 ? [] : days;
    return dates.length + weekdays.length > 0 ? { dates, weekdays } : null;
  };
  const r = raw as Record<string, unknown>;
  const food = one(r.food);
  const flower = one(r.flower);
  return { ...(food ? { food } : {}), ...(flower ? { flower } : {}) };
}

export const hasDaysOff = (off: DaysOff | null | undefined): off is DaysOff => !!off && off.dates.length + off.weekdays.length > 0;

/** `ymd` (YYYY-MM-DD) là ngày nghỉ giao. */
export const isDayOff = (ymd: string, off: DaysOff | null | undefined): boolean =>
  hasDaysOff(off) && (off.dates.includes(ymd) || off.weekdays.includes(new Date(`${ymd}T00:00:00Z`).getUTCDay()));

export const addCalendarDays = (ymd: string, n: number): string => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Ngày giao được đầu tiên từ `ymd` trở đi. Không tìm thấy (mọi ngày đều nghỉ) thì trả `ymd`. */
export function nextOpenDay(ymd: string, off: DaysOff | null | undefined): string {
  let day = ymd;
  for (let i = 0; i <= MAX_SKIP; i++) {
    if (!isDayOff(day, off)) return day;
    day = addCalendarDays(day, 1);
  }
  return ymd;
}

export interface FoodDelivery {
  /** Ngày giao dự kiến, YYYY-MM-DD theo giờ Việt Nam. */
  date: string;
  /** Giờ chốt đã áp (HH:MM). */
  cutoff: string;
  /** Đặt sau giờ chốt: ngày giao lùi thêm một ngày so với "mai". */
  afterCutoff: boolean;
}

/**
 * Ngày giao của đơn Thực phẩm (chủ chốt 09/12): đặt trước giờ chốt hôm nay thì giao NGÀY MAI (D+1), từ giờ chốt trở đi thì giao ngày kia, rồi nhảy qua
 * ngày nghỉ của khu (`off`). Máy chủ tính lúc đặt đơn (không tin ngày khách gửi). `cutoff` sai khuôn thì dùng 21:00.
 */
export function foodDeliveryFor(now: Date, cutoff?: string | null, off?: DaysOff | null): FoodDelivery {
  const cut = /^([01]\d|2[0-3]):[0-5]\d$/.test(cutoff ?? '') ? (cutoff as string) : FOOD_CUTOFF_DEFAULT;
  const [h, m] = cut.split(':').map(Number) as [number, number];
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  const afterCutoff = vn.getUTCHours() * 60 + vn.getUTCMinutes() >= h * 60 + m;
  const base = addCalendarDays(vn.toISOString().slice(0, 10), afterCutoff ? 2 : 1);
  return { date: nextOpenDay(base, off), cutoff: cut, afterCutoff };
}

/** "2027-01-02" → "02/01". */
export const dayMonth = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * Ngày giao của đơn đặt lúc `now` khi ngày nghỉ làm câu "mai giao" sai: trả "dd/mm" để thay câu đó. Gồm cả lúc quá giờ chốt mà ngày mai nghỉ: ngày giao
 * vẫn là ngày kia như thường, nhưng câu chung "nay đặt, mai giao" trỏ vào đúng ngày nghỉ. Ngày nghỉ không đụng tới đơn này thì null.
 */
export function foodShiftedDay(now: Date, cutoff?: string | null, off?: DaysOff | null): string | null {
  if (!hasDaysOff(off)) return null;
  const { date } = foodDeliveryFor(now, cutoff, off);
  const tomorrow = addCalendarDays(new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10), 1);
  return isDayOff(tomorrow, off) || date !== foodDeliveryFor(now, cutoff).date ? dayMonth(date) : null;
}
