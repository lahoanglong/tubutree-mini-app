import { articlePlainText, parseArticleHtml } from './article-html';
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

export interface ArticleClaimTextsResult<F extends string = string> {
  block: { field: F; sentence: string }[];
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
export function articleClaimTexts<F extends string>(fields: readonly { field: F; text: string }[]): ArticleClaimTextsResult<F> {
  const block: { field: F; sentence: string }[] = [];
  const warn: string[] = [];
  for (const { field, text } of fields) {
    const r = articleClaimLevels(text);
    for (const sentence of r.block) block.push({ field, sentence: cutSentence(sentence) });
    for (const w of r.warn) if (!warn.includes(w)) warn.push(w);
  }
  return { block, warn };
}

export interface ArticleClaimProblem {
  field: 'title' | 'description' | 'body' | 'coverAlt' | 'faq';
  /** Câu bị chặn (cắt 120 ký tự) để admin biết sửa chỗ nào. */
  sentence: string;
}

export interface ArticleClaimInput {
  title: string;
  description: string;
  bodyHtml: string;
  coverAlt?: string | null;
  faq?: readonly ArticleClaimFaq[];
}

/**
 * Báo cáo chữ của một bài: quét tiêu đề, mô tả, chữ khách đọc được trong thân bài (kể cả chú thích và chữ thay thế của ảnh), chữ thay thế ảnh bìa và
 * từng câu hỏi lẫn câu trả lời của FAQ. Dòng lưu ý cuối bài và nguồn tham khảo không nằm trong đầu vào nên không bị quét.
 * `block` rỗng mới đăng được; mỗi từ trong `warn` phải được người duyệt xác nhận (`warnAck`).
 */
export function articleClaimReport(a: ArticleClaimInput): { block: ArticleClaimProblem[]; warn: string[] } {
  const fields: { field: ArticleClaimProblem['field']; text: string }[] = [
    { field: 'title', text: a.title },
    { field: 'description', text: a.description },
    { field: 'body', text: articlePlainText(parseArticleHtml(a.bodyHtml)) },
    { field: 'coverAlt', text: a.coverAlt ?? '' },
  ];
  for (const f of a.faq ?? []) fields.push({ field: 'faq', text: f.q }, { field: 'faq', text: f.a });
  return articleClaimTexts(fields);
}

/** Chỉ mức CHẶN của `articleClaimReport`: rỗng nghĩa là không có câu nào cấm đăng. Chữ CẢNH BÁO không nằm ở đây. */
export function articleClaimProblems(a: ArticleClaimInput): ArticleClaimProblem[] {
  return articleClaimReport(a).block;
}
