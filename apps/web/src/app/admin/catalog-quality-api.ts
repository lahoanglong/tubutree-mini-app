import type {
  AdvisorStatsDto,
  CatalogAuditResponse,
  CatalogHygieneKind,
  CatalogHygieneResponse,
  CatalogHygieneScanStartResponse,
  CatalogHygieneZone,
  CopyApproveItem, CopyApproveResponse, CopyDraftsResponse, IngredientsFromImageResponse, IngredientsSaveResponse } from '@tubutree/shared-types';
import { apiFetch } from '@/lib/client-api';

/** AI soạn cả lô có thể mất gần một phút ở máy chủ: nới hạn chờ mặc định (20 giây) để web không báo mất mạng trong lúc máy chủ còn đang soạn. */
export const COPY_DRAFT_TIMEOUT_MS = 90_000;

// Dữ liệu sau khi lưu phải là bản mới nhất, nên không cho trình duyệt dùng lại bản đã nhớ.
export const getCatalogAudit = () => apiFetch<CatalogAuditResponse>('/admin/catalog-quality/audit', { cache: 'no-store' });

/** `GET /admin/catalog-quality/hygiene`: lỗi còn mở của lượt quét gần nhất, lọc theo khu/loại, phân trang bằng con trỏ. */
export function getCatalogHygiene(q: { zone?: CatalogHygieneZone; kind?: CatalogHygieneKind; cursor?: string | null }) {
  const p = new URLSearchParams();
  if (q.zone) p.set('zone', q.zone);
  if (q.kind) p.set('kind', q.kind);
  if (q.cursor) p.set('cursor', q.cursor);
  const qs = p.toString();
  return apiFetch<CatalogHygieneResponse>(`/admin/catalog-quality/hygiene${qs ? `?${qs}` : ''}`, { cache: 'no-store' });
}

export const postCatalogHygieneScan = () => apiFetch<CatalogHygieneScanStartResponse>('/admin/catalog-quality/hygiene/scan', { method: 'POST' });

/** `POST /admin/catalog-quality/price-sheet-preview` (apps/api: PriceSheetPreview). Chỉ đọc: không ghi DB, không ghi Pancake, không sinh SQL. */
export type PriceFixKind = 'sql' | 'unsafe_key' | 'bad_price' | 'pancake' | 'not_tubu' | 'sale_break' | 'big_change';
export interface PriceSheetMismatch {
  id: string;
  sku: string;
  sheetPrice: number;
  dbPrice: number;
  dbSalePrice: number | null;
  kind: PriceFixKind;
}
export interface PriceSheetPreview {
  compared: number;
  matched: number;
  mismatched: PriceSheetMismatch[];
  mismatchedTotal: number;
  truncated: boolean;
  missingInDb: string[];
  notInSheet: number;
  conflictingSkus: string[];
  rejectedLines: number[];
}
export const postPriceSheetPreview = (csv: string) => apiFetch<PriceSheetPreview>('/admin/catalog-quality/price-sheet-preview', { method: 'POST', body: { csv } });

export const postCopyDrafts = (ids: readonly string[]) =>
  apiFetch<CopyDraftsResponse>('/admin/catalog-quality/copy-drafts', { method: 'POST', body: { ids }, timeoutMs: COPY_DRAFT_TIMEOUT_MS });

export const postCopyApprove = (items: readonly CopyApproveItem[]) =>
  apiFetch<CopyApproveResponse>('/admin/catalog-quality/copy-approve', { method: 'POST', body: { items } });

/** AI đọc nhãn mất tới ~40 giây ở máy chủ (OCR_TIMEOUT_MS): nới hạn chờ mặc định để web không báo mất mạng trong lúc máy chủ còn đọc. */
export const INGREDIENT_OCR_TIMEOUT_MS = 60_000;

const catalogQuality = (id: string) => `/admin/catalog-quality/${encodeURIComponent(id)}`;

/** Bản nháp tên thành phần đọc từ ảnh nhãn (không ghi DB). `image` là data URL JPEG/PNG/WebP ≤ 5 MB. */
export const postExtractIngredients = (id: string, image: string) =>
  apiFetch<IngredientsFromImageResponse>(`${catalogQuality(id)}/extract-ingredients`, { method: 'POST', body: { image }, timeoutMs: INGREDIENT_OCR_TIMEOUT_MS });

/** Lưu thành phần admin đã xem: máy chủ chỉ nối tên mới vào cột thành phần. */
export const postSaveIngredients = (id: string, ingredients: readonly string[]) =>
  apiFetch<IngredientsSaveResponse>(`${catalogQuality(id)}/ingredients`, { method: 'POST', body: { ingredients } });

/**
 * Gắn ảnh cho sản phẩm CHƯA CÓ ảnh (PATCH admin/catalog-products/:id): `images` thay cả danh sách, ảnh đầu là ảnh đại diện. `ifImagesEmpty` làm máy chủ
 * trả 409 thay vì ghi đè khi danh sách đang xem đã cũ và người khác vừa thêm ảnh.
 */
export const setProductImages = (id: string, images: readonly string[]) =>
  apiFetch<unknown>(`/admin/catalog-products/${encodeURIComponent(id)}`, { method: 'PATCH', body: { images, ifImagesEmpty: true } });

/** Trần SEO đã duyệt; khớp `SEO_TITLE_MAX`/`SEO_DESC_MAX` ở apps/api (kiểu dưới đây khai lại vì shared-types nằm ngoài phạm vi wave này). */
export const SEO_TITLE_MAX = 65;
export const SEO_DESC_MAX = 155;

/** Một dòng của `GET /admin/catalog-quality/seo` (apps/api: SeoRowDto). */
export interface CatalogSeoRow {
  id: string;
  slug: string;
  name: string;
  brand: string;
  metaTitle: string | null;
  metaDesc: string | null;
  titleLength: number;
  descLength: number;
  missingTitle: boolean;
  missingDesc: boolean;
  tooLongTitle: boolean;
  tooLongDesc: boolean;
  /** Bản nháp dựng từ dữ liệu thật của sản phẩm (không bịa công dụng, hữu cơ, xuất xứ). */
  suggested: { metaTitle: string; metaDesc: string };
}

export interface CatalogSeoResponse {
  rows: CatalogSeoRow[];
  total: number;
  missing: number;
  truncated: boolean;
}

export interface SeoApplyItem {
  productId: string;
  metaTitle: string;
  metaDesc: string;
}

export interface SeoApplyResponse {
  updated: number;
  skippedIds: string[];
}

export const getCatalogSeo = () => apiFetch<CatalogSeoResponse>('/admin/catalog-quality/seo', { cache: 'no-store' });

/** Ghi SEO admin đã duyệt: máy chủ kiểm lại trống, độ dài, mã HTML, tuyên bố ngoài tên sản phẩm và ghi cả lô trong một giao dịch. */
export const postSeoApply = (items: readonly SeoApplyItem[]) => apiFetch<SeoApplyResponse>('/admin/catalog-quality/seo/apply', { method: 'POST', body: { items } });

/** Một dòng của `GET /admin/catalog/category-suggestions` (apps/api: CategorySuggestionRow): sản phẩm chưa có danh mục kèm gợi ý. */
export interface CategorySuggestionRow {
  id: string;
  name: string;
  slug: string;
  brand: string;
  thumbnail: string | null;
  hasImage: boolean;
  onSale: boolean;
  /** Gửi lại nguyên văn khi áp dụng: máy chủ trả 409 nếu sản phẩm đã đổi từ lúc đọc. */
  updatedAt: string;
  suggestion: {
    categoryIds: string[];
    confidence: number;
    matches: Array<{ categoryId: string; confidence: number; ruleId: string; rule: string }>;
  };
}

export interface CategorySuggestionList {
  /** Chỉ danh mục lá (gán được). */
  categories: Array<{ id: string; name: string }>;
  items: CategorySuggestionRow[];
  autoMin: number;
  summary: { total: number; onSale: number; autoReady: number; needsReview: number; autoReadyOnSale: number; needsReviewOnSale: number };
  truncated: boolean;
}

export interface CategoryApplyItem {
  productId: string;
  categoryIds: string[];
  expectedUpdatedAt: string;
}

export interface CategoryApplyResponse {
  applied: number;
  items: Array<{ productId: string; categoryIds: string[] }>;
}

export const getCategorySuggestions = () => apiFetch<CategorySuggestionList>('/admin/catalog/category-suggestions', { cache: 'no-store' });

/** Ghi cả lô hoặc không ghi gì: sản phẩm nào đã có danh mục hay vừa bị sửa thì máy chủ trả 409 (CATEGORY_APPLY_STALE) cho cả lô. */
export const postCategoryApply = (items: readonly CategoryApplyItem[]) =>
  apiFetch<CategoryApplyResponse>('/admin/catalog/category-suggestions/apply', { method: 'POST', body: { items } });

export const getAdvisorStats = () => apiFetch<AdvisorStatsDto>('/admin/ai-advisor/stats', { cache: 'no-store' });

export type PancakeZeroPriceKind = 'PRICE_KEPT' | 'NEW_AT_ZERO';

/** Dạng của `GET /admin/catalog-quality/pancake-zero-price` (apps/api: ZeroPriceSummary). */
export interface PancakeZeroPriceDto {
  scope: 'FULL' | 'INCREMENTAL';
  updatedAt: string;
  count: number;
  keptCount: number;
  newCount: number;
  skus: Array<{ pancakeId: string; sku: string; productName: string; kind: PancakeZeroPriceKind; keptPrice: number | null; reportedPrice?: number }>;
  truncated: boolean;
}

export const getPancakeZeroPrice = () => apiFetch<PancakeZeroPriceDto>('/admin/catalog-quality/pancake-zero-price', { cache: 'no-store' });

/**
 * Tải chuỗi CSV về máy. `buildPancakeFixCsv` đã tự thêm BOM UTF-8 nên KHÔNG dùng `downloadCsvFile` của lib/export-csv.ts
 * (nó thêm BOM lần nữa, Excel hiện ký tự lạ ở ô tiêu đề đầu tiên).
 */
export function downloadCsvText(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Thu hồi chậm một nhịp: một số trình duyệt bắt đầu tải sau lệnh click, thu hồi ngay sẽ được tệp rỗng.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ── Sửa sản phẩm hàng loạt (W138): xem trước rồi áp dụng đúng kế hoạch đã xem ──
export type BulkKind = 'VISIBILITY' | 'TAGS' | 'FLASH';
export interface BulkOp {
  kind: BulkKind;
  productIds: string[];
  isActive?: boolean;
  add?: string[];
  remove?: string[];
  title?: string;
  startAt?: string;
  endAt?: string;
  discountPct?: number;
  quota?: number;
}
export interface BulkPlanLine {
  productId: string;
  productName: string;
  variationId: string | null;
  variationName: string | null;
  before: string;
  after: string;
  skip: string | null;
}
export interface BulkPlan {
  kind: BulkKind;
  lines: BulkPlanLine[];
  counts: { total: number; apply: number; skipped: number };
  planHash: string;
}
export interface BulkApplyResult {
  kind: BulkKind;
  applied: number;
  skipped: number;
  saleId?: string;
  failed?: { variationId: string; name?: string; message: string }[];
}
export const postBulkPreview = (op: BulkOp) => apiFetch<BulkPlan>('/admin/catalog-products/bulk/preview', { method: 'POST', body: op });
export const postBulkApply = (op: BulkOp, planHash: string) => apiFetch<BulkApplyResult>('/admin/catalog-products/bulk/apply', { method: 'POST', body: { ...op, planHash } });

// ── Dán danh sách sửa món: mỗi món một giá trị, có sổ và hoàn tác cả lượt (ProductListEditService) ──
export type ListEditKind = 'OCCASION_ADD' | 'OCCASION_REMOVE' | 'VISIBILITY' | 'CATEGORY' | 'DESCRIPTION';
export interface ListEditLine {
  line: number;
  code: string;
  productId: string | null;
  productName: string | null;
  before: string;
  after: string;
  status: 'CHANGE' | 'SAME' | 'ERROR';
  reason: string | null;
}
export interface ListEditPlan {
  kind: ListEditKind;
  lines: ListEditLine[];
  counts: { total: number; change: number; same: number; error: number };
  planHash: string;
}
export interface ListEditIssue {
  line: number;
  productName: string;
  reason: string;
}
export interface ListEditRun {
  id: string;
  kind: string;
  actorName: string | null;
  total: number;
  planned: number;
  applied: number;
  conflicts: number;
  createdAt: string;
  /** null = lượt dừng giữa chừng hoặc đang ghi. */
  finishedAt: string | null;
  undoneAt: string | null;
  /** Dòng lần hoàn tác trước phải giữ bản mới; lượt còn hoàn tác tiếp được. */
  undoSkipped: number;
}
export interface ListEditRunLine {
  line: number;
  productId: string;
  productName: string;
  before: string;
  after: string;
  state: string;
  reason: string | null;
}
/** Vài nghìn món ghi theo từng lô nên lâu hơn hạn chờ mặc định. */
export const LIST_EDIT_TIMEOUT_MS = 180_000;
const LIST_EDITS = '/admin/product-list-edits';
export const postListEditPreview = (kind: ListEditKind, text: string) => apiFetch<ListEditPlan>(`${LIST_EDITS}/preview`, { method: 'POST', body: { kind, text }, timeoutMs: LIST_EDIT_TIMEOUT_MS });
export const postListEditApply = (kind: ListEditKind, text: string, planHash: string) =>
  apiFetch<{ id: string; applied: number; conflicts: ListEditIssue[] }>(`${LIST_EDITS}/apply`, { method: 'POST', body: { kind, text, planHash }, timeoutMs: LIST_EDIT_TIMEOUT_MS });
export const postListEditUndo = (id: string) => apiFetch<{ id: string; undone: number; skipped: ListEditIssue[] }>(`${LIST_EDITS}/${encodeURIComponent(id)}/undo`, { method: 'POST', timeoutMs: LIST_EDIT_TIMEOUT_MS });
export const getListEditRuns = () => apiFetch<ListEditRun[]>(LIST_EDITS, { cache: 'no-store' });
export const getListEditLines = (id: string) => apiFetch<ListEditRunLine[]>(`${LIST_EDITS}/${encodeURIComponent(id)}/lines`, { cache: 'no-store' });
