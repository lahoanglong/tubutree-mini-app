import { BadRequestException } from '@nestjs/common';
import { BLANKS } from '../../common/mask-name';
import { maskPhoneLikeRuns, maskVnPhonesInText } from '../../common/mask-pii';
import { containsBannedContent, DEFAULT_BANNED_KEYWORDS, LINK_WHITELIST_DOMAINS } from '../feed/content-filter';

export const COMMENT_MIN = 2;
export const COMMENT_MAX = 1000;

export type CommentHold = 'banned' | 'link' | 'spam' | null;

const HTML_TAG = /<\/?[a-z!][^>]*>/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const EMAIL_MASK = '[email đã ẩn]';
/** Ký tự vô hình: nhóm Cf, mọi ký tự "bỏ qua khi hiển thị" (CGJ, chọn dạng, phụ âm đệm Hangul, soft hyphen, zero-width) và danh sách BLANKS của mask-name (có ô braille trống U+2800, không thuộc nhóm nào ở trên). Bỏ hẳn (không đổi thành dấu cách) để từ cấm bị chèn ký tự vẫn khớp. */
const BLANK_CHARS = `${BLANKS.join('')}\u{1D159}`;
/** Bỏ mọi ký tự vô hình TRỪ U+FE0F (chọn dạng emoji) và U+200D (nối emoji): hai ký tự đó xử lý riêng để không phá emoji (❤️, 👨‍👩‍👧). */
const INVISIBLE_CHARS = new RegExp(`(?![\\uFE0F\\u200D])[\\p{Cf}\\p{Default_Ignorable_Code_Point}${BLANK_CHARS}]`, 'gu');
/** VS16 chỉ giữ khi đứng ngay sau emoji dạng hình (chữ số và # * không phải emoji dạng hình, nên "1️⃣" và số điện thoại xen VS16 vẫn bị bỏ). */
const STRAY_VS16 = /(?<!\p{Extended_Pictographic})\uFE0F/gu;
/** ZWJ chỉ giữ khi nối hai emoji hình (đứng sau emoji, có thể kèm VS16, và đứng trước emoji). */
const STRAY_ZWJ = /\u200D(?!\p{Extended_Pictographic})|(?<!\p{Extended_Pictographic}\uFE0F?)\u200D/gu;
/** Ký tự trắng NHÌN THẤY được (khác ký tự vô hình): trông như dấu cách nên chỉ dùng để dò từ cấm nhiều chữ, không dùng cho chữ lưu. */
const VISIBLE_BLANKS = new RegExp(`[${BLANK_CHARS}]`, 'gu');
/** Chữ số vòng tròn đen ⓿ ❶–❾ không được NFKC đổi về số. */
const NEGATIVE_CIRCLED: Record<string, string> = { '\u24FF': '0', '\u2776': '1', '\u2777': '2', '\u2778': '3', '\u2779': '4', '\u277A': '5', '\u277B': '6', '\u277C': '7', '\u277D': '8', '\u277E': '9' };
const NEGATIVE_CIRCLED_RE = /[\u24FF\u2776-\u277E]/g;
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
      const hasPath = text[m.index! + m[0].length] === '/';
      // Có đường dẫn hay www.: luôn giữ (t.Me/..., T.ME/..., evil.Co/x không được lọt vì viết hoa).
      if (!hasPath && !host.startsWith('www.')) {
        const label = parts[parts.length - 2]!;
        const rawTld = original.slice(original.lastIndexOf('.') + 1);
        // Chỉ đuôi Title-case ("shop.Me", "xong.To") mới là chữ Việt không dấu đầu câu; ".CO", ".ME" viết hoa hết vẫn giữ.
        const titleCase = rawTld.length >= 2 && rawTld[0] !== rawTld[0]!.toLowerCase() && rawTld.slice(1) === rawTld.slice(1).toLowerCase();
        // Nhãn có chữ số ('Lua88.Co') không phải chữ Việt: không được hưởng miễn Title-case.
        const lettersOnly = /^[a-z]+$/.test(label);
        if (label.length < 4 || (titleCase && lettersOnly)) continue;
      }
    }
    return true;
  }
  return false;
}

/** Dấu hiệu chữ rác của người gõ lung tung hay bot: một ký tự lặp từ 8 lần ("aaaaaaaa", "!!!!!!!!"), một từ lặp liền từ 5 lần, hoặc viết hoa gần hết một đoạn dài (từ 20 chữ cái). Không từ chối, chỉ giữ chờ duyệt. */
export function looksLikeSpam(text: string): boolean {
  if (/(\S)\1{7,}/u.test(text)) return true;
  if (/(?:^|\s)(\S{2,})(?:\s+\1){4,}(?=\s|$)/iu.test(text)) return true;
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length >= 20) {
    const upper = letters.filter((ch) => ch !== ch.toLowerCase()).length;
    if (upper / letters.length >= 0.8) return true;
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
  const normalized = typeof raw === 'string' ? raw.normalize('NFKC').replace(NEGATIVE_CIRCLED_RE, (c) => NEGATIVE_CIRCLED[c]!) : '';
  const stripped = (t: string) => t.replace(INVISIBLE_CHARS, '').replace(STRAY_VS16, '').replace(STRAY_ZWJ, '').replace(MARKS_AFTER_DIGIT, '$1');
  // Chữ lưu: bỏ HẲN ký tự vô hình (đổi thành dấu cách sẽ tách từ và lọt bộ lọc từ cấm một chữ).
  const cleaned = stripped(normalized);
  const text = stripHtml(cleaned).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length < COMMENT_MIN) throw new BadRequestException(`Bình luận cần ít nhất ${COMMENT_MIN} ký tự.`);
  const tooLong = () => new BadRequestException(`Bình luận tối đa ${COMMENT_MAX.toLocaleString('vi-VN')} ký tự.`);
  if (text.length > COMMENT_MAX) throw tooLong();
  // Từ cấm xét trên chữ đã bỏ link (để lý do đúng), link ngoài whitelist xét riêng bằng danh sách từ cấm rỗng; từ cấm đứng trước.
  // Từ cấm nhiều chữ có thể bị tách bằng ký tự trắng nhìn thấy được (⠀, ㅤ) hay dấu cách đôi: dò cả bản đã bỏ hẳn lẫn bản đổi ký tự trắng thành dấu cách, gộp khoảng trắng.
  const forWords = (t: string) => t.replace(/https?:\/\/\S+/gi, ' ').replace(/\s+/g, ' ');
  const spaced = stripHtml(stripped(normalized.replace(VISIBLE_BLANKS, ' ')));
  const wordHit = containsBannedContent(forWords(text), bannedKeywords) || containsBannedContent(forWords(spaced), bannedKeywords);
  const linkHit = containsBannedContent(text, []) || hasForeignBareDomain(text.replace(EMAIL, ' '));
  const hold: CommentHold = wordHit ? 'banned' : linkHit ? 'link' : looksLikeSpam(text) ? 'spam' : null;
  const body = maskPhoneLikeRuns(maskVnPhonesInText(text)).replace(EMAIL, EMAIL_MASK);
  // Che email làm chữ dài ra: kiểm lại độ dài của chữ SẼ LƯU (nếu không Prisma ném lỗi cột VarChar(1000) thành 500).
  if (body.length > COMMENT_MAX) throw tooLong();
  return { body, hold };
}
