import { articlePlainText, parseArticleHtml } from './article-html';
import { MEDICAL_CLAIMS, NATURAL_CLAIMS, PROOF_CLAIMS, hasStandaloneTri, normalizePlainCopyText, splitSentences } from './copy-claims-guard';
import { stripPlaceTokens } from './places';

/**
 * Bộ lọc chữ cho bài viết (cẩm nang), hai mức khác với chữ sản phẩm ở `copy-claims-guard.ts`:
 * - CHẶN: lời hứa chữa bệnh, diệt khuẩn, so sánh hơn tuyệt đối. Bài có câu này không đăng được.
 * - CẢNH BÁO: chữ nhạy cảm (y tế, chứng nhận, con số, "tự nhiên") mà bài sức khoẻ vẫn cần nhắc đến. Đăng được khi người duyệt xác nhận từng từ.
 *
 * Chữ của bài là chữ thuần, không phải HTML (thân bài đã được tách thẻ thật trước khi quét): `<chữa ho>` khách thấy trên trang thì bộ lọc cũng phải thấy,
 * nên ở đây không gỡ thẻ như chữ sản phẩm (`normalizePlainCopyText`).
 *
 * Gói này vào bundle Mini (WebView cũ): không dùng lookbehind trong regex.
 */
export const ARTICLE_BLOCK_CLAIMS =
  /chữa|điều trị|trị (?:bệnh|mụn|nám|ho|cảm|viêm|sẹo)|khỏi hẳn|kháng khuẩn|diệt khuẩn|sát khuẩn|khử khuẩn|tiệt trùng|trị liệu|giảm đau|hạ sốt|thải độc|giải độc|detox|tốt nhất|vượt trội|số 1|số một|hàng đầu|tuyệt đối|cam kết|gấp \d+ lần/i;

/**
 * Bản không dấu của các cụm CHẶN, chỉ gồm cụm từ hai chữ trở lên và chỉ những cụm mà bản không dấu không trùng chữ thường gặp: "chua" đứng riêng là "sữa chua",
 * "canh chua", "chưa"; "gap 2 lan" là "gặp 2 lần"; "so 1"/"so mot" là "so 1 với 2", "so một"; "giam dau" là "giảm dầu mỡ". Nên "chữa", "gấp N lần", "số 1", "số một", "giảm đau"
 * không có bản không dấu (riêng "chua benh/chua tri" chỉ bắt khi gõ hoàn toàn không dấu, xem `ASCII_CHUA_CLAIMS`). Chạy trên chữ đã bỏ dấu của từng câu
 * (xem `stripAccents`), nên cũng bắt chữ gõ thiếu dấu một phần ("điều tri").
 */
const UNACCENTED_BLOCK_CLAIMS =
  /\b(?:dieu tri|tri (?:benh|mun|nam|ho|cam|viem|seo)|khoi han|khang khuan|diet khuan|sat khuan|khu khuan|tiet trung|tri lieu|ha sot|thai doc|giai doc|tot nhat|vuot troi|hang dau|tuyet doi|cam ket)\b/i;

/** "chữa bệnh/chữa trị" gõ thiếu dấu hoàn toàn. Chạy trên chữ GỐC chứ không phải chữ đã bỏ dấu: bỏ dấu thì "chưa bệnh nặng" cũng thành "chua benh". */
const ASCII_CHUA_CLAIMS = /\bchua (?:benh|tri)\b/i;

/** Dấu nối, gạch dưới, gạch chéo, chấm GIỮA hai chữ cái ("kháng-khuẩn", "kháng/khuẩn") đọc như dấu cách. Không lookbehind: chữ cái trước được giữ lại bằng `$1`. */
const JOINER_BETWEEN_LETTERS = /(\p{L})[-\u2010-\u2015_/.](?=\p{L})/gu;

const stripAccents = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');

/** Dạng để so khớp của một câu: dấu nối giữa hai chữ cái thành dấu cách. Câu báo cho admin vẫn là câu gốc người soạn gõ. */
const matchForm = (sentence: string): string => sentence.replace(JOINER_BETWEEN_LETTERS, '$1 ');

const isBlocked = (matchText: string): boolean =>
  ARTICLE_BLOCK_CLAIMS.test(matchText) || hasStandaloneTri(matchText) || ASCII_CHUA_CLAIMS.test(matchText) || UNACCENTED_BLOCK_CLAIMS.test(stripAccents(matchText));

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

/**
 * Công dụng sức khoẻ mà bộ chặn chữ sản phẩm chưa bắt ("tốt cho sức khỏe", "ngủ ngon", "không kích ứng"). Bài sức khoẻ vẫn cần nói tới các chủ đề này
 * nên chỉ CẢNH BÁO (người duyệt xác nhận), không chặn; lời hứa ("cam kết") và thanh lọc kiểu thải độc ("giải độc") nằm ở `ARTICLE_BLOCK_CLAIMS`.
 */
export const ARTICLE_HEALTH_CLAIMS = /sức khỏe|sức khoẻ|thanh lọc|kích ứng|ngủ ngon|tăng cường|bồi bổ|lão hóa|lão hoá|đường huyết|đẹp da|giảm cân|miễn dịch|đề kháng/i;

const WARN_PATTERNS = [MEDICAL_CLAIMS, PROOF_CLAIMS, NATURAL_CLAIMS, ARTICLE_HEALTH_CLAIMS];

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

/** `both`: chặn câu dính chữ CHẶN, các câu còn lại lấy chữ cảnh báo. `block`: chỉ tìm câu chặn (ô mà chữ y tế thông thường như "bác sĩ" là bình thường). `warn`: chỉ lấy chữ cảnh báo, kể cả từ câu có chữ CHẶN (ô nguồn tham khảo). */
export type ArticleClaimScan = 'both' | 'block' | 'warn';

function scan(text: string, mode: ArticleClaimScan): ArticleClaimLevels {
  const block: string[] = [];
  const warn: string[] = [];
  for (const raw of splitSentences(normalizePlainCopyText(text))) {
    const s = raw.trim();
    if (s === '') continue;
    const m = matchForm(s);
    if (mode !== 'warn' && isBlocked(m)) {
      block.push(cutSentence(s));
      continue;
    }
    if (mode === 'block') continue;
    for (const w of warnWords(m)) if (!warn.includes(w)) warn.push(w);
  }
  return { block, warn };
}

/** Phân loại từng câu của `text` (chữ thuần, chuẩn hoá như chữ sản phẩm nhưng không gỡ thẻ; cùng cách tách câu): câu dính `ARTICLE_BLOCK_CLAIMS`, chữ "trị" đứng riêng hay cụm CHẶN không dấu thì CHẶN; các câu còn lại lấy từ cảnh báo. */
export function articleClaimLevels(text: string): ArticleClaimLevels {
  return scan(text, 'both');
}

/** Chạy bộ lọc trên từng trường chữ (tiêu đề, mô tả, thân bài, FAQ...), câu chặn mang theo tên trường, từ cảnh báo gộp không trùng theo thứ tự gặp. `level` mặc định `both`. */
export function articleClaimTexts<F extends string>(fields: readonly { field: F; text: string; level?: ArticleClaimScan }[]): ArticleClaimTextsResult<F> {
  const block: { field: F; sentence: string }[] = [];
  const warn: string[] = [];
  for (const { field, text, level } of fields) {
    const r = scan(text, level ?? 'both');
    for (const sentence of r.block) block.push({ field, sentence: cutSentence(sentence) });
    for (const w of r.warn) if (!warn.includes(w)) warn.push(w);
  }
  return { block, warn };
}

export type PlaceClaimField = 'placeName' | 'area' | 'kind' | 'note' | 'openingHours';

/** Chữ thật của địa chỉ và tên tiệm mà bộ lọc bài viết bắt nhầm: "số 12", "cổng số 1", "Quảng Trị", "sửa chữa", "hàng dâu/đậu" (bỏ dấu trùng "hàng đầu"). */
const plainPlaceText = (field: PlaceClaimField, text: string): string => {
  const t = text
    .normalize('NFC')
    .replace(/(^|[^\p{L}])(?:quảng trị|sửa chữa)(?!\p{L})/giu, '$1')
    .replace(/(hàng)\s+(?=(?:dâu|đậu)(?!\p{L}))/giu, '$1, ')
    .replace(/(^|[^\p{L}])(cổng|cửa|hẻm|ngõ|nhà|kiệt|lô|quầy|sạp|kho|dãy)\s+số\s+\d+/giu, '$1$2')
    .replace(/(^|[^\p{L}])số\s+\d{2,}/giu, '$1');
  return field === 'area' ? t.replace(/(^|[^\p{L}])số\s+\d+/giu, '$1') : t;
};

/**
 * Bộ lọc chữ của địa điểm (màn quản trị và máy chủ dùng chung). Tên và khu vực là danh từ riêng, người nhập không đổi được chữ, nên câu CHẶN ở hai ô này
 * hạ xuống CẢNH BÁO phải xác nhận; loại, ghi chú và giờ mở cửa là chữ Tubu tự viết nên vẫn CHẶN.
 */
export function placeClaimReport(fields: { [K in PlaceClaimField]?: string | null }): ArticleClaimTextsResult<PlaceClaimField> {
  const r = articleClaimTexts((Object.keys(fields) as PlaceClaimField[]).map((field) => ({ field, text: plainPlaceText(field, fields[field] ?? '') })));
  const isProperNoun = (f: PlaceClaimField) => f === 'placeName' || f === 'area';
  const demoted = r.block.filter((b) => isProperNoun(b.field)).map((b) => b.sentence.toLowerCase());
  return { block: r.block.filter((b) => !isProperNoun(b.field)), warn: [...new Set([...demoted, ...r.warn])] };
}

/** Dấu trợ lý soạn bài đặt sau câu chưa có căn cứ. Bài còn dấu này không gửi duyệt, không đăng được. */
export const ARTICLE_UNVERIFIED_MARK = '[CẦN KIỂM]';

/**
 * Bắt cả dấu gõ khác kiểu ("[cần kiểm: hỏi hãng]", "[can kiem]", "[CẦN-KIỂM]", "(CẦN KIỂM: hỏi hãng)", "CẦN KIỂM" không ngoặc). Ngoài ngoặc vuông chỉ tính khi
 * viết hoa: "(cần kiểm tra hạn dùng)" là câu thường. "CẦN KIỂM TRA" không ngoặc và "KIỂM SOÁT" là chữ của tiêu đề, không phải dấu.
 */
const UNVERIFIED_RE =
  /[[［【][\s*]{0,10}(?:[Cc][Ầầ][Nn][\s_-]+[Kk][Ii][Ểể][Mm]|[Cc][Aa][Nn][\s_-]+[Kk][Ii][Ee][Mm])(?!\s+[Ss][Oo][Áá][Tt])[^\][［］【】\n]{0,80}[\]］】]?|\([\s*]{0,10}CẦN[\s_-]+KIỂM(?!\s+SOÁT)[^()\n]{0,80}\)?|CẦN[\s_-]+KIỂM(?!\s*[A-Za-zÀ-ỹ])/g;
const UNVERIFIED_SHOWN_MAX = 50;
const CONTEXT_WINDOW = 400;

/** Mỗi dấu một dòng kèm câu đứng ngay trước nó (dấu ở đầu chữ thì lấy câu đứng sau). */
function unverifiedSentences(raw: string): string[] {
  const text = normalizePlainCopyText(raw);
  const out: string[] = [];
  const re = new RegExp(UNVERIFIED_RE.source, 'g');
  let m: RegExpExecArray | null;
  while (out.length < UNVERIFIED_SHOWN_MAX && (m = re.exec(text)) !== null) {
    const before = splitSentences(text.slice(Math.max(0, m.index - CONTEXT_WINDOW), m.index).trim());
    const prev = (before[before.length - 1] ?? '').trim();
    const room = SENTENCE_MAX - ARTICLE_UNVERIFIED_MARK.length - 1;
    if (prev !== '') {
      out.push(`${prev.length > room ? `…${prev.slice(prev.length - room + 1)}` : prev} ${ARTICLE_UNVERIFIED_MARK}`);
      continue;
    }
    const after = splitSentences(text.slice(re.lastIndex, re.lastIndex + CONTEXT_WINDOW).trim());
    out.push(cutSentence(`${ARTICLE_UNVERIFIED_MARK} ${(after[0] ?? '').trim()}`.trim()));
  }
  return out;
}

export interface ArticleClaimProblem {
  field: 'title' | 'description' | 'body' | 'coverAlt' | 'faq' | 'byline' | 'expert' | 'source';
  /** Câu bị chặn (cắt 120 ký tự) để admin biết sửa chỗ nào. */
  sentence: string;
  /** `unverified`: câu còn dấu `[CẦN KIỂM]`. Không có: câu dính chữ mức CHẶN. */
  reason?: 'unverified';
}

export interface ArticleClaimInput {
  title: string;
  description: string;
  bodyHtml: string;
  coverAlt?: string | null;
  faq?: readonly ArticleClaimFaq[];
  bylineName?: string | null;
  expertName?: string | null;
  expertTitle?: string | null;
  /** Chỉ nhãn nguồn được quét (link không phải chữ khách đọc). */
  sources?: readonly { label: string }[];
}

/**
 * Báo cáo chữ của một bài: quét tiêu đề, mô tả, chữ khách đọc được trong thân bài (kể cả chú thích và chữ thay thế của ảnh), chữ thay thế ảnh bìa,
 * từng câu hỏi lẫn câu trả lời của FAQ; tên người viết, tên và chức danh chuyên gia ở mức CHẶN (chức danh như "bác sĩ dinh dưỡng" là bình thường, chỉ lời hứa mới cấm);
 * nhãn nguồn tham khảo ở mức CẢNH BÁO (tên văn bản nguồn có thể có chữ y tế thật, người duyệt xác nhận). Dòng lưu ý cuối bài và link nguồn không nằm trong đầu vào nên không bị quét.
 * Dấu `[CẦN KIỂM]` ở bất kỳ ô nào, kể cả nhãn nguồn, cũng vào `block`. `block` rỗng mới đăng được; mỗi từ trong `warn` phải được người duyệt xác nhận (`warnAck`).
 */
export function articleClaimReport(a: ArticleClaimInput): { block: ArticleClaimProblem[]; warn: string[] } {
  const fields: { field: ArticleClaimProblem['field']; text: string; level?: ArticleClaimScan }[] = [
    { field: 'title', text: a.title },
    { field: 'description', text: a.description },
    { field: 'body', text: stripPlaceTokens(articlePlainText(parseArticleHtml(a.bodyHtml))) },
    { field: 'coverAlt', text: a.coverAlt ?? '' },
  ];
  for (const f of a.faq ?? []) fields.push({ field: 'faq', text: f.q }, { field: 'faq', text: f.a });
  fields.push(
    { field: 'byline', text: a.bylineName ?? '', level: 'block' },
    { field: 'expert', text: a.expertName ?? '', level: 'block' },
    { field: 'expert', text: a.expertTitle ?? '', level: 'block' },
  );
  const { block, warn } = articleClaimTexts(fields);
  for (const s of a.sources ?? []) for (const w of scan(s.label, 'warn').warn) if (!warn.includes(w)) warn.push(w);
  const marked: ArticleClaimProblem[] = [];
  for (const f of [...fields, ...(a.sources ?? []).map((s) => ({ field: 'source' as const, text: s.label }))])
    for (const sentence of unverifiedSentences(f.text)) marked.push({ field: f.field, sentence, reason: 'unverified' });
  return { block: [...block, ...marked], warn };
}

/** Chỉ mức CHẶN của `articleClaimReport`: rỗng nghĩa là không có câu nào cấm đăng. Chữ CẢNH BÁO không nằm ở đây. */
export function articleClaimProblems(a: ArticleClaimInput): ArticleClaimProblem[] {
  return articleClaimReport(a).block;
}
