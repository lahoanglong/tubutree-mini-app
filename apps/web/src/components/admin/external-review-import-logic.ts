import type { ExternalReviewImportItem, ExternalReviewImportSkipped } from '@/lib/admin-client';

/** Khớp EXTERNAL_REVIEW_IMPORT_MAX của API. */
export const IMPORT_MAX_ITEMS = 500;

export type ParsedImport = { ok: true; items: ExternalReviewImportItem[] } | { ok: false; error: string };

/** Chữ admin dán vào: mảng JSON, hoặc `{ "items": [...] }`. Kiểm hình dạng ở máy chủ, ở đây chỉ chặn lỗi hiển nhiên. */
export function parseImportItems(text: string): ParsedImport {
  if (!text.trim()) return { ok: false, error: 'Dán danh sách đánh giá (JSON) trước khi nhập.' };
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
