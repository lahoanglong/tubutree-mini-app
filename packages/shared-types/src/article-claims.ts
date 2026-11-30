import { MEDICAL_CLAIMS, NATURAL_CLAIMS, PROOF_CLAIMS, hasStandaloneTri, normalizeCopyText, splitSentences } from './copy-claims-guard';

/**
 * Bộ lọc chữ cho bài viết (cẩm nang), hai mức khác với chữ sản phẩm ở `copy-claims-guard.ts`:
 * - CHẶN: lời hứa chữa bệnh, diệt khuẩn, so sánh hơn tuyệt đối. Bài có câu này không đăng được.
 * - CẢNH BÁO: chữ nhạy cảm (y tế, chứng nhận, con số, "tự nhiên") mà bài sức khoẻ vẫn cần nhắc đến. Đăng được khi người duyệt xác nhận từng từ.
 *
 * Gói này vào bundle Mini (WebView cũ): không dùng lookbehind trong regex.
 */
export const ARTICLE_BLOCK_CLAIMS =
  /chữa|điều trị|trị (?:bệnh|mụn|nám|ho|cảm|viêm|sẹo)|khỏi hẳn|kháng khuẩn|diệt khuẩn|sát khuẩn|khử khuẩn|tiệt trùng|trị liệu|giảm đau|hạ sốt|thải độc|detox|tốt nhất|số 1|số một|hàng đầu|tuyệt đối|cam kết|gấp \d+ lần/i;

export interface ArticleClaimFaq {
  q: string;
  a: string;
}

export interface ArticleClaimLevels {
  /** Câu bị chặn, mỗi câu cắt 120 ký tự. */
  block: string[];
  /** Từ/cụm cảnh báo: chữ thường, không trùng, theo thứ tự xuất hiện. Chỉ lấy từ câu không bị chặn. */
  warn: string[];
}

export interface ArticleClaimTextsResult {
  block: { field: string; sentence: string }[];
  warn: string[];
}

const SENTENCE_MAX = 120;

const cutSentence = (s: string): string => (s.length > SENTENCE_MAX ? `${s.slice(0, SENTENCE_MAX - 1)}…` : s);

/** Bản có cờ `g` của regex dùng chung: `exec` ghi `lastIndex` lên chính regex, nên không bao giờ chạy `g` trên bản gốc. */
const withGlobal = (re: RegExp): RegExp => new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);

const WARN_PATTERNS = [MEDICAL_CLAIMS, PROOF_CLAIMS, NATURAL_CLAIMS];

function warnWords(sentence: string): string[] {
  const hits: { index: number; word: string }[] = [];
  for (const base of WARN_PATTERNS) {
    // Quét từng nhóm riêng (không gộp một regex) để cụm của nhóm này không che cụm của nhóm kia; rồi xếp theo vị trí để giữ thứ tự xuất hiện.
    const re = withGlobal(base);
    let m: RegExpExecArray | null;
    while ((m = re.exec(sentence)) !== null) {
      if (m[0] === '') {
        re.lastIndex += 1;
        continue;
      }
      const word = m[0].trim().toLowerCase();
      if (word !== '') hits.push({ index: m.index, word });
    }
  }
  hits.sort((a, b) => a.index - b.index);
  return hits.map((h) => h.word);
}

/** Phân loại từng câu của `text` (đã chuẩn hoá như chữ sản phẩm, cùng cách tách câu): câu dính `ARTICLE_BLOCK_CLAIMS` hay chữ "trị" đứng riêng thì CHẶN; các câu còn lại lấy từ cảnh báo. */
export function articleClaimLevels(text: string): ArticleClaimLevels {
  const block: string[] = [];
  const warn: string[] = [];
  for (const raw of splitSentences(normalizeCopyText(text))) {
    const s = raw.trim();
    if (s === '') continue;
    if (ARTICLE_BLOCK_CLAIMS.test(s) || hasStandaloneTri(s)) {
      block.push(cutSentence(s));
      continue;
    }
    for (const w of warnWords(s)) if (!warn.includes(w)) warn.push(w);
  }
  return { block, warn };
}

/** Chạy `articleClaimLevels` trên từng trường chữ (tiêu đề, mô tả, thân bài, FAQ...), câu chặn mang theo tên trường, từ cảnh báo gộp không trùng theo thứ tự gặp. */
export function articleClaimTexts(fields: readonly { field: string; text: string }[]): ArticleClaimTextsResult {
  const block: { field: string; sentence: string }[] = [];
  const warn: string[] = [];
  for (const { field, text } of fields) {
    const r = articleClaimLevels(text);
    for (const sentence of r.block) block.push({ field, sentence: cutSentence(sentence) });
    for (const w of r.warn) if (!warn.includes(w)) warn.push(w);
  }
  return { block, warn };
}
