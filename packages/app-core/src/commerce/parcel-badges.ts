import {
  FLOWER_EXPRESS_CLOSE,
  FLOWER_EXPRESS_OPEN,
  foodDeliveryFor,
  zonesInCart,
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
  foodNextDay: 'Mai giao · chốt {cutoff}',
  foodLater: 'Giao ngày {date}',
  flowerExpress: 'Hoả tốc 2–4 giờ',
  flowerPick: 'Chọn giờ giao',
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
  flowerExpress: 16,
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
}

export interface ParcelContext {
  /** Giỏ có kiện của khu Thực phẩm/Hoa: kiện Tubu Tree mới cần badge "Giao toàn quốc". */
  cartHasZone: boolean;
  /** Giờ hiện tại; thiếu (lượt dựng đầu ở máy chủ) thì không nói ngày, chỉ nói "Mai giao" theo giờ chốt. */
  now?: Date | null;
  /** Giờ chốt Thực phẩm HH:MM (cấu hình công khai `zoneCutoff`). */
  cutoff?: string | null;
  /** Khu Thực phẩm đang bật công khai (Mini App: `foodZone`); false thì kiện thực phẩm bỏ badge ngày giao, vẫn giữ "Chỉ TP.HCM". Mặc định bật. */
  foodOn?: boolean;
}

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return h * 60 + m;
};
const vnMinutes = (now: Date) => {
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  return vn.getUTCHours() * 60 + vn.getUTCMinutes();
};

function foodBadge(ctx: ParcelContext): ParcelBadge {
  const d = foodDeliveryFor(ctx.now ?? new Date(0), ctx.cutoff);
  // Không có giờ thật: nói theo giờ chốt (đúng với mọi lúc trước giờ chốt), không đoán ngày.
  const text =
    ctx.now && d.afterCutoff
      ? parcelCopy('foodLater', { date: dm(d.date) })
      : parcelCopy('foodNextDay', { cutoff: d.cutoff });
  return { key: 'food', text, tone: 'success' };
}

function flowerBadge(now: Date | null | undefined): ParcelBadge {
  const m = now ? vnMinutes(now) : null;
  const outside =
    m !== null && (m < minutes(FLOWER_EXPRESS_OPEN) || m >= minutes(FLOWER_EXPRESS_CLOSE));
  return {
    key: 'flower',
    text: parcelCopy(outside ? 'flowerPick' : 'flowerExpress'),
    tone: 'success',
  };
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
  if (zones.includes('food') && ctx.foodOn !== false) badges.push(foodBadge(ctx));
  if (zones.includes('flower')) badges.push(flowerBadge(ctx.now));
  badges.push({ key: 'hcm', text: parcelCopy('hcmOnly'), tone: 'neutral' });
  return { name, blocked: false, badges };
}

/** Dòng tóm tắt cạnh "Chọn tất cả"/"Sản phẩm (n)": chỉ khi đơn tách từ hai kiện trở lên. */
export function parcelSummary(parcels: number): string | null {
  return parcels > 1 ? parcelCopy('summary', { n: parcels }) : null;
}

/** Có cần vẽ đầu kiện cho nhóm này không: nhiều kiện, kiện không phải Tubu, hoặc kiện có hàng khu (badge lịch giao). */
export function parcelHeadShown(groups: number, f: ParcelFulfiller, view: ParcelHeadView): boolean {
  return groups > 1 || f.kind !== 'TUBU' || view.badges.length > 0;
}
