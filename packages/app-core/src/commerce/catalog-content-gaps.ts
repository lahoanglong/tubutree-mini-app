import { isBlankHtmlText, type CatalogAuditProductDto } from '@tubutree/shared-types';

/**
 * Nội dung sản phẩm còn thiếu (tubu-w116), đọc từ dữ liệu của "Kiểm tra catalog": module thuần, chỉ ĐỌC, không bịa nội dung. Bảy loại:
 * ảnh, mô tả, mô tả quá ngắn, mô tả ngắn, thành phần, hướng dẫn dùng, quy cách. Hai loại cuối là GỢI Ý theo chữ trong mô tả/tên (DB không có cột
 * riêng): "chưa thấy" nghĩa là không tìm được cụm quen thuộc, người xem quyết có thật sự thiếu không.
 */
export const CONTENT_GAP_KINDS = ['no_image', 'no_description', 'thin_description', 'no_short_desc', 'no_ingredients', 'no_usage', 'no_spec'] as const;
export type ContentGapKind = (typeof CONTENT_GAP_KINDS)[number];

export const CONTENT_GAP_LABELS: Record<ContentGapKind, string> = {
  no_image: 'Thiếu ảnh',
  no_description: 'Trống mô tả',
  thin_description: 'Mô tả quá ngắn',
  no_short_desc: 'Thiếu mô tả ngắn',
  no_ingredients: 'Thiếu thành phần',
  no_usage: 'Chưa thấy hướng dẫn dùng',
  no_spec: 'Chưa thấy quy cách',
};

/** Mô tả có chữ nhưng ngắn hơn ngần này ký tự (sau khi bỏ thẻ HTML) thì coi là sơ sài. */
export const THIN_DESCRIPTION_CHARS = 80;

const fold = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const plain = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();

/** Cụm hay gặp khi mô tả có phần cách dùng (đã bỏ dấu). */
const USAGE_RE = /(cach dung|huong dan|su dung|cach su dung|lieu dung|cach pha|cach thuc|dung nhu the nao|bao quan)/;
/** Số kèm đơn vị đo hay đếm trong tên hàng hoặc tên phân loại ("500ml", "2,1 L", "10 gói", "lon 400g"). */
const SPEC_RE = /\d+(?:[.,]\d+)?\s*(?:ml|l|lit|g|gr|kg|mg|goi|chai|tui|hop|vien|cai|mieng|bo|thoi|lon|hu|loi|cuon|to|ong|binh)\b/;

export function contentGaps(p: Pick<CatalogAuditProductDto, 'name' | 'thumbnail' | 'description' | 'shortDesc' | 'hasIngredients' | 'variations'>): ContentGapKind[] {
  const out = new Set<ContentGapKind>();
  if (!p.thumbnail) out.add('no_image');
  const blank = isBlankHtmlText(p.description);
  if (blank) out.add('no_description');
  else if (plain(p.description).length < THIN_DESCRIPTION_CHARS) out.add('thin_description');
  if (!p.shortDesc || p.shortDesc.trim() === '') out.add('no_short_desc');
  if (!p.hasIngredients) out.add('no_ingredients');
  // Mô tả trống đã được báo riêng: không báo thêm "thiếu hướng dẫn" chồng lên.
  if (!blank && !USAGE_RE.test(fold(plain(p.description)))) out.add('no_usage');
  const names = [p.name, ...(p.variations ?? []).map((v) => v.name)].map(fold);
  if (!names.some((n) => SPEC_RE.test(n))) out.add('no_spec');
  return CONTENT_GAP_KINDS.filter((k) => out.has(k));
}

export interface ContentGapRow {
  slug: string;
  name: string;
  brand: string;
  isActive: boolean;
  inStock: boolean;
  gaps: ContentGapKind[];
}

export interface ContentGapSummary {
  /** Số sản phẩm đã xét. */
  total: number;
  /** Số sản phẩm thiếu ít nhất một mục. */
  withGap: number;
  counts: Record<ContentGapKind, number>;
  /** Thiếu nhiều mục nhất trước, bằng nhau theo tên. Chỉ sản phẩm có thiếu. */
  rows: ContentGapRow[];
}

export function summarizeContentGaps(products: readonly CatalogAuditProductDto[], opts: { activeOnly?: boolean } = {}): ContentGapSummary {
  const activeOnly = opts.activeOnly ?? true;
  const counts = Object.fromEntries(CONTENT_GAP_KINDS.map((k) => [k, 0])) as Record<ContentGapKind, number>;
  const rows: ContentGapRow[] = [];
  let total = 0;
  for (const p of products) {
    if (activeOnly && !p.isActive) continue;
    total += 1;
    const gaps = contentGaps(p);
    for (const g of gaps) counts[g] += 1;
    if (gaps.length > 0) rows.push({ slug: p.slug, name: p.name, brand: p.brand?.name ?? '', isActive: p.isActive, inStock: p.inStock, gaps });
  }
  rows.sort((a, b) => b.gaps.length - a.gaps.length || a.name.localeCompare(b.name, 'vi'));
  return { total, withGap: rows.length, counts, rows };
}

export const CONTENT_GAP_CSV_HEADERS = ['san_pham', 'thuong_hieu', 'slug', 'dang_ban', 'con_hang', ...CONTENT_GAP_KINDS, 'link_trang_khach'] as const;
const BOM = '﻿';
const FORMULA_START = /^[=+\-@\t\r]/;
function cell(value: string | number): string {
  let s = String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * CSV cho chủ rà và nhờ bổ sung nội dung: mỗi dòng một sản phẩm thiếu, cột 1/0 cho từng loại. UTF-8 có BOM cho Excel; ô bắt đầu bằng ký tự công thức thêm
 * dấu nháy đơn. `origin` (vd https://app.tubutree.com) thì thêm link trang khách để mở xem ngay.
 */
export function buildContentGapsCsv(rows: readonly ContentGapRow[], origin?: string): string {
  const lines: string[] = [CONTENT_GAP_CSV_HEADERS.join(',')];
  for (const r of rows) {
    lines.push(
      [
        cell(r.name),
        cell(r.brand),
        cell(r.slug),
        r.isActive ? 1 : 0,
        r.inStock ? 1 : 0,
        ...CONTENT_GAP_KINDS.map((k) => (r.gaps.includes(k) ? 1 : 0)),
        cell(origin ? `${origin.replace(/\/$/, '')}/san-pham/${encodeURIComponent(r.slug)}` : ''),
      ].join(','),
    );
  }
  return BOM + lines.join('\r\n');
}
