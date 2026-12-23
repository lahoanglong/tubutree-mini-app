import {
  dayMonth,
  flowerPromise,
  foodDeliveryFor,
  foodScheduleOf,
  foodShiftedDay,
  ZONE_PROMISE_COPY,
  zonesInCart,
  type ZoneDaysOff,
} from '@tubutree/shared-types';
import { fillTemplate } from '../copy-template';

/**
 * Đầu mỗi kiện ở Giỏ và Thanh toán (Mini App và web dùng chung, THUẦN): tên nơi giao và tối đa hai badge một dòng, thay cho câu giải thích tách đơn
 * và hộp "Lịch giao hàng" nhiều dòng. Thực phẩm (Chợ Deli) nói ngày giao theo giờ chốt, Hoa nói hoả tốc hay phải chọn giờ, hai khu đều có
 * "Chỉ TP.HCM"; kiện Tubu Tree nói "Giao toàn quốc" chỉ khi giỏ có kiện khu (để phân biệt), còn lại không cần badge.
 *
 * Chữ riêng của module (như `cart-progress.ts`): chỉ Giỏ và Thanh toán nạp, không vào gói khởi động của Trang chủ.
 */
export const PARCEL_COPY = {
  tubu: 'Tubu Tree',
  nationwide: 'Giao toàn quốc',
  hcmOnly: 'Chỉ TP.HCM',
  foodNextDay: ZONE_PROMISE_COPY.foodShort,
  foodLater: 'Giao ngày {date}',
  foodPreorder: 'Đặt trước · báo ngày sau',
  flowerPick: ZONE_PROMISE_COPY.flowerPick,
  summary: '{n} kiện giao riêng',
  paused: '{name} tạm nghỉ',
  closed: '{name} ngừng bán',
  unavailable: 'Không giao được',
} as const;

export type ParcelCopyKey = keyof typeof PARCEL_COPY;

/** Trần độ dài sau khi điền: tên + hai badge phải nằm một dòng ở 375px; 320px được xuống tối đa hai dòng. */
export const PARCEL_COPY_MAX: Record<ParcelCopyKey, number> = {
  tubu: 12,
  nationwide: 16,
  hcmOnly: 12,
  foodNextDay: 24,
  foodLater: 18,
  foodPreorder: 24,
  flowerPick: 14,
  summary: 20,
  paused: 40,
  closed: 40,
  unavailable: 16,
};

export function parcelCopy(key: ParcelCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(PARCEL_COPY[key], vars, key);
}

export type ParcelBadgeTone = 'success' | 'neutral';

export interface ParcelBadge {
  /** Khoá ổn định cho React và test. */
  key: 'nationwide' | 'food' | 'flower' | 'hcm';
  text: string;
  tone: ParcelBadgeTone;
}

export interface ParcelHeadView {
  /** Tên nơi giao, ngắn (không còn đuôi "… giao"). */
  name: string;
  /** Kiện không giao được (gian hàng nghỉ/ngừng bán): tên đọc như lời báo, màu cảnh báo. */
  blocked: boolean;
  badges: ParcelBadge[];
}

export type ParcelFulfiller =
  | { kind: 'TUBU'; name?: string | null }
  | { kind: 'MERCHANT'; name: string }
  | { kind: 'UNAVAILABLE'; name?: string | null; reason?: string | null };

export interface ParcelZoneLine {
  foodLine?: boolean;
  flowerLine?: boolean;
  /** Món đặt trước (Mua hộ Chợ Deli): không theo giờ chốt, chưa có ngày giao để hứa. */
  preorderLine?: boolean;
}

export interface ParcelContext {
  /** Giỏ có kiện của khu Thực phẩm/Hoa: kiện Tubu Tree mới cần badge "Giao toàn quốc". */
  cartHasZone: boolean;
  /** Giờ hiện tại; thiếu (lượt dựng đầu ở máy chủ) thì không nói ngày, chỉ nói "Mai giao" theo giờ chốt. */
  now?: Date | null;
  /** Giờ chốt Thực phẩm HH:MM (cấu hình công khai `zoneCutoff`). */
  cutoff?: string | null;
  /** Ngày nghỉ giao của từng khu (cấu hình công khai `zoneDaysOff`). */
  daysOff?: ZoneDaysOff | null;
  /** Khu Thực phẩm đang bật công khai (Mini App: `foodZone`); false thì kiện thực phẩm bỏ badge ngày giao, vẫn giữ "Chỉ TP.HCM". Mặc định bật. */
  foodOn?: boolean;
}

function foodBadge(ctx: Pick<ParcelContext, 'now' | 'cutoff' | 'daysOff'>): ParcelBadge | null {
  const off = ctx.daysOff?.food;
  // Khu có ngày nghỉ mà chưa biết giờ: "Mai giao" có thể sai, chờ có giờ rồi mới nói ngày.
  if (!ctx.now && off) return null;
  const d = foodDeliveryFor(ctx.now ?? new Date(0), ctx.cutoff, off);
  // Không có giờ thật: nói theo giờ chốt (đúng với mọi lúc trước giờ chốt), không đoán ngày.
  const text =
    ctx.now && (d.afterCutoff || foodShiftedDay(ctx.now, ctx.cutoff, off))
      ? parcelCopy('foodLater', { date: dayMonth(d.date) })
      : parcelCopy('foodNextDay', { cutoff: d.cutoff });
  return { key: 'food', text, tone: 'success' };
}

// Chưa biết giờ (lượt dựng đầu ở máy chủ), hôm nay nghỉ hay hết khung kịp: không hứa hoả tốc.
function flowerBadge(ctx: ParcelContext): ParcelBadge {
  return { key: 'flower', text: flowerPromise('short', ctx.now, ctx.daysOff?.flower), tone: 'success' };
}

/** Đầu một kiện: tên + badge lịch giao theo khu của các dòng trong kiện. */
export function parcelHeadView(
  f: ParcelFulfiller,
  lines: readonly ParcelZoneLine[],
  ctx: ParcelContext,
): ParcelHeadView {
  if (f.kind === 'UNAVAILABLE') {
    const name =
      f.reason === 'STORE_PAUSED' && f.name
        ? parcelCopy('paused', { name: f.name })
        : f.reason === 'STORE_CLOSED' && f.name
          ? parcelCopy('closed', { name: f.name })
          : parcelCopy('unavailable');
    return { name, blocked: true, badges: [] };
  }
  const name = f.kind === 'TUBU' ? parcelCopy('tubu') : f.name;
  const zones = zonesInCart(lines);
  if (zones.length === 0) {
    return {
      name,
      blocked: false,
      badges:
        f.kind === 'TUBU' && ctx.cartHasZone
          ? [{ key: 'nationwide', text: parcelCopy('nationwide'), tone: 'neutral' }]
          : [],
    };
  }
  const badges: ParcelBadge[] = [];
  // Cờ khu Thực phẩm tắt (hay cấu hình chưa về) chỉ bỏ ngày giao; dòng Thực phẩm vẫn chỉ giao TP.HCM (máy chủ chặn đơn ngoài TP.HCM theo dòng).
  // Kiện lẫn hàng tươi và món đặt trước không có một ngày chung: từng dòng tự nói (`parcelLineNote`).
  const schedule = foodScheduleOf(lines);
  if (schedule === 'preorder')
    badges.push({ key: 'food', text: parcelCopy('foodPreorder'), tone: 'neutral' });
  const food = schedule === 'next_day' && ctx.foodOn !== false ? foodBadge(ctx) : null;
  if (food) badges.push(food);
  if (zones.includes('flower')) badges.push(flowerBadge(ctx));
  badges.push({ key: 'hcm', text: parcelCopy('hcmOnly'), tone: 'neutral' });
  return { name, blocked: false, badges };
}

/** Lịch giao của một dòng, chỉ khi kiện lẫn hàng tươi và món đặt trước; kiện một loại đã có badge ở đầu kiện nên trả null. */
export function parcelLineNote(
  line: ParcelZoneLine,
  lines: readonly ParcelZoneLine[],
  ctx: Pick<ParcelContext, 'now' | 'cutoff' | 'daysOff' | 'foodOn'>,
): string | null {
  if (!line.foodLine || foodScheduleOf(lines) !== 'mixed') return null;
  if (line.preorderLine) return parcelCopy('foodPreorder');
  return ctx.foodOn === false ? null : (foodBadge(ctx)?.text ?? null);
}

/** Dòng tóm tắt cạnh "Chọn tất cả"/"Sản phẩm (n)": chỉ khi đơn tách từ hai kiện trở lên. */
export function parcelSummary(parcels: number): string | null {
  return parcels > 1 ? parcelCopy('summary', { n: parcels }) : null;
}

/** Có cần vẽ đầu kiện cho nhóm này không: nhiều kiện, kiện không phải Tubu, hoặc kiện có hàng khu (badge lịch giao). */
export function parcelHeadShown(groups: number, f: ParcelFulfiller, view: ParcelHeadView): boolean {
  return groups > 1 || f.kind !== 'TUBU' || view.badges.length > 0;
}
