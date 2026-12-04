import { BadRequestException } from '@nestjs/common';

/** Nút "Hữu ích" ở từng đánh giá (cờ, mặc định TẮT): tắt thì API ghi trả 404, danh sách công khai không trả số lượt và không nhận thứ tự `helpful`. */
export const REVIEW_HELPFUL_ENABLED_KEY = 'reviews.helpful_enabled';
/** Trả lời của shop dưới đánh giá (cờ, mặc định TẮT): tắt thì API ghi trả 404 và danh sách công khai không trả câu trả lời. */
export const REVIEW_SHOP_REPLY_ENABLED_KEY = 'reviews.shop_reply_enabled';

/** Trả lời hàng loạt (cờ, mặc định TẮT, cần cả cờ trả lời): tắt thì route ghi trả 404 và danh sách admin không báo cờ bật. */
export const REVIEW_SHOP_REPLY_BULK_ENABLED_KEY = 'reviews.shop_reply_bulk_enabled';
/** Số đánh giá tối đa cho MỘT lượt trả lời hàng loạt (mỗi khách nhận một tin trong app; trần giữ lượt bấm nhầm không bắn hàng trăm tin). */
export const SHOP_REPLY_BULK_MAX = 20;

export const SHOP_REPLY_MAX = 1000;
/** Tên hiển thị của người trả lời ở bản đầu: chỉ quản trị viên Tubu trả lời nên luôn là tên thương hiệu của shop (không lộ tên nhân viên). */
export const SHOP_REPLY_AUTHOR = 'Tubu Tree';
/** Mỗi khách tối đa chừng này lượt bật "Hữu ích" mới trong 24 giờ (ngoài giới hạn 30 lượt/phút ở controller). */
export const HELPFUL_DAILY_CAP = 300;
export const HELPFUL_MINE_MAX_IDS = 100;

const HTML_TAG = /<\/?[a-z!][^>]*>/gi;
// Đường dẫn ngoài: http(s)://, www., hoặc tên miền kiểu "abc.com/vn" (chống quảng cáo/lừa đảo trong câu trả lời công khai).
const LINK = /(https?:\/\/|www\.|\bbit\.ly|\btinyurl|\b[a-z0-9-]+\.(?:com|net|org|vn|info|biz|xyz|io|me|co|top|shop|store|site|online|click|link)\b)/i;

/** Làm sạch câu trả lời: bỏ thẻ HTML, gộp khoảng trắng đầu cuối; từ chối rỗng, quá dài, có đường dẫn. Trả chữ đã làm sạch. */
export function cleanShopReply(raw: unknown): string {
  // Bỏ thẻ lặp tới khi hết thay đổi: một lượt không đủ cho thẻ lồng (`<<a>script>`). Chữ còn dấu "<" hay ">" lẻ vẫn là chữ thuần, các nơi hiển thị đều thoát ký tự.
  let stripped = typeof raw === 'string' ? raw : '';
  for (let i = 0; i < 5; i++) {
    const next = stripped.replace(HTML_TAG, '');
    if (next === stripped) break;
    stripped = next;
  }
  const text = stripped.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text === '') throw new BadRequestException('Nội dung trả lời không được để trống.');
  if (text.length > SHOP_REPLY_MAX) throw new BadRequestException(`Tối đa ${SHOP_REPLY_MAX.toLocaleString('vi-VN')} ký tự.`);
  if (LINK.test(text)) throw new BadRequestException('Chưa hỗ trợ đường dẫn trong phản hồi.');
  return text;
}

/** Danh sách mã đánh giá của lượt hàng loạt: bỏ trùng và mã rỗng, giữ thứ tự; từ chối rỗng hoặc quá trần (không cắt lặng lẽ). */
export function normalizeBulkReplyIds(raw: unknown): string[] {
  const ids = Array.isArray(raw) ? [...new Set(raw.filter((v): v is string => typeof v === 'string').map((v) => v.trim()).filter((v) => v !== ''))] : [];
  if (ids.length === 0) throw new BadRequestException('Chọn ít nhất một đánh giá để trả lời.');
  if (ids.length > SHOP_REPLY_BULK_MAX) throw new BadRequestException(`Mỗi lượt trả lời tối đa ${SHOP_REPLY_BULK_MAX} đánh giá.`);
  return ids;
}
