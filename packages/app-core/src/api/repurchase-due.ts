import type { HttpClient } from '../http';

/** Cùng dạng `RepurchaseDueItem` ở apps/api/src/modules/orders/repurchase-due.service.ts. */
export interface RepurchaseDueItemDTO {
  /** `orderId:variationId`: khoá ẩn thẻ 14 ngày ở máy khách. */
  key: string;
  /** Số ngày lịch VN từ lúc khách nhận đơn. */
  days: number;
  /** Tên sản phẩm khách đã nhận. */
  boughtName: string;
  /** `refill`: gói Refill ghép cặp của chai đã mua; `same`: đúng phân loại đã mua. */
  kind: 'refill' | 'same';
  variationId: string;
  productId: string;
  slug: string;
  productName: string;
  variationName: string;
  thumbnail: string | null;
  /** Giá giỏ sẽ tính cho 1 món (đồng). */
  price: number;
  listPrice: number;
  /** Chỉ khi máy chủ bật chế độ mua lặp: số đơn đã giao khác nhau khách mua món này (từ 2 trở lên). */
  buyCount?: number;
}

/**
 * GET /me/repurchase-due. Cả hai cờ `retention.repurchase_due_card_enabled` và `retention.refill_21d_reminder_enabled` tắt, không có món hay lỗi đọc:
 * `{ item: null }`. `scanDays` (w55-01) chỉ có khi không có món theo đơn trực tiếp: số ngày lịch VN từ lúc đơn sàn đã quét gần nhất giao xong, nằm trong chu kỳ
 * Refill mặc định và khách chưa đặt gì từ đó. Đơn sàn không có dòng sản phẩm nên máy chủ không chọn được món; máy khách ghép gói Refill của trang Tiết kiệm.
 */
export interface RepurchaseDueDTO {
  item: RepurchaseDueItemDTO | null;
  scanDays?: number;
}

/** Riêng một gốc khoá: không nằm dưới ['me'] (Vườn Xanh làm mới ['me'] sau mỗi lần tưới, thẻ không đổi theo đó). */
export const REPURCHASE_DUE_KEY = ['repurchase-due'] as const;

const isText = (v: unknown, max = 500): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const isMoney = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

/** Body lạ (API cũ chưa có route, route khác trả nhầm) thì không có thẻ, không ném: thẻ chỉ là gợi ý. */
export function parseRepurchaseDue(body: unknown): RepurchaseDueDTO {
  const raw = body as { item?: Partial<RepurchaseDueItemDTO> | null; scanDays?: unknown } | null | undefined;
  const i = raw?.item;
  const scanDays = typeof raw?.scanDays === 'number' && Number.isInteger(raw.scanDays) && raw.scanDays >= 1 ? raw.scanDays : null;
  if (
    !i ||
    !isText(i.key, 120) ||
    typeof i.days !== 'number' ||
    !Number.isInteger(i.days) ||
    i.days < 1 ||
    !isText(i.boughtName) ||
    (i.kind !== 'refill' && i.kind !== 'same') ||
    !isText(i.variationId, 64) ||
    !isText(i.productId, 64) ||
    !isText(i.slug) ||
    !isText(i.productName) ||
    typeof i.variationName !== 'string' ||
    (i.thumbnail != null && typeof i.thumbnail !== 'string') ||
    !isMoney(i.price) ||
    !isMoney(i.listPrice)
  ) {
    // `scanDays` chỉ có nghĩa khi không có món theo đơn trực tiếp; món hợp lệ thì bỏ qua nó.
    return scanDays === null ? { item: null } : { item: null, scanDays };
  }
  return {
    item: {
      key: i.key,
      days: i.days,
      boughtName: i.boughtName,
      kind: i.kind,
      variationId: i.variationId,
      productId: i.productId,
      slug: i.slug,
      productName: i.productName,
      variationName: i.variationName,
      thumbnail: i.thumbnail ?? null,
      price: i.price,
      listPrice: i.listPrice,
      ...(typeof i.buyCount === 'number' && Number.isInteger(i.buyCount) && i.buyCount >= 2 ? { buyCount: i.buyCount } : {}),
    },
  };
}

export const fetchRepurchaseDue = async (http: HttpClient): Promise<RepurchaseDueDTO> => parseRepurchaseDue(await http.get<unknown>('/me/repurchase-due'));

/** Chỉ bật khi đã đăng nhập (nơi gọi đặt `enabled`). Không thử lại: thẻ là gợi ý, lỗi thì không hiện. */
export const repurchaseDueQuery = (http: HttpClient) => ({
  queryKey: REPURCHASE_DUE_KEY,
  queryFn: () => fetchRepurchaseDue(http),
  staleTime: 5 * 60_000,
  retry: false,
});
