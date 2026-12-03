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

/** Giá Giờ vàng = giá đang bán giảm `pct`%, làm tròn tới 1.000đ (giá từ 20.000đ) hoặc 100đ (thấp hơn), không bao giờ làm tròn lên tới giá đang bán. */
export function flashPriceFor(standing: number, pct: number): number {
  const raw = standing * (1 - pct / 100);
  const step = standing >= 20_000 ? 1_000 : 100;
  const rounded = Math.round(raw / step) * step;
  return rounded >= standing ? standing - step : rounded;
}
