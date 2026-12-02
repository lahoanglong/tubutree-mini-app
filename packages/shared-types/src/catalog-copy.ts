/**
 * Hợp đồng API của bàn làm việc chất lượng catalog (W126) và thống kê AI tư vấn (W127). Chỉ kiểu và hằng; logic ở API và app-core.
 *
 * - `GET  /admin/catalog-quality/audit`       → `CatalogAuditResponse` (ADMIN; mọi sản phẩm kể cả đang ẩn, kèm biến thể)
 * - `POST /admin/catalog-quality/copy-drafts` body `{ ids }` (1..`COPY_DRAFT_MAX_BATCH`) → `CopyDraftsResponse` (ADMIN; không ghi DB)
 * - `POST /admin/catalog-quality/copy-approve` body `{ items }` (1..`COPY_DRAFT_MAX_BATCH`) → `CopyApproveResponse` (ADMIN; ghi DB sau khi lọc lại phía máy chủ)
 * - `POST /admin/catalog-quality/:id/extract-ingredients` body `{ image }` (data URL JPEG/PNG/WebP, tối đa 5 MB) → `IngredientsFromImageResponse` (ADMIN; AI đọc nhãn bao bì, KHÔNG ghi DB; 503 tiếng Việt khi chưa có khoá AI)
 * - `POST /admin/catalog-quality/:id/ingredients` body `{ ingredients }` (1..20 tên) → `IngredientsSaveResponse` (ADMIN; chỉ NỐI thêm tên mới vào cột `ingredients`, cùng bộ chặn với duyệt mô tả)
 * - `GET  /admin/ai-advisor/stats`            → `AdvisorStatsDto` (ADMIN; bộ đếm trong bộ nhớ của instance API)
 */
export const COPY_DRAFT_MAX_BATCH = 10;

export interface CatalogAuditVariationDto {
  id: string;
  pancakeId: string | null;
  sku: string;
  name: string;
  stock: number;
  retailPrice: number;
  /** Giá đang bán khi có giảm giá; null là bán theo `retailPrice`. API cũ chưa trả thì thiếu. */
  salePrice?: number | null;
  isActive: boolean;
}

/** Nhãn hàng của một sản phẩm, đủ để gom SKU thiếu thành phần theo nhãn và soạn tin nhờ nhãn gửi INCI. */
export interface CatalogAuditBrandDto {
  /** Tên trong bảng `brands` khi sản phẩm đã gắn nhãn, không thì chuỗi `products.brand` đồng bộ từ Pancake. */
  name: string;
  /** Chỉ có khi sản phẩm đã gắn bảng `brands`. */
  slug: string | null;
}

export interface CatalogAuditProductDto {
  id: string;
  slug: string;
  name: string;
  pancakeId: string | null;
  isActive: boolean;
  /** `null`: sản phẩm chưa có tên nhãn hàng nào. API cũ chưa trả thì thiếu. */
  brand?: CatalogAuditBrandDto | null;
  thumbnail: string | null;
  /** Mô tả gốc trong DB (chưa bù chữ dự phòng). */
  description: string;
  shortDesc: string | null;
  /** `ingredients` trong DB có ít nhất một tên thật. */
  hasIngredients: boolean;
  /** `storyConfig` đã lưu từ Story Studio; `false` là cột NULL, trang khách dùng kịch bản mẫu theo slug hoặc tự sinh. API cũ chưa trả thì thiếu. */
  hasStoryConfig?: boolean;
  /** Còn ít nhất một biến thể đang bán và còn hàng (cùng nghĩa với `inStock` của danh sách công khai). */
  inStock: boolean;
  variations: CatalogAuditVariationDto[];
}

export interface CatalogAuditResponse {
  products: CatalogAuditProductDto[];
  /** `true` nếu catalog vượt trần đọc của máy chủ và danh sách đã bị cắt. */
  truncated: boolean;
}

export type CopyDraftSource = 'ai' | 'fallback';

export interface CopyDraft {
  id: string;
  slug: string;
  name: string;
  shortDesc: string;
  description: string;
  /** Chỉ tên thành phần; lưu vào DB thành `[{ name }]`. */
  ingredients: string[];
  /** `ai`: model soạn; `fallback`: chữ dự phòng đã duyệt trong `@tubutree/shared-types` (AI chưa cấu hình, lỗi, hoặc mọi câu bị bộ chặn bỏ). */
  source: CopyDraftSource;
  /** Câu/thành phần bị bộ chặn tuyên bố bỏ, và lý do khác (vd "AI lỗi, dùng chữ dự phòng"), tiếng Việt, để admin đọc. */
  warnings: string[];
}

export interface CopyDraftsResponse {
  drafts: CopyDraft[];
  /** Sản phẩm không soạn được (không thấy, của đối tác, không có chữ dự phòng khi AI không dùng được...). */
  failed: { id: string; reason: string }[];
}

export interface CopyApproveItem {
  id: string;
  shortDesc: string;
  description: string;
  ingredients: string[];
}

export interface CopyApproveResponse {
  saved: string[];
  /** Bị chặn: còn tuyên bố cấm sau khi lọc lại, nội dung rỗng, hay sản phẩm của đối tác/không tồn tại. */
  rejected: { id: string; reasons: string[] }[];
}

export interface IngredientsFromImageResponse {
  id: string;
  /** false: ảnh mờ, không phải bao bì hoặc không có mục Thành phần; `ingredients` rỗng và `warnings` nói rõ. */
  readable: boolean;
  /** Bản nháp tên thành phần đọc từ nhãn (có thể nhiều hơn trần lưu); admin phải xem và sửa trước khi lưu. */
  ingredients: string[];
  /** Điều bộ chặn lúc lưu sẽ từ chối (quá trần, tuyên bố bị chặn...) và lý do không đọc được, tiếng Việt. */
  warnings: string[];
}

export interface IngredientsSaveResponse {
  id: string;
  /** Tên thành phần sau khi lưu (gồm cả các dòng đã có từ trước). */
  ingredients: string[];
  /** Số tên mới được nối thêm; 0 khi mọi tên đã có sẵn. */
  added: number;
}

export interface AdvisorStatsDto {
  /** ISO: lúc API khởi động; bộ đếm tính từ đây (khởi động lại là về 0). */
  since: string;
  /** Lượt hỏi hợp lệ đã xử lý (không tính lượt bị từ chối vì câu hỏi rỗng). */
  total: number;
  /** Lượt LLM trả lời. */
  ok: number;
  /** Lượt trả lời dự phòng: LLM lỗi/chậm/bận, đã chạm trần hỏi, hay chưa cấu hình. */
  fallback: number;
  /** p95 thời gian một lượt `chat` (mili giây) trên các mẫu gần nhất; `null` nếu chưa có mẫu. */
  latencyP95Ms: number | null;
  latencySamples: number;
  /** Sản phẩm được gợi ý nhiều nhất (cùng một lượt chỉ tính một lần mỗi sản phẩm). Không có dữ liệu bấm: chỉ đo số lần gợi ý. */
  topSkus: { slug: string; name: string; count: number }[];
}
