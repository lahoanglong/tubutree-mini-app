import { registerDecorator, type ValidationOptions } from 'class-validator';
import { normalizeTrackingCode } from '../external-points/external-order.mapper';

/** Sàn có gian hàng chính hãng của Tubu Tree; đánh giá nhập từ đây mang `source` tương ứng (APP là đánh giá viết trong app). */
export const EXTERNAL_REVIEW_SOURCES = ['SHOPEE', 'LAZADA', 'TIKTOK', 'TIKI'] as const;
export type ExternalReviewSource = (typeof EXTERNAL_REVIEW_SOURCES)[number];

/** Số ảnh tối đa của một đánh giá nhập (sàn cho tối đa 6–9 ảnh). */
export const EXTERNAL_REVIEW_MAX_IMAGES = 9;

/** Số đánh giá tối đa mỗi lần nhập: cả lô ghi trong một transaction. */
export const EXTERNAL_REVIEW_IMPORT_MAX = 500;

/**
 * Host ảnh nhận cho đánh giá nhập: CDN ảnh của từng sàn và Cloudinary (ảnh admin tải lại). Khớp đúng host hoặc tên miền con của nó, để
 * chuỗi kiểu `shopee.vn.evil.com` không lọt. Ảnh hiện công khai ở trang sản phẩm nên không nhận host lạ, http hay data URL.
 */
export const EXTERNAL_REVIEW_IMAGE_HOSTS: readonly string[] = [
  // Shopee
  'susercontent.com',
  'shopee.vn',
  'shopeemobile.com',
  // Lazada
  'slatic.net',
  'lazcdn.com',
  'alicdn.com',
  // TikTok Shop
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'ibyteimg.com',
  'byteimg.com',
  // Tiki
  'tikicdn.com',
  // Ảnh admin tải lại lên Cloudinary
  'res.cloudinary.com',
];

const URL_MAX = 2048;

export function isExternalReviewImageUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > URL_MAX) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return EXTERNAL_REVIEW_IMAGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

export function IsExternalReviewImageUrl(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isExternalReviewImageUrl',
      target: object.constructor,
      propertyName,
      options: { message: 'Ảnh đánh giá phải là đường dẫn https từ CDN của sàn (Shopee, Lazada, TikTok Shop, Tiki) hoặc Cloudinary.', ...validationOptions },
      validator: { validate: (value: unknown) => isExternalReviewImageUrl(value) },
    });
  };
}

/**
 * Khoá nhập lại của một đánh giá: `<SÀN>:<mã phía sàn>`. Mã số của hai sàn có thể trùng nhau nên khoá luôn mang tên sàn; mã đã có sẵn
 * tiền tố của đúng sàn đó thì giữ nguyên (nhập lại tệp đã xuất từ chính API này không thành `SHOPEE:SHOPEE:…`).
 */
export function externalReviewKey(source: ExternalReviewSource, externalReviewId: string): string {
  const id = externalReviewId.trim();
  return id.startsWith(`${source}:`) ? id : `${source}:${id}`;
}

/**
 * Phân loại hiển thị cạnh đánh giá. `variantLabel` nhập từ sàn thường là DANH SÁCH mọi lựa chọn của tin (nối bằng "|"), không phải thứ khách
 * đã mua: ghi "Phân loại: Cam|Bạc Hà|Lau sàn…" cạnh một đánh giá là sai. Chỉ khi nhãn là MỘT lựa chọn mới hiện.
 */
export function buyerVariantLabel(variantLabel: string | null | undefined): string | null {
  const v = variantLabel?.trim();
  return v && !v.includes('|') ? v : null;
}

/** Mã đơn trên sàn để so khớp, cùng cách chuẩn hoá với mã đã lưu ở external_orders (chữ hoa, bỏ khoảng trắng/gạch; A-Z0-9 dài 8–30). Sai dạng thì rỗng. */
export const normalizeMarketplaceOrderSn = (sn: string | null | undefined): string => normalizeTrackingCode(sn) ?? '';

/** Trạng thái đơn ngoài đủ để coi người viết đánh giá là "đã mua": đã giao (kể cả trả một phần). Đơn huỷ, chưa giao xong hay trả hết thì không. */
const BOUGHT_ORDER_STATUSES: readonly string[] = ['DELIVERED', 'PARTIAL_RETURN'];

/** Đơn ngoài (bảng external_orders) có chứng minh đánh giá của `source` là của người đã mua không: đơn sàn, đúng sàn, đã giao. */
export function isBoughtMarketplaceOrder(order: { source: string; channel: string | null; status: string }, source: ExternalReviewSource): boolean {
  return order.source === 'MARKETPLACE' && (order.channel ?? '').toUpperCase() === source && BOUGHT_ORDER_STATUSES.includes(order.status);
}
