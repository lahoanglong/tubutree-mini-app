import {
  FLOWER_EXPRESS_CLOSE,
  FLOWER_EXPRESS_OPEN,
  FLOWER_LEAD_HOURS,
  FOOD_CUTOFF_DEFAULT,
  foodShiftedDay,
  isPreorderVariations,
  parseQuickSpecs,
  productZoneFlags,
  ZONE_PROMISE_COPY,
  type FoodStorageKind,
  type QuickSpecs,
  type ZoneDaysOff,
} from '@tubutree/shared-types';
import { fillTemplate } from '../copy-template';
import { chodeliNonFoodKind } from './chodeli-goods';
import type { PdpOriginView } from './pdp-origin';

/**
 * Khối "Chi tiết sản phẩm" mở sẵn của trang sản phẩm (Mini App và web, THUẦN): một huy hiệu cam kết theo vùng, lưới thông số nhanh hai cột
 * và cờ "mô tả dài" để gập bớt mô tả có nút Xem thêm/Thu gọn. Một vỏ, một hàm cho mọi sản phẩm; không có khối "Thông số nhanh" riêng.
 * Chỉ đọc dữ liệu đã có, không bịa: ô nào không có nguồn thì không có ô.
 *
 * Nguồn của lưới:
 * - Thực phẩm Chợ Deli và Hoa La Vie Est Belle có `quickSpecs` đúng khu (cột JSONB đã kiểm dạng bằng `parseQuickSpecs`): dùng số liệu cấu trúc.
 *   Thực phẩm: Đến từ, Quy cách, Bảo quản, Hạn dùng, Gợi ý món. Hoa: Hoa chính, Hoa phụ, Tông màu, Kích thước, Dịp tặng, Ý nghĩa, Giữ hoa tươi.
 * - Còn lại (hàng Tubu, hoặc Thực phẩm/Hoa chưa nhập số liệu): đoán từ dữ liệu sẵn có. Đến từ là dòng Đến từ của `pdpOriginView`; Quy cách là tên
 *   các phân loại thật (tối đa 3); Bảo quản là câu đầu chủ hàng viết trong mô tả; Hạn dùng "In trên bao bì" chỉ khi có khối nguồn gốc, không cho Hoa.
 * - Ô cuối là Khung giao, chữ lấy từ `zone-promise-copy` (một nguồn cho cả app): Thực phẩm nay đặt mai giao, Hoa hoả tốc theo khung giờ, cả hai
 *   chỉ TP.HCM; hàng Tubu giao toàn quốc; hàng gian hàng tự giao không có ô. Món Mua hộ đặt trước bỏ ô giao và huy hiệu "Nay đặt, mai giao"
 *   vì nhãn Mua hộ dưới ảnh đã nói lịch thật. Tẩy rửa, vật dụng, đồ uống trong gian Chợ Deli (`chodeliNonFoodKind`) giữ ô giao, không có huy
 *   hiệu "Thực phẩm tươi".
 * Nhãn ô là "Đến từ" chứ không "Xuất xứ": bộ chặn tuyên bố coi "xuất xứ" là điều cần giấy tờ (xem `pdp-origin.ts`).
 * Hoa không có ô "Duyệt ảnh": huy hiệu cam kết của Hoa đã nói điều đó, một lời hứa không nói hai lần trên một màn.
 */
export const PDP_SPECS_COPY = {
  origin: 'Đến từ',
  pack: 'Quy cách',
  storage: 'Bảo quản',
  storageCold: 'Ngăn mát tủ lạnh',
  storageCool: 'Nơi thoáng mát',
  storageFrozen: 'Ngăn đá',
  storageDry: 'Nơi khô ráo',
  lot: 'Hạn dùng',
  lotValue: 'In trên bao bì',
  dishes: 'Gợi ý món',
  mainFlowers: 'Hoa chính',
  accentFlowers: 'Hoa phụ',
  tones: 'Tông màu',
  size: 'Kích thước',
  occasions: 'Dịp tặng',
  meaning: 'Ý nghĩa',
  care: 'Giữ hoa tươi',
  delivery: 'Khung giao',
  deliveryFood: ZONE_PROMISE_COPY.foodLong,
  deliveryFlower: ZONE_PROMISE_COPY.flowerLong,
  deliveryFoodWhen: 'Nay đặt trước {cutoff}, mai giao',
  deliveryFoodOn: 'Giao ngày {date} · TP.HCM',
  deliveryFoodOnWhen: 'Giao ngày {date}',
  deliveryFlowerWhen: 'Hoả tốc từ {lead} giờ, {open}–{close}',
  deliveryTubu: 'Giao toàn quốc',
  promiseGreen: 'Sống xanh · Hàng chọn lọc, nguồn gốc rõ ràng',
  promiseFood: 'Thực phẩm tươi · Nay đặt, mai giao',
  promiseFoodOn: 'Thực phẩm tươi · Giao ngày {date}',
  promiseFlower: 'Hoa tươi · Có thể xem ảnh bó hoa thật trước khi giao',
  specsAria: 'Thông số nhanh',
  usage: 'Cách dùng',
  more: 'Xem thêm',
  less: 'Thu gọn',
} as const;

export type PdpSpecsCopyKey = keyof typeof PDP_SPECS_COPY;

/** Ngân sách độ dài sau khi điền mẫu ("21:00", "08:00", 2): nhãn ô không xuống dòng ở 360px, huy hiệu một dòng ở 360px. */
export const PDP_SPECS_COPY_MAX: Record<PdpSpecsCopyKey, number> = {
  origin: 10,
  pack: 10,
  storage: 10,
  storageCold: 20,
  storageCool: 20,
  storageFrozen: 20,
  storageDry: 20,
  lot: 10,
  lotValue: 16,
  dishes: 12,
  mainFlowers: 12,
  accentFlowers: 12,
  tones: 12,
  size: 12,
  occasions: 12,
  meaning: 12,
  care: 12,
  delivery: 12,
  deliveryFood: 44,
  deliveryFlower: 40,
  deliveryFoodWhen: 36,
  deliveryFoodOn: 28,
  deliveryFoodOnWhen: 18,
  deliveryFlowerWhen: 32,
  deliveryTubu: 16,
  promiseGreen: 48,
  promiseFood: 36,
  promiseFoodOn: 36,
  promiseFlower: 52,
  specsAria: 16,
  usage: 10,
  more: 10,
  less: 10,
};

export function pdpSpecsCopy(key: PdpSpecsCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(PDP_SPECS_COPY[key], vars, key);
}

export type PdpSpecKey =
  | 'origin'
  | 'pack'
  | 'storage'
  | 'lot'
  | 'dishes'
  | 'mainFlowers'
  | 'accentFlowers'
  | 'tones'
  | 'size'
  | 'occasions'
  | 'meaning'
  | 'care'
  | 'delivery';
export interface PdpSpecCell {
  key: PdpSpecKey;
  label: string;
  value: string;
  /** Giá trị dài (câu): chiếm cả hàng của lưới hai cột thay vì một ô. */
  wide: boolean;
}
export type PdpPromiseTone = 'green' | 'food' | 'flower';
export interface PdpPromise {
  tone: PdpPromiseTone;
  text: string;
}

export interface PdpQuickSpecsInput {
  product: {
    slug: string;
    brand?: string | null;
    name: string;
    variations: readonly { sku?: string | null; name?: string | null }[];
    /** Thông số cấu trúc Thực phẩm/Hoa (`products.quickSpecs`); đọc lại qua `parseQuickSpecs` vì API cũ hay bản ghi tay có thể sai dạng. */
    quickSpecs?: unknown;
  };
  originView: PdpOriginView | null;
  /** `fulfiller.kind`; thiếu (API cũ) coi như hàng Tubu. */
  fulfillerKind: string | null | undefined;
  /** Giờ chốt Thực phẩm từ cấu hình công khai (`zoneCutoff`); thiếu hay sai dạng thì giờ mặc định. */
  foodCutoff?: string | null;
  /** Ngày nghỉ giao (cấu hình công khai `zoneDaysOff`) và giờ hiện tại: ngày giao bị dời thì trang nói đúng ngày thay cho "mai giao". */
  daysOff?: ZoneDaysOff | null;
  now?: Date | null;
  /**
   * Trang đang hiện khối lịch giao có dòng "Chỉ giao TP.HCM" (`ZoneDeliveryNotes`): ô Khung giao bỏ "· TP.HCM" để màn chỉ nói phạm vi giao một lần.
   * Thiếu hay false (khu tắt nên không có lịch giao) thì ô giữ "· TP.HCM", kẻo khách không thấy phạm vi giao ở đâu cả.
   */
  hcmNoteShown?: boolean;
}

export interface PdpQuickSpecsView {
  promise: PdpPromise | null;
  specs: PdpSpecCell[];
  /** Câu Cách dùng chủ hàng đã viết (tối đa 3), vẽ mở sẵn dưới lưới; null khi không có. */
  usage: string[] | null;
}

const DEFAULT_VARIATION = /^(m[ặa]c [đd][ịi]nh|default|ti[êe]u chu[ẩa]n|standard|-)$/i;
const MAX_PACK = 3;
const STORAGE_CHARS = 80;
/** Giá trị dài hơn ngưỡng này (ký tự) thì chiếm cả hàng của lưới hai cột; ngắn hơn thì đứng một ô. */
const CELL_MAX = 24;

const STORAGE_KEY: Record<FoodStorageKind, PdpSpecsCopyKey> = {
  cold: 'storageCold',
  cool: 'storageCool',
  frozen: 'storageFrozen',
  dry: 'storageDry',
};

const join = (xs: readonly string[] | undefined): string | null => (xs && xs.length > 0 ? xs.join(', ') : null);

function packValue(product: PdpQuickSpecsInput['product']): string | null {
  const name = product.name.trim().toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of product.variations) {
    const n = (v.name ?? '').trim();
    const key = n.toLowerCase();
    if (!n || DEFAULT_VARIATION.test(n) || key === name || seen.has(key)) continue;
    seen.add(key);
    out.push(n);
  }
  if (out.length === 0) return null;
  return out.length > MAX_PACK ? `${out.slice(0, MAX_PACK).join(' · ')} · +${out.length - MAX_PACK}` : out.join(' · ');
}

function clipStorage(text: string): string {
  if (text.length <= STORAGE_CHARS) return text;
  const cut = text.slice(0, STORAGE_CHARS - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > STORAGE_CHARS / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, '')}…`;
}

/** Giờ chốt Thực phẩm từ cấu hình công khai; sai dạng thì giờ mặc định của khu. */
function cutoffOf(raw: string | null | undefined): string {
  return typeof raw === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : FOOD_CUTOFF_DEFAULT;
}

/** Huy hiệu và ô Khung giao của Thực phẩm: "mai giao" theo giờ chốt, hoặc đúng ngày khi ngày nghỉ dời ngày giao. */
export function pdpFoodDelivery(input: Pick<PdpQuickSpecsInput, 'foodCutoff' | 'daysOff' | 'now' | 'hcmNoteShown'>): { promise: string; delivery: string } {
  const date = input.now ? foodShiftedDay(input.now, input.foodCutoff, input.daysOff?.food) : null;
  return date
    ? { promise: pdpSpecsCopy('promiseFoodOn', { date }), delivery: pdpSpecsCopy(input.hcmNoteShown ? 'deliveryFoodOnWhen' : 'deliveryFoodOn', { date }) }
    : { promise: pdpSpecsCopy('promiseFood'), delivery: pdpSpecsCopy(input.hcmNoteShown ? 'deliveryFoodWhen' : 'deliveryFood', { cutoff: cutoffOf(input.foodCutoff) }) };
}

export function pdpQuickSpecs(input: PdpQuickSpecsInput): PdpQuickSpecsView {
  const { product, originView } = input;
  const zone = productZoneFlags({ slug: product.slug, brand: product.brand, skus: product.variations.map((v) => v.sku) });
  const merchant = input.fulfillerKind === 'MERCHANT' || input.fulfillerKind === 'UNAVAILABLE';
  // Gian hàng tạm nghỉ/ngừng bán: trang đã báo "chưa nhận đơn", nên không hứa khung giao hay cam kết vùng nào, kể cả hàng Hoa/Thực phẩm.
  const unavailable = input.fulfillerKind === 'UNAVAILABLE';
  const preorder = zone.foodLine && isPreorderVariations(product.variations.map((v) => ({ sku: v.sku })));
  const parsed: QuickSpecs | null = parseQuickSpecs(product.quickSpecs);
  const food = zone.foodLine && parsed?.kind === 'food' ? parsed : null;
  const flower = zone.flowerLine && parsed?.kind === 'flower' ? parsed : null;
  const row = (key: 'origin' | 'usage' | 'storage') => originView?.rows.find((r) => r.key === key)?.lines ?? null;

  const specs: PdpSpecCell[] = [];
  const add = (key: PdpSpecKey, value: string | null | undefined, wide = false) => {
    if (!value) return;
    specs.push({ key, label: pdpSpecsCopy(key), value, wide: wide || [...value].length > CELL_MAX });
  };
  // "Hạn dùng: In trên bao bì" chỉ khi sản phẩm có khối nguồn gốc (xuất xứ/cách dùng/bảo quản viết trong mô tả), như dòng hạn dùng của
  // `pdpOriginView` trước đây: bình giữ nhiệt, túi vải… không có hạn dùng.
  const guessedLot = originView && !zone.flowerLine ? pdpSpecsCopy('lotValue') : null;

  if (food) {
    add('origin', food.origin);
    add('pack', food.pack);
    const storage = food.storage ? pdpSpecsCopy(STORAGE_KEY[food.storage]) : null;
    add('storage', storage && food.storageNote ? `${storage} · ${food.storageNote}` : (storage ?? food.storageNote));
    add('lot', food.shelfLife ?? guessedLot);
    add('dishes', join(food.dishes));
  } else if (flower) {
    add('mainFlowers', join(flower.mainFlowers));
    add('accentFlowers', join(flower.accentFlowers));
    add('tones', join(flower.tones));
    add('size', flower.size);
    add('occasions', join(flower.occasions));
    add('meaning', flower.meaning, true);
    add('care', flower.care, true);
  } else {
    add('origin', row('origin')?.[0]);
    add('pack', packValue(product));
    const storage = row('storage')?.[0];
    add('storage', storage ? clipStorage(storage) : null);
    add('lot', guessedLot);
  }

  const delivery =
    unavailable || preorder
      ? null
      : zone.flowerLine
        ? pdpSpecsCopy(input.hcmNoteShown ? 'deliveryFlowerWhen' : 'deliveryFlower', { lead: FLOWER_LEAD_HOURS, open: FLOWER_EXPRESS_OPEN, close: FLOWER_EXPRESS_CLOSE })
        : zone.foodLine
          ? pdpFoodDelivery(input).delivery
          : merchant
            ? null
            : pdpSpecsCopy('deliveryTubu');
  add('delivery', delivery);

  const promise: PdpPromise | null =
    unavailable || preorder
      ? null
      : zone.flowerLine
        ? { tone: 'flower', text: pdpSpecsCopy('promiseFlower') }
        : zone.foodLine
          ? chodeliNonFoodKind(product.name)
            ? null
            : { tone: 'food', text: pdpFoodDelivery(input).promise }
          : merchant
            ? null
            : { tone: 'green', text: pdpSpecsCopy('promiseGreen') };
  return { promise, specs, usage: row('usage') };
}

/** Mô tả dài hơn chừng này ký tự chữ thì gập bớt (khoảng 6–7 dòng ở 375px) kèm nút Xem thêm; ngắn hơn thì mở hết, không có nút. */
export const PDP_DESCRIPTION_FOLD_CHARS = 420;

/** Tính trên chữ đã bỏ thẻ để quyết định có nút Xem thêm không: cùng kết quả ở máy chủ và trình duyệt, trang web không nhảy khi hydrate. */
export function pdpDescriptionFolds(texts: readonly string[]): boolean {
  let n = 0;
  for (const t of texts) {
    n += t.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().length;
    if (n > PDP_DESCRIPTION_FOLD_CHARS) return true;
  }
  return false;
}
