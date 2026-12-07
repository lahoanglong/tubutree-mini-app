import { BadRequestException } from '@nestjs/common';
import { maskPhoneLikeRuns, maskVnPhonesInText } from '../../common/mask-pii';
import { containsBannedContent, DEFAULT_BANNED_KEYWORDS } from '../feed/content-filter';

export const COMMENT_MIN = 2;
export const COMMENT_MAX = 1000;

export type CommentHold = 'banned' | 'link' | null;

const HTML_TAG = /<\/?[a-z!][^>]*>/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const EMAIL_MASK = '[email đã ẩn]';

/** Bỏ thẻ HTML lặp tới khi hết đổi (một lượt không đủ cho thẻ lồng như `<<b>script>`); chữ còn "<" hay ">" lẻ vẫn là chữ thuần, nơi hiển thị thoát ký tự. */
function stripHtml(text: string): string {
  let out = text;
  for (let i = 0; i < 5; i += 1) {
    const next = out.replace(HTML_TAG, '');
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * Chữ bình luận bài Cẩm nang: bỏ HTML, gộp dòng trống, kiểm độ dài 2–1000, quyết định có giữ lại chờ duyệt không (từ cấm hoặc link ngoài whitelist,
 * xét trên chữ đã làm sạch TRƯỚC khi che), rồi che SĐT và email. Chữ trả về là chữ SẼ LƯU: số thô không bao giờ vào bảng. Không từ chối vì từ cấm/link:
 * giữ lại để người thật không bị mắng nhầm, admin duyệt sau.
 */
export function prepareCommentBody(raw: unknown, bannedKeywords: readonly string[] = DEFAULT_BANNED_KEYWORDS): { body: string; hold: CommentHold } {
  const text = typeof raw === 'string' ? stripHtml(raw).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : '';
  if (text.length < COMMENT_MIN) throw new BadRequestException(`Bình luận cần ít nhất ${COMMENT_MIN} ký tự.`);
  if (text.length > COMMENT_MAX) throw new BadRequestException(`Bình luận tối đa ${COMMENT_MAX.toLocaleString('vi-VN')} ký tự.`);
  // Từ cấm xét trên chữ đã bỏ link (để lý do đúng), link ngoài whitelist xét riêng bằng danh sách từ cấm rỗng; từ cấm đứng trước.
  const wordHit = containsBannedContent(text.replace(/https?:\/\/\S+/gi, ' '), bannedKeywords);
  const hold: CommentHold = wordHit ? 'banned' : containsBannedContent(text, []) ? 'link' : null;
  const body = maskPhoneLikeRuns(maskVnPhonesInText(text)).replace(EMAIL, EMAIL_MASK);
  return { body, hold };
}
