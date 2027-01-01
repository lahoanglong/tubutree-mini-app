import type { ExternalReviewImportItem, ExternalReviewImportSkipped, NewShop } from '@/lib/admin-client';

const SOURCE_LABEL: Record<string, string> = { SHOPEE: 'Shopee', LAZADA: 'Lazada', TIKTOK: 'TikTok Shop', TIKI: 'Tiki' };

/** Hộp hỏi trước khi ghi gian chưa từng nhập; dùng chung cho nhập đánh giá và nhập lượt bán. */
export const newShopConfirm = (shops: readonly NewShop[]) => ({
  title: 'Gian chưa từng nhập',
  message: `${shops.map((s) => `“${s.shopName}” (${SOURCE_LABEL[s.source] ?? s.source})`).join(', ')}\n\nGõ sai tên thì số của một gian bị tính thành hai gian. Đúng là gian mới?`,
  confirmLabel: 'Đúng, gian mới',
  cancelLabel: 'Để tôi sửa tên',
});

/** Khớp EXTERNAL_REVIEW_IMPORT_MAX của API. */
export const IMPORT_MAX_ITEMS = 500;

export type ParsedImport = { ok: true; items: ExternalReviewImportItem[] } | { ok: false; error: string };

/** Bình luận tối thiểu để tính là đánh giá "có tâm" (ô tích mặc định bật ở màn nhập). */
export const QUALITY_MIN_COMMENT = 40;

/** Cột CSV từ file xuất của Seller Centre (đổi tên cột về các tên này trước khi dán); `images` ngăn bằng dấu | hoặc xuống dòng. */
const CSV_TEXT_COLUMNS = ['productSlug', 'sku', 'source', 'sourceShopName', 'externalReviewId', 'externalAuthorName', 'comment', 'variantLabel', 'externalOrderSn', 'externalReviewedAt'] as const;

/** CSV chuẩn RFC 4180: ô trong ngoặc kép có thể chứa dấu phẩy, xuống dòng và "" (một dấu ngoặc kép). Dòng trống bị bỏ. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

function csvToItems(text: string): ParsedImport {
  const [head, ...body] = parseCsvRows(text);
  if (!head || body.length === 0) return { ok: false, error: 'CSV cần dòng tiêu đề và ít nhất 1 dòng đánh giá.' };
  const cols = head.map((h) => h.trim());
  for (const need of ['source', 'sourceShopName', 'externalReviewId', 'rating']) {
    if (!cols.includes(need)) return { ok: false, error: `CSV thiếu cột "${need}". Cột cần có: source, sourceShopName, externalReviewId, rating, comment, và productSlug hoặc sku.` };
  }
  const items = body.map((cells) => {
    const get = (name: string) => (cells[cols.indexOf(name)] ?? '').trim();
    const item: Record<string, unknown> = { rating: Number(get('rating')), externalAuthorName: get('externalAuthorName'), comment: get('comment') };
    for (const k of CSV_TEXT_COLUMNS) if (k !== 'comment' && k !== 'externalAuthorName' && get(k)) item[k] = get(k);
    const images = get('images').split(/[|\s]+/).filter(Boolean);
    if (images.length > 0) item.images = images;
    return item as unknown as ExternalReviewImportItem;
  });
  if (items.length > IMPORT_MAX_ITEMS) return { ok: false, error: `Mỗi lần nhập tối đa ${IMPORT_MAX_ITEMS} đánh giá. Tách thành nhiều lần.` };
  return { ok: true, items };
}

/** Chữ admin dán vào: CSV (dòng tiêu đề, không bắt đầu bằng [ hay {), mảng JSON, hoặc `{ "items": [...] }`. Kiểm hình dạng ở máy chủ, ở đây chỉ chặn lỗi hiển nhiên. */
export function parseImportItems(text: string): ParsedImport {
  if (!text.trim()) return { ok: false, error: 'Dán danh sách đánh giá (JSON hoặc CSV) trước khi nhập.' };
  if (!/^[\s\uFEFF]*[[{]/.test(text)) return csvToItems(text);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Chữ dán vào không phải JSON hợp lệ. Kiểm dấu ngoặc và dấu phẩy.' };
  }
  const list = Array.isArray(data) ? data : (data as { items?: unknown } | null)?.items;
  if (!Array.isArray(list) || list.length === 0) return { ok: false, error: 'Cần một danh sách có ít nhất 1 đánh giá.' };
  if (list.length > IMPORT_MAX_ITEMS) return { ok: false, error: `Mỗi lần nhập tối đa ${IMPORT_MAX_ITEMS} đánh giá. Tách thành nhiều lần.` };
  if (list.some((x) => typeof x !== 'object' || x === null || Array.isArray(x))) return { ok: false, error: 'Mỗi đánh giá phải là một đối tượng JSON.' };
  return { ok: true, items: list as ExternalReviewImportItem[] };
}

/** Lý do bỏ qua do bộ chặn "ảnh có thể không phải của sản phẩm này": chỉ loại này mới có nút "Đã đối chiếu ảnh". */
export function needsPhotoCheck(reason: string): boolean {
  return (
    reason.startsWith('Tin trên sàn gộp nhiều loại hàng') ||
    reason.startsWith('Tin trên sàn có cả hương/loại khác') ||
    reason.startsWith('Đánh giá có ảnh nhưng thiếu variantLabel')
  );
}

export interface SkippedRow {
  index: number;
  reason: string;
  item: ExternalReviewImportItem;
  canConfirm: boolean;
}

/** Ghép dòng bị bỏ qua với đúng dòng đã gửi (theo `index`); index không có trong lô thì bỏ. */
export function skippedRows(sent: readonly ExternalReviewImportItem[], skipped: readonly ExternalReviewImportSkipped[]): SkippedRow[] {
  const rows: SkippedRow[] = [];
  for (const s of skipped) {
    const item = sent[s.index];
    if (item) rows.push({ index: s.index, reason: s.reason, item, canConfirm: needsPhotoCheck(s.reason) });
  }
  return rows.sort((a, b) => a.index - b.index);
}
