import { createHash } from 'node:crypto';

/** Sửa hàng loạt sản phẩm (W138): ẩn/hiện, gắn/gỡ nhãn, giá Giờ vàng theo khung giờ. Phần thuần (luật chuẩn hoá, dựng khoá kế hoạch), không đọc DB. */
export const PRODUCT_BULK_KINDS = ['VISIBILITY', 'TAGS', 'FLASH'] as const;
export type ProductBulkKind = (typeof PRODUCT_BULK_KINDS)[number];

export const PRODUCT_BULK_MAX_PRODUCTS = 100;
export const BULK_TAG_MAX_LEN = 30;
export const BULK_TAGS_PER_OP = 5;
export const PRODUCT_TAGS_MAX = 20;
export const BULK_FLASH_DISCOUNT_MIN = 1;
export const BULK_FLASH_DISCOUNT_MAX = 90;

export interface ProductBulkOp {
  kind: ProductBulkKind;
  productIds: string[];
  isActive?: boolean;
  add?: string[];
  remove?: string[];
  title?: string;
  startAt?: string;
  endAt?: string;
  discountPct?: number;
  quota?: number;
  perUserLimit?: number;
}

export interface BulkLine {
  productId: string;
  productName: string;
  variationId: string | null;
  variationName: string | null;
  /** Trước và sau, đã định dạng để admin đọc (không dùng để ghi). */
  before: string;
  after: string;
  /** Lý do bỏ qua dòng này (null = sẽ được áp dụng). */
  skip: string | null;
  /** Giá trị máy chủ dùng khi ghi, theo loại thao tác. */
  write: { isActive?: boolean; tagsBefore?: string[]; tagsAfter?: string[]; flashPrice?: number; quota?: number; perUserLimit?: number } | null;
}

export interface BulkPlan {
  kind: ProductBulkKind;
  lines: BulkLine[];
  counts: { total: number; apply: number; skipped: number };
  /** Chữ ký của kế hoạch: lệnh áp dụng phải gửi lại đúng giá trị này, nếu dữ liệu đã đổi từ lúc xem trước thì máy chủ từ chối. */
  planHash: string;
}

/**
 * Nhãn: bỏ khoảng trắng thừa, tối đa BULK_TAG_MAX_LEN ký tự, chỉ chữ/số/dấu cách/`. - _ / :` (nhãn chiến dịch như "12.12", "tết 2027"). Sai trả null.
 * Lưu bằng chữ thường: tìm kiếm của cửa hàng so nhãn bằng `tags @> ARRAY[chữ thường]`, nên nhãn có chữ hoa gắn hàng loạt sẽ không bao giờ khớp.
 */
export function normalizeTag(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('vi');
  if (t.length === 0 || t.length > BULK_TAG_MAX_LEN) return null;
  if (!/^[\p{L}\p{N} .\-_/:]+$/u.test(t)) return null;
  return t;
}

/** So nhãn không phân biệt hoa thường và dấu cách thừa. */
export const tagKey = (t: string): string => t.normalize('NFC').toLocaleLowerCase('vi');

export function planHashOf(kind: ProductBulkKind, op: unknown, lines: readonly BulkLine[]): string {
  const body = JSON.stringify({ kind, op, lines: lines.map((l) => [l.productId, l.variationId, l.skip, l.write]) });
  return createHash('sha256').update(body).digest('hex').slice(0, 32);
}

export interface FlashDiscountBounds {
  /** Mức giảm tối thiểu cấu hình (0..1; 0 = không đòi). */
  minPct: number;
  /** Mức giảm tối đa cấu hình (0..1; 1 = không chặn). */
  maxPct: number;
}

/**
 * Giá Giờ vàng cho mức giảm `pct`%: làm tròn XUỐNG theo bước (1.000đ nếu giá từ 20.000đ, 100đ nếu thấp hơn) nên không bao giờ cao hơn giá đang bán,
 * rồi kẹp vào khoảng luật của đợt flash cho phép (không giảm quá `maxPct`, không giảm ít hơn `minPct`), làm tròn cận theo bước. Giá thật có thể giảm
 * nhiều hơn hoặc ít hơn mức nhập tối đa một bước: bảng xem trước hiện % thật (`realDiscountPct`). Trả null khi không có giá nào vừa luật.
 */
export function flashPriceFor(standing: number, pct: number, bounds: FlashDiscountBounds = { minPct: 0, maxPct: 1 }): number | null {
  const step = standing >= 20_000 ? 1_000 : 100;
  let price = Math.floor((standing * (1 - pct / 100)) / step + 1e-9) * step;
  // Sàn: giá không thấp hơn standing × (1 − maxPct), làm tròn LÊN tới bước.
  if (bounds.maxPct < 1) price = Math.max(price, Math.ceil((standing * (1 - bounds.maxPct)) / step - 1e-9) * step);
  // Trần: giá không cao hơn standing × (1 − minPct), làm tròn XUỐNG tới bước.
  const below = Math.ceil(standing / step) * step - step; // bội của bước ngay dưới giá đang bán
  const cap = bounds.minPct > 0 ? Math.floor((standing * (1 - bounds.minPct)) / step + 1e-9) * step : below;
  price = Math.min(price, cap, below);
  return price >= step && price >= Math.ceil(standing * (1 - Math.min(bounds.maxPct, 1)) - 1e-6) ? price : null;
}

/** Mức giảm thật (%) của một giá Giờ vàng so với giá đang bán, một chữ số thập phân. */
export const realDiscountPct = (standing: number, price: number): number => Math.round(((standing - price) / standing) * 1000) / 10;
