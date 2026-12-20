/**
 * Quét vệ sinh dữ liệu catalog (admin): máy chủ quét định kỳ mọi sản phẩm đang bán của Tubu Tree, khu Thực phẩm, khu Hoa và gian hàng đối tác khác,
 * ghi lỗi còn mở vào bảng `catalog_hygiene_issues`. Màn admin chỉ đọc bảng đó, không tự quét lại mỗi lần mở.
 */

export const CATALOG_HYGIENE_ZONES = ['tubu', 'food', 'flower', 'partner'] as const;
export type CatalogHygieneZone = (typeof CATALOG_HYGIENE_ZONES)[number];

/** Thứ tự = mức nặng: giá lỗi và thiếu biến thể làm khách không mua được, ảnh vỡ làm mất niềm tin, mô tả ngắn chỉ kém thuyết phục. */
export const CATALOG_HYGIENE_KINDS = ['zero_price', 'no_variation', 'broken_image', 'short_description'] as const;
export type CatalogHygieneKind = (typeof CATALOG_HYGIENE_KINDS)[number];

export const CATALOG_HYGIENE_ZONE_LABELS: Record<CatalogHygieneZone, string> = {
  tubu: 'Tubu Tree',
  food: 'Thực phẩm',
  flower: 'Hoa',
  partner: 'Đối tác khác',
};

export const CATALOG_HYGIENE_KIND_LABELS: Record<CatalogHygieneKind, string> = {
  zero_price: 'Giá 0đ',
  no_variation: 'Thiếu biến thể',
  broken_image: 'Ảnh vỡ',
  short_description: 'Mô tả ngắn',
};

/** Mô tả (đã bỏ thẻ HTML, gộp khoảng trắng) ngắn hơn số ký tự này thì bị coi là mô tả ngắn. */
export const CATALOG_HYGIENE_SHORT_DESC_MIN = 80;
export const CATALOG_HYGIENE_PAGE_MAX = 100;
export const CATALOG_HYGIENE_PAGE_DEFAULT = 30;

export type CatalogHygieneScanStatus = 'running' | 'ok' | 'failed';
export type CatalogHygieneScanTrigger = 'cron' | 'manual';

export interface CatalogHygieneScanDto {
  id: string;
  status: CatalogHygieneScanStatus;
  trigger: CatalogHygieneScanTrigger;
  startedAt: string;
  finishedAt: string | null;
  productsScanned: number;
  imagesChecked: number;
  /** Số link ảnh không tải thử qua mạng vì vượt trần một lượt quét (vẫn kiểm dạng link). */
  imagesSkipped: number;
  issuesFound: number;
}

export interface CatalogHygieneIssueDto {
  id: string;
  productId: string;
  productName: string;
  productSlug: string;
  zone: CatalogHygieneZone;
  kind: CatalogHygieneKind;
  /** Một câu cho admin: ảnh nào hỏng, SKU nào giá lỗi, mô tả dài bao nhiêu ký tự. Không chứa dữ liệu khách. */
  detail: string;
  firstSeenAt: string;
}

export interface CatalogHygieneCounts {
  total: number;
  byZone: Record<CatalogHygieneZone, number>;
  /** Tính trong khu đang lọc, để số trên chip loại lỗi khớp danh sách hiện ra. */
  byKind: Record<CatalogHygieneKind, number>;
}

export interface CatalogHygieneResponse {
  /** Lượt quét đã kết thúc gần nhất (null = chưa quét lần nào). */
  lastScan: CatalogHygieneScanDto | null;
  /** Đang có lượt quét chạy thì màn hiện trạng thái và hỏi lại sau ít giây. */
  running: boolean;
  counts: CatalogHygieneCounts;
  issues: CatalogHygieneIssueDto[];
  nextCursor: string | null;
}

export interface CatalogHygieneScanStartResponse {
  /** false = đã có lượt quét đang chạy, không mở lượt mới. */
  started: boolean;
}
