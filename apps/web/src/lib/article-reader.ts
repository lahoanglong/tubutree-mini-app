import { articlePlainText, parseArticleHtml } from '@tubutree/shared-types';

/**
 * Tiện ích đọc bài Cẩm nang ở web: thời gian đọc ước tính, mục lục. Chỉ là ước tính thô để khách biết bài dài ngắn, không phải số đo.
 */

/** Tốc độ đọc giả định (từ mỗi phút) cho tiếng Việt; chỉ để ước tính "N phút đọc". */
export const READING_WORDS_PER_MINUTE = 200;

/** Số phút đọc ước tính của thân bài HTML (đếm từ trong chữ khách thấy, làm tròn lên, tối thiểu 1). */
export function articleReadingMinutes(bodyHtml: string): number {
  const text = articlePlainText(parseArticleHtml(bodyHtml));
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / READING_WORDS_PER_MINUTE));
}
