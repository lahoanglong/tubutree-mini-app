import { BadRequestException } from '@nestjs/common';
import { BLANKS } from '../../common/mask-name';
import { maskPhoneLikeRuns, maskVnPhonesInText } from '../../common/mask-pii';
import { containsBannedContent, DEFAULT_BANNED_KEYWORDS, LINK_WHITELIST_DOMAINS } from '../feed/content-filter';

export const COMMENT_MIN = 2;
export const COMMENT_MAX = 1000;

export type CommentHold = 'banned' | 'link' | null;

const HTML_TAG = /<\/?[a-z!][^>]*>/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const EMAIL_MASK = '[email đã ẩn]';
/** Ký tự vô hình: nhóm Cf, mọi ký tự "bỏ qua khi hiển thị" (CGJ, chọn dạng, phụ âm đệm Hangul, soft hyphen, zero-width) và danh sách BLANKS của mask-name (có ô braille trống U+2800, không thuộc nhóm nào ở trên). Bỏ hẳn (không đổi thành dấu cách) để từ cấm bị chèn ký tự vẫn khớp. */
const INVISIBLE_CHARS = new RegExp(`[\\p{Cf}\\p{Default_Ignorable_Code_Point}${BLANKS.join('')}]`, 'gu');
/** Dấu kết hợp đứng sau chữ số (tiếng Việt chỉ gắn dấu sau chữ cái): bỏ để không chen vào giữa dãy số điện thoại. */
const MARKS_AFTER_DIGIT = /(\p{Nd})\p{M}+/gu;
const COMMON_TLDS = 'com|net|org|vn|me|ly|xyz|info|io|co|app|top|club|site|online|shop|link|cc|tk|gl|be|biz|store|live|us|asia|pw|ws|in|ru|cn|tv|fun|vip|icu|click|gg|to|id|sh';
/** Tên miền trần (không http://): đuôi phổ biến, hoặc đuôi bất kỳ khi có đường dẫn "/…" theo sau. Không dính email (đứng sau "@") và không dính chữ có dấu. */
const BARE_DOMAIN = new RegExp(`(?<![@\\w.-])((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:(?:${COMMON_TLDS})(?![a-z0-9-])|[a-z]{2,}(?=/\\S)))`, 'gi');

/** Đuôi trùng chữ Việt không dấu ("shop.Me", "qua.co"): chỉ coi là tên miền khi có "/", "www." hoặc nhãn từ 4 ký tự, và không có chữ hoa ngay sau dấu chấm. */
const COLLIDING_TLDS = new Set(['co', 'me', 'to', 'in', 'be', 'us', 'id']);

function hasForeignBareDomain(text: string): boolean {
  for (const m of text.matchAll(BARE_DOMAIN)) {
    const original = m[1]!;
    const host = original.toLowerCase();
    if (LINK_WHITELIST_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) continue;
    const parts = host.split('.');
    const tld = parts[parts.length - 1]!;
    if (COLLIDING_TLDS.has(tld)) {
      const label = parts[parts.length - 2]!;
      const hasPath = text[m.index! + m[0].length] === '/';
      const afterDot = original.slice(original.lastIndexOf('.') + 1)[0]!;
      const upper = afterDot !== afterDot.toLowerCase();
      if (upper || !(hasPath || host.startsWith('www.') || label.length >= 4)) continue;
    }
    return true;
  }
  return false;
}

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
  // NFKC và bỏ ký tự định dạng (zero-width, bidi, fullwidth) TRƯỚC mọi bước: mọi kiểm tra và chữ lưu cùng nhìn một chuỗi.
  const normalized = typeof raw === 'string' ? raw.normalize('NFKC').replace(INVISIBLE_CHARS, '').replace(MARKS_AFTER_DIGIT, '$1') : '';
  const text = stripHtml(normalized).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length < COMMENT_MIN) throw new BadRequestException(`Bình luận cần ít nhất ${COMMENT_MIN} ký tự.`);
  const tooLong = () => new BadRequestException(`Bình luận tối đa ${COMMENT_MAX.toLocaleString('vi-VN')} ký tự.`);
  if (text.length > COMMENT_MAX) throw tooLong();
  // Từ cấm xét trên chữ đã bỏ link (để lý do đúng), link ngoài whitelist xét riêng bằng danh sách từ cấm rỗng; từ cấm đứng trước.
  const wordHit = containsBannedContent(text.replace(/https?:\/\/\S+/gi, ' '), bannedKeywords);
  const linkHit = containsBannedContent(text, []) || hasForeignBareDomain(text.replace(EMAIL, ' '));
  const hold: CommentHold = wordHit ? 'banned' : linkHit ? 'link' : null;
  const body = maskPhoneLikeRuns(maskVnPhonesInText(text)).replace(EMAIL, EMAIL_MASK);
  // Che email làm chữ dài ra: kiểm lại độ dài của chữ SẼ LƯU (nếu không Prisma ném lỗi cột VarChar(1000) thành 500).
  if (body.length > COMMENT_MAX) throw tooLong();
  return { body, hold };
}
