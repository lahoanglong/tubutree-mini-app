import { FLOWER_EXPRESS_CLOSE, FLOWER_EXPRESS_OPEN, FLOWER_LEAD_HOURS, FOOD_CUTOFF_DEFAULT, productZoneFlags, ZONE_PROMISE_COPY } from '@tubutree/shared-types';
import { fillTemplate } from '../copy-template';
import type { PdpOriginView } from './pdp-origin';

/**
 * Khối "Chi tiết sản phẩm" mở sẵn của trang sản phẩm (Mini App và web, THUẦN): một huy hiệu cam kết theo vùng, lưới thông số nhanh hai cột
 * (Đến từ, Quy cách, Bảo quản, Hạn dùng, Khung giao) và cờ "mô tả dài" để gập bớt mô tả có nút Xem thêm/Thu gọn. Chỉ đọc dữ liệu đã có, không bịa:
 * ô nào không có nguồn thì không có ô.
 * - Đến từ: dòng Đến từ của `pdpOriginView` (nhãn hàng và tỉnh). Nhãn ô là "Đến từ" chứ không "Xuất xứ": bộ chặn tuyên bố coi "xuất xứ" là
 *   điều cần giấy tờ (xem `pdp-origin.ts`).
 * - Quy cách: tên các phân loại thật (tối đa 3), bỏ tên mặc định.
 * - Bảo quản: câu đầu chủ hàng viết trong mô tả.
 * - Hạn dùng: in trên bao bì (không có cột nào trong DB); hoa tươi không có ô này.
 * - Khung giao: Thực phẩm Chợ Deli nay đặt mai giao, Hoa tươi giao trong ngày theo khung giờ, cả hai chỉ TP.HCM; hàng Tubu giao toàn quốc;
 *   hàng gian hàng tự giao không có ô (gian hàng tự hẹn).
 */
export const PDP_SPECS_COPY = {
  origin: 'Đến từ',
  pack: 'Quy cách',
  storage: 'Bảo quản',
  lot: 'Hạn dùng',
  lotValue: 'In trên bao bì',
  delivery: 'Khung giao',
  deliveryFood: ZONE_PROMISE_COPY.foodLong,
  deliveryFlower: ZONE_PROMISE_COPY.flowerLong,
  deliveryTubu: 'Giao toàn quốc',
  promiseGreen: 'Sống xanh · Hàng chọn lọc, nguồn gốc rõ ràng',
  promiseFood: 'Thực phẩm tươi · Nay đặt, mai giao',
  promiseFlower: 'Hoa tươi · Có thể xem ảnh bó hoa thật trước khi giao',
  specsAria: 'Thông số nhanh',
  usage: 'Cách dùng',
  more: 'Xem thêm',
  less: 'Thu gọn',
} as const;

export type PdpSpecsCopyKey = keyof typeof PDP_SPECS_COPY;

/** Ngân sách độ dài sau khi điền mẫu ("21:00", "08:00"): ô lưới rộng ~150px ở 375px, huy hiệu một dòng ở 360px. */
export const PDP_SPECS_COPY_MAX: Record<PdpSpecsCopyKey, number> = {
  origin: 10,
  pack: 10,
  storage: 10,
  lot: 10,
  lotValue: 16,
  delivery: 12,
  deliveryFood: 44,
  deliveryFlower: 40,
  deliveryTubu: 16,
  promiseGreen: 48,
  promiseFood: 36,
  promiseFlower: 52,
  specsAria: 16,
  usage: 10,
  more: 10,
  less: 10,
};

export function pdpSpecsCopy(key: PdpSpecsCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(PDP_SPECS_COPY[key], vars, key);
}

export type PdpSpecKey = 'origin' | 'pack' | 'storage' | 'lot' | 'delivery';
export interface PdpSpecCell {
  key: PdpSpecKey;
  label: string;
  value: string;
}
export type PdpPromiseTone = 'green' | 'food' | 'flower';
export interface PdpPromise {
  tone: PdpPromiseTone;
  text: string;
}

export interface PdpQuickSpecsInput {
  product: { slug: string; brand?: string | null; name: string; variations: readonly { sku?: string | null; name?: string | null }[] };
  originView: PdpOriginView | null;
  /** `fulfiller.kind`; thiếu (API cũ) coi như hàng Tubu. */
  fulfillerKind: string | null | undefined;
  /** Giờ chốt Thực phẩm từ cấu hình công khai (`zoneCutoff`); thiếu thì giờ mặc định. */
  foodCutoff?: string | null;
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

export function pdpQuickSpecs(input: PdpQuickSpecsInput): PdpQuickSpecsView {
  const { product, originView } = input;
  const zone = productZoneFlags({ slug: product.slug, brand: product.brand, skus: product.variations.map((v) => v.sku) });
  const merchant = input.fulfillerKind === 'MERCHANT' || input.fulfillerKind === 'UNAVAILABLE';
  // Gian hàng tạm nghỉ/ngừng bán: trang đã báo "chưa nhận đơn", nên không hứa khung giao hay cam kết vùng nào, kể cả hàng Hoa/Thực phẩm.
  const unavailable = input.fulfillerKind === 'UNAVAILABLE';
  const row = (key: 'origin' | 'usage' | 'storage') => originView?.rows.find((r) => r.key === key)?.lines ?? null;
  const specs: PdpSpecCell[] = [];
  const origin = row('origin')?.[0];
  if (origin) specs.push({ key: 'origin', label: pdpSpecsCopy('origin'), value: origin });
  const pack = packValue(product);
  if (pack) specs.push({ key: 'pack', label: pdpSpecsCopy('pack'), value: pack });
  const storage = row('storage')?.[0];
  if (storage) specs.push({ key: 'storage', label: pdpSpecsCopy('storage'), value: clipStorage(storage) });
  // "Hạn dùng: In trên bao bì" chỉ khi sản phẩm có khối nguồn gốc (xuất xứ/cách dùng/bảo quản viết trong mô tả), như dòng hạn dùng của
  // `pdpOriginView` trước đây: bình giữ nhiệt, túi vải… không có hạn dùng.
  if (originView && !zone.flowerLine) specs.push({ key: 'lot', label: pdpSpecsCopy('lot'), value: pdpSpecsCopy('lotValue') });
  const delivery = unavailable
    ? null
    : zone.flowerLine
    ? pdpSpecsCopy('deliveryFlower', { lead: FLOWER_LEAD_HOURS, open: FLOWER_EXPRESS_OPEN, close: FLOWER_EXPRESS_CLOSE })
    : zone.foodLine
      ? pdpSpecsCopy('deliveryFood', { cutoff: input.foodCutoff || FOOD_CUTOFF_DEFAULT })
      : merchant
        ? null
        : pdpSpecsCopy('deliveryTubu');
  if (delivery) specs.push({ key: 'delivery', label: pdpSpecsCopy('delivery'), value: delivery });
  const promise: PdpPromise | null = unavailable
    ? null
    : zone.flowerLine
    ? { tone: 'flower', text: pdpSpecsCopy('promiseFlower') }
    : zone.foodLine
      ? { tone: 'food', text: pdpSpecsCopy('promiseFood') }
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
