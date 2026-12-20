import { isChodeliProduct } from './food-zone';
import { FLOWER_DELIVERY_SLOTS, flowerExpressOpenAt, isFlowerProductSlug, type FlowerDeliverySlot } from './flower-zone';
import { FLOWER_LEAD_MINUTES, flowerCountdownText, flowerExpressPolicy, ZONE_PROMISE_COPY } from './zone-promise-copy';

/**
 * Luật giao hàng của hai khu Thực phẩm (Chợ Deli) và Hoa tươi (La Vie Est Belle): phần thuần dùng chung cho API, Mini App và web.
 * Chủ chốt 09/12: cả hai khu CHỈ giao TP.HCM; Thực phẩm đặt hôm nay giao ngày mai; Hoa có giao hoả tốc trong ngày. Không đọc đồng hồ, mạng, DB.
 */
/** Mã lỗi 400 khi giỏ có hàng của khu mà địa chỉ giao không thuộc TP.HCM; client dựa vào mã này để mời đổi địa chỉ. */
export const ZONE_HCM_ONLY_CODE = 'ZONE_HCM_ONLY';
export const ZONE_HCM_ONLY_LABEL = 'Chỉ giao TP.HCM';
export const FOOD_NEXT_DAY_LABEL = 'Nay đặt · Mai giao';
/** Giờ nhận đơn giao hoả tốc trong ngày của Hoa (PO chốt 09/12, giờ Việt Nam): ngoài khung này không còn suất hôm nay. */
export const FLOWER_EXPRESS_OPEN = '08:00';
export const FLOWER_EXPRESS_CLOSE = '20:00';

export type DeliveryZone = 'food' | 'flower';

export const ZONE_LABEL: Readonly<Record<DeliveryZone, string>> = { food: 'Thực phẩm Chợ Deli', flower: 'Hoa tươi La Vie Est Belle' };

/** Mã tỉnh TP.HCM trong sổ địa chỉ (cũng gặp dạng `84_VN79`). Mã hệ cũ; hệ Pancake 2 cấp dùng `HCM_PROVINCE_CODES`. */
export const HCM_PROVINCE_CODE = '79';
/** Mọi mã tỉnh TP.HCM đang gặp: `79` (hệ cũ) và `129` (Pancake 2 cấp sau sáp nhập, kiểm API thật 16/12: `84_VN129`, 168 phường/xã). */
export const HCM_PROVINCE_CODES: readonly string[] = ['79', '129'];
const HCM_PROVINCE_RE = new RegExp(`(^|\\D)(${HCM_PROVINCE_CODES.join('|')})$`);
/** Mã phường (đã chuẩn hoá hay viết tay: hoa/thường, có hoặc không gạch dưới) thuộc mã tỉnh TP.HCM: `84_VN7926740`, `84_VN129100`. */
export const isHcmWardCode = (code: string | null | undefined): boolean => new RegExp(`^84VN(${HCM_PROVINCE_CODES.join('|')})\\d+$`).test((code ?? '').trim().toUpperCase().replace(/_/g, ''));

/** Giờ chốt đơn Thực phẩm do chủ chốt 09/12 (giờ Việt Nam): đặt trước giờ này giao ngày mai, quá giờ thì cộng thêm một ngày. */
export const FOOD_CUTOFF_DEFAULT = '21:00';

/**
 * Mã tỉnh 79 sau sáp nhập 2025 còn gồm Bình Dương cũ và Bà Rịa-Vũng Tàu cũ (kể cả Côn Đảo), nơi hai khu KHÔNG giao (chủ chốt 09/12: chỉ TP.HCM cũ,
 * gồm TP. Thủ Đức). Danh mục phường không cho biết tỉnh cũ nên ranh giới do cấu hình `zones.hcm_excluded_wards` (mã phường hoặc tên phường) quyết định;
 * riêng Côn Đảo luôn bị loại vì tên không nhầm với phường nào của TP.HCM cũ.
 */
export const HCM_ALWAYS_EXCLUDED_WARD_NAMES: readonly string[] = ['con dao'];

const fold = (v: string | null | undefined): string =>
  (v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export interface HcmAddressInput {
  provinceCode?: string | null;
  province?: string | null;
  wardCode?: string | null;
  ward?: string | null;
}

/**
 * Địa chỉ thuộc khu giao của hai khu: tỉnh là TP.HCM (ưu tiên mã tỉnh, thiếu mã mới xét tên) VÀ phường không nằm trong danh sách loại
 * (`excludedWards`: mã phường chính xác, hoặc tên phường bỏ dấu; tên chỉ khớp nguyên cụm, không khớp một phần).
 */
export function isHcmAddress(a: HcmAddressInput, excludedWards: readonly string[] = []): boolean {
  const code = (a.provinceCode ?? '').trim();
  const provinceOk = code
    ? HCM_PROVINCE_RE.test(code)
    : /^(thanh pho |tp ?)?(ho chi minh|hcm|hochiminh)( city)?$/.test(fold(a.province)) || fold(a.province) === 'sai gon';
  if (!provinceOk) return false;
  const wardCode = (a.wardCode ?? '').trim();
  const wardName = fold(a.ward);
  const bare = (v: string) => v.replace(/^(phuong|p|xa|x|dac khu|thi tran|tt) /, '');
  const bareWard = bare(wardName);
  const excluded = new Set(excludedWards.map((w) => bare(fold(w))).filter(Boolean));
  // Mã phường so sau khi chuẩn hoá (hoa, bỏ gạch dưới): danh mục ghi "84_VN7926740", ví dụ viết tay hay gặp "84_VN79_26740".
  const canonCode = (v: string) => v.trim().toUpperCase().replace(/_/g, '');
  if (wardCode && excludedWards.some((w) => /^84_?VN/i.test(w.trim()) && canonCode(w) === canonCode(wardCode))) return false;
  if (bareWard && excluded.has(bareWard)) return false;
  return !HCM_ALWAYS_EXCLUDED_WARD_NAMES.some((n) => wardName === n || bareWard === n || wardName.endsWith(` ${n}`));
}

/** Khu của một dòng giỏ theo cờ máy chủ gắn (dòng hoa theo gian hàng thật, dòng thực phẩm theo SKU Chợ Deli); null = hàng thường giao toàn quốc. */
export function zoneOfLine(line: { flowerLine?: boolean; foodLine?: boolean }): DeliveryZone | null {
  if (line.flowerLine) return 'flower';
  if (line.foodLine) return 'food';
  return null;
}

/** Các khu có hàng trong giỏ, theo thứ tự cố định (food rồi flower). */
export function zonesInCart(lines: readonly { flowerLine?: boolean; foodLine?: boolean }[]): DeliveryZone[] {
  const set = new Set<DeliveryZone>();
  for (const l of lines) {
    const z = zoneOfLine(l);
    if (z) set.add(z);
  }
  return (['food', 'flower'] as const).filter((z) => set.has(z));
}

/** Lời báo khi giao ngoài TP.HCM: nói rõ khu nào, và cách gỡ (đổi địa chỉ HCM, hoặc bỏ hàng khu đó, mua Gia dụng Xanh giao toàn quốc). */
export function zoneHcmOnlyMessage(zones: readonly DeliveryZone[]): string {
  const names = zones.map((z) => ZONE_LABEL[z]).join(' và ');
  return `${names} chỉ giao trong TP.HCM, chưa giao tới Bình Dương, Bà Rịa - Vũng Tàu và Côn Đảo. Bạn chọn địa chỉ khác ở TP.HCM, hoặc đặt riêng hàng Gia dụng để giao toàn quốc nhé.`;
}

/**
 * Một dòng phạm vi giao cho sổ địa chỉ, chỉ cho khu đang bật công khai (khu tắt thì `zones` rỗng, không lộ tên khu). Nói đúng ranh giới đã chốt
 * (TP.HCM theo địa giới cũ, gồm TP. Thủ Đức), không kể thêm quận, huyện nào khác.
 */
export function zoneScopeNote(zones: readonly DeliveryZone[]): string | null {
  if (zones.length === 0) return null;
  return `${zones.map((z) => ZONE_LABEL[z]).join(' và ')} chỉ giao TP.HCM (địa giới cũ, gồm TP. Thủ Đức).`;
}

/**
 * Dòng chữ lịch giao cho khách theo khu có trong giỏ. Thực phẩm: đặt trước giờ chốt thì giao ngày mai, quá giờ chốt thì nói rõ giao ngày kia.
 * Hoa: giao hoả tốc trong ngày hoặc chọn ngày giờ. `cutoff` HH:MM giờ Việt Nam; `nowHour`/`nowMinute` là giờ Việt Nam hiện tại.
 */
export function zoneDeliveryNotes(zones: readonly DeliveryZone[], opts: { cutoff?: string | null; vnMinutes?: number; now?: Date } = {}): string[] {
  const notes: string[] = [];
  if (zones.length > 0) notes.push(ZONE_HCM_ONLY_LABEL);
  if (zones.includes('food') && opts.now) {
    notes.push(`Thực phẩm: ${foodCutoffCountdown(opts.now, opts.cutoff).text}`);
  } else if (zones.includes('food')) {
    const cutoff = /^\d{2}:\d{2}$/.test(opts.cutoff ?? '') ? (opts.cutoff as string) : FOOD_CUTOFF_DEFAULT;
    const [h, m] = cutoff.split(':').map(Number) as [number, number];
    const past = typeof opts.vnMinutes === 'number' && opts.vnMinutes >= h * 60 + m;
    notes.push(past ? `Thực phẩm: đã quá giờ chốt ${cutoff}, giao ngày kia` : `Thực phẩm: ${FOOD_NEXT_DAY_LABEL} (trước ${cutoff})`);
  }
  if (zones.includes('flower') && opts.now) {
    const c = flowerExpressCountdown(opts.now);
    notes.push(c.open ? `Hoa tươi: ${c.text}` : 'Hoa tươi: hôm nay đã hết khung hoả tốc, chọn ngày, giờ tặng');
  } else if (zones.includes('flower')) {
    const window = `${FLOWER_EXPRESS_OPEN}–${FLOWER_EXPRESS_CLOSE}`;
    // Chỉ hứa hoả tốc khi biết giờ và hôm nay còn khung kịp; HTML máy chủ (chưa biết giờ) không đoán.
    const express = typeof opts.vnMinutes === 'number' ? flowerExpressOpenAt(opts.vnMinutes) : null;
    notes.push(
      express === null
        ? `Hoa tươi: ${ZONE_PROMISE_COPY.flowerPick} (${window})`
        : express
          ? `Hoa tươi: ${flowerExpressPolicy('short')} (${window}), hoặc chọn ngày, giờ tặng`
          : `Hoa tươi: hôm nay đã hết khung hoả tốc, chọn ngày, giờ tặng`,
    );
  }
  return notes;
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
 * Ngày giao của đơn Thực phẩm (chủ chốt 09/12): đặt trước giờ chốt hôm nay thì giao NGÀY MAI (D+1), từ giờ chốt trở đi thì giao ngày kia. Máy chủ tính lúc đặt đơn
 * (không tin ngày khách gửi). Chưa tính Chủ nhật hay ngày lễ: chủ chưa chốt. `cutoff` sai khuôn thì dùng 21:00.
 */
export function foodDeliveryFor(now: Date, cutoff?: string | null): FoodDelivery {
  const cut = /^([01]\d|2[0-3]):[0-5]\d$/.test(cutoff ?? '') ? (cutoff as string) : FOOD_CUTOFF_DEFAULT;
  const [h, m] = cut.split(':').map(Number) as [number, number];
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  const afterCutoff = vn.getUTCHours() * 60 + vn.getUTCMinutes() >= h * 60 + m;
  const day = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate() + (afterCutoff ? 2 : 1)));
  return { date: day.toISOString().slice(0, 10), cutoff: cut, afterCutoff };
}

/**
 * Khu của một SẢN PHẨM để vẽ nhãn "Chỉ giao TP.HCM" trên thẻ và trang chi tiết (hoa theo slug `lveb-`, thực phẩm theo thương hiệu Chodeli hoặc SKU CDL-).
 * Chỉ là gợi ý hiển thị: máy chủ mới quyết định theo gian hàng thật khi tính giá và đặt đơn.
 */
export function productZoneFlags(p: { slug: string; brand?: string | null; skus?: readonly (string | null | undefined)[] }): { flowerLine?: boolean; foodLine?: boolean } {
  return {
    ...(isFlowerProductSlug(p.slug) ? { flowerLine: true } : {}),
    // Hàng gian hàng thử nghiệm Chợ Deli mang slug `cdl-` (script pilot) và thương hiệu "Chợ Deli" (có dấu cách, không khớp CHODELI_BRAND): thẻ không có SKU nên nhận theo slug.
    ...(isChodeliProduct({ brand: p.brand }) || /^cdl-./i.test(p.slug) || (p.skus ?? []).some((sku) => isChodeliProduct({ sku })) ? { foodLine: true } : {}),
  };
}

export interface FoodCountdown {
  /** Còn trước giờ chốt hôm nay (giờ Việt Nam). */
  open: boolean;
  /** Phút còn lại tới giờ chốt (0 khi đã chốt). */
  minutesLeft: number;
  cutoff: string;
  /** Ngày giao dự kiến cho đơn đặt NGAY BÂY GIỜ (YYYY-MM-DD): mai nếu còn trước giờ chốt, ngày kia nếu đã quá. */
  date: string;
  /** Câu hiển thị sẵn cho khách. */
  text: string;
}

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** 135 → "2h15p", 45 → "45 phút". */
export const formatMinutesLeft = (m: number): string => (m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}p` : `${m} phút`);

/**
 * Đếm ngược tới giờ chốt Thực phẩm theo GIỜ VIỆT NAM (UTC+7, không có giờ mùa hè), không phụ thuộc múi giờ máy khách. Quá giờ chốt thì tự chuyển sang ngày kia (D+2).
 * Phút làm tròn LÊN (còn 1 giây vẫn nói "1 phút") để không nói "0 phút" khi còn đặt được.
 */
export function foodCutoffCountdown(now: Date, cutoff?: string | null): FoodCountdown {
  const d = foodDeliveryFor(now, cutoff);
  const [h, m] = d.cutoff.split(':').map(Number) as [number, number];
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  const secondsIntoDay = vn.getUTCHours() * 3600 + vn.getUTCMinutes() * 60 + vn.getUTCSeconds();
  const secondsLeft = h * 3600 + m * 60 - secondsIntoDay;
  const open = !d.afterCutoff && secondsLeft > 0;
  const minutesLeft = open ? Math.ceil(secondsLeft / 60) : 0;
  const text = open
    ? `Đặt trong ${formatMinutesLeft(minutesLeft)} nữa để giao ngày mai (${ddmm(d.date)}) · chốt ${d.cutoff}`
    : `Đã quá giờ chốt ${d.cutoff} · đơn đặt bây giờ giao ngày kia (${ddmm(d.date)})`;
  return { open, minutesLeft, cutoff: d.cutoff, date: d.date, text };
}

export interface FlowerExpressCountdown {
  /** Hôm nay còn khung hoả tốc nhận đơn đặt ngay bây giờ (giờ Việt Nam). */
  open: boolean;
  /** Phút còn lại để đặt kịp khung `slot`, làm tròn lên (0 khi hết khung). */
  minutesLeft: number;
  slot: FlowerDeliverySlot | null;
  /** Giờ bắt đầu khung, HH:MM. */
  slotStart: string | null;
  text: string | null;
}

const FLOWER_CLOSED: FlowerExpressCountdown = { open: false, minutesLeft: 0, slot: null, slotStart: null, text: null };

/**
 * Đếm ngược giao Hoa hoả tốc trong ngày: khung sớm nhất máy chủ còn nhận và số phút còn lại để đặt kịp. Dùng đúng luật của `flowerSlotAvailable`
 * (máy chủ nhận khung khi phút hiện tại ≤ giờ bắt đầu − FLOWER_LEAD_MINUTES), nên hạn đặt là hết phút đó. `now` nên là giờ máy chủ đã đồng bộ.
 */
export function flowerExpressCountdown(now: Date): FlowerExpressCountdown {
  const vn = new Date(now.getTime() + 7 * 3_600_000);
  const secondsIntoDay = vn.getUTCHours() * 3600 + vn.getUTCMinutes() * 60 + vn.getUTCSeconds();
  const minuteOfDay = Math.floor(secondsIntoDay / 60);
  for (const slot of FLOWER_DELIVERY_SLOTS) {
    const start = slot.slice(0, 5);
    const [h, m] = start.split(':').map(Number) as [number, number];
    const lastOrderMinute = h * 60 + m - FLOWER_LEAD_MINUTES;
    if (minuteOfDay > lastOrderMinute) continue;
    const minutesLeft = Math.max(1, Math.ceil(((lastOrderMinute + 1) * 60 - secondsIntoDay) / 60));
    return { open: true, minutesLeft, slot, slotStart: start, text: flowerCountdownText(formatMinutesLeft(minutesLeft), start) };
  }
  return FLOWER_CLOSED;
}
