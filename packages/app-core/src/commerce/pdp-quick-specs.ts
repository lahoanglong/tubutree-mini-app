import {
  FLOWER_LEAD_MINUTES,
  FOOD_CUTOFF_DEFAULT,
  isChodeliProduct,
  isFlowerProductSlug,
  isPreorderVariations,
  parseQuickSpecs,
  type FoodStorageKind,
  type QuickSpecs,
} from '@tubutree/shared-types';
import { fillTemplate } from '../copy-template';

/**
 * Khối "Thông số nhanh" của trang sản phẩm (Mini App `/product/:slug`, web `/san-pham/[slug]`), ngay sau Điểm nổi bật: lưới nhãn và giá trị để
 * khách đọc lướt trước khi mua, không phải mở Mô tả. Chỉ cho hai khu có dữ liệu cấu trúc:
 * - Thực phẩm Chợ Deli: Đến từ, Quy cách, Bảo quản, Hạn dùng, Gợi ý món (từ `quickSpecs`), và dòng Giao hàng theo luật khu (đặt trước giờ chốt,
 *   giao ngày mai nội thành TP.HCM). Món Mua hộ đặt trước bỏ dòng Giao hàng vì nhãn Mua hộ dưới ảnh đã nói đúng điều đó.
 * - Hoa La Vie Est Belle: Hoa chính, Hoa phụ, Tông màu, Kích thước, Dịp tặng, Ý nghĩa, Giữ hoa tươi (từ `quickSpecs`), và hai cam kết của khu
 *   (duyệt ảnh bó hoa trước khi giao, giao nhanh sau `FLOWER_LEAD_MINUTES`).
 * Không có dữ liệu thì không bịa: dòng thiếu thì bỏ; khu khác hay không còn dòng nào thì không có khối. Cam kết của khu Hoa chỉ là lời hứa dịch vụ,
 * nên khối Hoa chỉ hiện khi có ít nhất một dòng thông số thật.
 */

/** Chữ riêng của khối: chỉ trang sản phẩm nạp module này, nên chữ không vào gói khởi động. "Xuất xứ" là chữ bộ chặn tuyên bố coi là cần giấy tờ, nên dùng "Đến từ". */
export const PDP_SPECS_COPY = {
  title: 'Thông số nhanh',
  origin: 'Đến từ',
  pack: 'Quy cách',
  storage: 'Bảo quản',
  shelfLife: 'Hạn dùng',
  dishes: 'Gợi ý món',
  delivery: 'Giao hàng',
  deliveryValue: 'Đặt trước {cutoff}, giao ngày mai nội thành TP.HCM',
  storageCold: 'Ngăn mát tủ lạnh',
  storageCool: 'Nơi thoáng mát',
  storageFrozen: 'Ngăn đá',
  storageDry: 'Nơi khô ráo',
  mainFlowers: 'Hoa chính',
  accentFlowers: 'Hoa phụ',
  tones: 'Tông màu',
  size: 'Kích thước',
  occasions: 'Dịp tặng',
  meaning: 'Ý nghĩa',
  care: 'Giữ hoa tươi',
  proof: 'Duyệt ảnh',
  proofValue: 'Gửi ảnh bó hoa để bạn duyệt trước khi giao',
  express: 'Giao nhanh',
  expressValue: 'Từ {hours} giờ nội thành TP.HCM',
} as const;

export type PdpSpecsCopyKey = keyof typeof PDP_SPECS_COPY;

/** Nhãn ngắn để lưới hai cột không xuống dòng ở 360px; giá trị dài ("Đặt trước 21:00, …") nằm ở dòng rộng. */
export const PDP_SPECS_COPY_MAX: Record<PdpSpecsCopyKey, number> = {
  title: 20,
  origin: 12,
  pack: 12,
  storage: 12,
  shelfLife: 12,
  dishes: 12,
  delivery: 12,
  deliveryValue: 56,
  storageCold: 20,
  storageCool: 20,
  storageFrozen: 20,
  storageDry: 20,
  mainFlowers: 12,
  accentFlowers: 12,
  tones: 12,
  size: 12,
  occasions: 12,
  meaning: 12,
  care: 12,
  proof: 12,
  proofValue: 48,
  express: 12,
  expressValue: 40,
};

export function pdpSpecsCopy(
  key: PdpSpecsCopyKey,
  vars: Record<string, string | number> = {},
): string {
  return fillTemplate(PDP_SPECS_COPY[key], vars, key);
}

export type PdpSpecKey =
  | 'origin'
  | 'pack'
  | 'storage'
  | 'shelfLife'
  | 'dishes'
  | 'delivery'
  | 'mainFlowers'
  | 'accentFlowers'
  | 'tones'
  | 'size'
  | 'occasions'
  | 'meaning'
  | 'care'
  | 'proof'
  | 'express';

export interface PdpSpecRow {
  key: PdpSpecKey;
  label: string;
  value: string;
  /** Giá trị dài (câu): chiếm cả hàng của lưới thay vì một ô. */
  wide: boolean;
}

export interface PdpQuickSpecsView {
  kind: 'food' | 'flower';
  title: string;
  rows: PdpSpecRow[];
}

const STORAGE_KEY: Record<FoodStorageKind, PdpSpecsCopyKey> = {
  cold: 'storageCold',
  cool: 'storageCool',
  frozen: 'storageFrozen',
  dry: 'storageDry',
};

/** Giá trị dài hơn ngưỡng này (ký tự) thì chiếm cả hàng của lưới hai cột; ngắn hơn thì đứng một ô. */
const CELL_MAX = 24;

const join = (xs: readonly string[] | undefined): string | null =>
  xs && xs.length > 0 ? xs.join(', ') : null;

export interface PdpQuickSpecsInput {
  slug: string;
  brand: string;
  quickSpecs?: unknown;
  variations: readonly { sku: string }[];
}

/** Giờ chốt Thực phẩm từ cấu hình công khai; sai dạng thì giờ mặc định của khu. */
function cutoffOf(raw: string | null | undefined): string {
  return typeof raw === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw)
    ? raw
    : FOOD_CUTOFF_DEFAULT;
}

/**
 * Dạng hiển thị của khối (THUẦN). `quickSpecs` đi lại qua `parseQuickSpecs` vì API cũ hay bản ghi tay có thể sai dạng; thông số khác khu với sản
 * phẩm (thông số Hoa trên món Thực phẩm) bị bỏ như không có.
 */
export function pdpQuickSpecsView(
  p: PdpQuickSpecsInput,
  opts: { foodCutoff?: string | null } = {},
): PdpQuickSpecsView | null {
  const zone = isFlowerProductSlug(p.slug)
    ? 'flower'
    : isChodeliProduct({ brand: p.brand, sku: p.variations[0]?.sku })
      ? 'food'
      : null;
  if (!zone) return null;
  const parsed = parseQuickSpecs(p.quickSpecs);
  const specs: QuickSpecs | null = parsed && parsed.kind === zone ? parsed : null;
  const rows: PdpSpecRow[] = [];
  const add = (key: PdpSpecKey, value: string | null | undefined, wide = false) => {
    if (!value) return;
    rows.push({ key, label: pdpSpecsCopy(key), value, wide: wide || [...value].length > CELL_MAX });
  };

  if (zone === 'food') {
    const f = specs?.kind === 'food' ? specs : null;
    add('origin', f?.origin);
    add('pack', f?.pack);
    const storage = f?.storage ? pdpSpecsCopy(STORAGE_KEY[f.storage]) : null;
    add(
      'storage',
      storage && f?.storageNote ? `${storage} · ${f.storageNote}` : (storage ?? f?.storageNote),
    );
    add('shelfLife', f?.shelfLife);
    add('dishes', join(f?.dishes));
    if (!isPreorderVariations(p.variations))
      add('delivery', pdpSpecsCopy('deliveryValue', { cutoff: cutoffOf(opts.foodCutoff) }), true);
    return rows.length > 0 ? { kind: 'food', title: pdpSpecsCopy('title'), rows } : null;
  }

  const fl = specs?.kind === 'flower' ? specs : null;
  add('mainFlowers', join(fl?.mainFlowers));
  add('accentFlowers', join(fl?.accentFlowers));
  add('tones', join(fl?.tones));
  add('size', fl?.size);
  add('occasions', join(fl?.occasions));
  add('meaning', fl?.meaning, true);
  add('care', fl?.care, true);
  if (rows.length === 0) return null;
  add('proof', pdpSpecsCopy('proofValue'), true);
  add(
    'express',
    pdpSpecsCopy('expressValue', { hours: Math.round(FLOWER_LEAD_MINUTES / 60) }),
    true,
  );
  return { kind: 'flower', title: pdpSpecsCopy('title'), rows };
}
