import { articlePlainText, parseArticleHtml, type ArticleNode } from './article-html';
import { ARTICLE_HEALTH_CLAIMS } from './article-claims';
import { MEDICAL_CLAIMS, normalizePlainCopyText, splitSentences } from './copy-claims-guard';
import { wordsOf } from './legacy-blog-keywords';

/**
 * Cổng chất lượng bài Cẩm nang, hai mức như `article-claims.ts`: CHẶN (không đăng được) và CẢNH BÁO (người duyệt tích xác nhận qua `warnAck`).
 * Hàm thuần: nơi gọi đưa vào bài đang soạn và dấu vân tay các bài đã đăng. Bài đang đăng không chạy qua cổng này nên vẫn sửa được.
 *
 * Gói này dùng chung với Mini (WebView cũ): không dùng lookbehind trong regex.
 */
export const ARTICLE_QUALITY_GATE_KEY = 'articles.quality_gate_enabled';

export const ARTICLE_MIN_WORDS = 600;
export const ARTICLE_MIN_INTERNAL_LINKS = 2;
export const ARTICLE_SHINGLE_WORDS = 5;
/**
 * Phần cụm 5 từ dùng chung, tính trên bài ngắn hơn. 23 bài thật ngày 23/12/2026 có cặp giống nhất là 7,3% và trung vị 0,5%;
 * 15% là khoảng gấp đôi mức cao nhất đó, tương đương chép một mục khoảng 150 chữ trong bài 1.000 chữ.
 */
export const ARTICLE_SIMILARITY_MAX = 0.15;

/** Trần của một mục trong `warnAck` (DTO): mã cảnh báo kèm slug dài phải nằm trong đó. */
const CODE_MAX = 120;

export interface ArticleQualityInput {
  slug: string;
  title: string;
  description: string;
  bodyHtml: string;
  focusKeyword?: string | null;
  faq?: readonly { q: string; a: string }[];
  sources?: readonly { label: string; url: string }[];
}

/** Một bài đã đăng để so: `shingles` lấy từ `articleShingles`. */
export interface ArticleQualityPeer {
  slug: string;
  title: string;
  focusKeyword: string | null;
  shingles: readonly number[];
}

export interface ArticleQualityIssue {
  /** Mã ổn định; với CẢNH BÁO đây là chữ người duyệt gửi lại trong `warnAck`. */
  code: string;
  message: string;
}

export interface ArticleQualityReport {
  block: ArticleQualityIssue[];
  warn: ArticleQualityIssue[];
  stats: { words: number; internalLinks: number; images: number; sources: number; similarity: number; similarSlug: string | null };
}

const PRODUCT_TOKEN = /\{\{product:[^}]*\}\}/g;

/** Chữ người đọc thấy trong thân, bỏ mã thẻ sản phẩm (khách thấy thẻ, không thấy mã). */
const bodyText = (nodes: readonly ArticleNode[]): string => articlePlainText(nodes).replace(PRODUCT_TOKEN, ' ');

function eachElement(nodes: readonly ArticleNode[], visit: (n: Extract<ArticleNode, { type: 'el' }>) => void): void {
  for (const n of nodes) {
    if (n.type !== 'el') continue;
    visit(n);
    eachElement(n.children, visit);
  }
}

const withoutImages = (nodes: readonly ArticleNode[]): ArticleNode[] =>
  nodes.filter((n) => n.type === 'text' || n.tag !== 'img').map((n) => (n.type === 'text' ? n : { ...n, children: withoutImages(n.children) }));

const countWords = (text: string): number => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

/** FNV-1a 32 bit: giữ số thay cho chuỗi để hàng nghìn bài vẫn nằm gọn trong bộ nhớ. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

function shinglesOf(text: string): number[] {
  const words = wordsOf(text);
  const out = new Set<number>();
  for (let i = 0; i + ARTICLE_SHINGLE_WORDS <= words.length; i++) out.add(hash(words.slice(i, i + ARTICLE_SHINGLE_WORDS).join(' ')));
  return Array.from(out);
}

/** Dấu vân tay thân bài: các cụm 5 từ liền nhau (bỏ dấu, chữ thường), không trùng. */
export const articleShingles = (bodyHtml: string): number[] => shinglesOf(bodyText(parseArticleHtml(bodyHtml)));

/** Phần cụm dùng chung trên bài ngắn hơn, 0 đến 1. */
export function articleSimilarity(a: readonly number[], b: readonly number[]): number {
  const [small, large] = a.length <= b.length ? [a, b] : [b, a];
  if (small.length === 0) return 0;
  const set = new Set(large);
  return small.filter((h) => set.has(h)).length / small.length;
}

/** Đường dẫn trên chính trang này (`/…` hoặc tubutree.com), bỏ phần sau `?` và `#`; null khi là link ngoài. */
function internalPath(href: string): string | null {
  const m = /^(https?:\/\/(?:www\.)?tubutree\.com(?=[/?#]|$))?(\/[^?#]*)?(?:[?#].*)?$/i.exec(href);
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  return (m[2] ?? '/').replace(/\/+$/, '') || '/';
}

/** Vế chính của tiêu đề ("Quà Tết cà phê: gợi ý hộp quà" lấy "Quà Tết cà phê"): dùng khi bài chưa ghi từ khoá chính, như mọi bài chuyển từ blog. */
const mainPhrase = (a: { title: string; focusKeyword?: string | null }): string => a.focusKeyword?.trim() || a.title.split(/[:?]/)[0]!.trim();

/** Dấu thanh dời về cuối từ để "khoẻ" và "khỏe" là một từ; dấu của chữ cái (â, ơ, đ) giữ nguyên. */
const toneLast = (word: string): string => {
  const marks = /[\u0300\u0301\u0303\u0309\u0323]/g;
  const d = word.normalize('NFD');
  return d.replace(marks, '') + (d.match(marks) ?? []).join('');
};

/** Hai từ khoá là một: so có dấu; chỉ bỏ dấu khi một bên gõ hoàn toàn không dấu ("mứt dừa" khác "mứt dứa", nhưng "mut dua" trùng cả hai). */
function sameKeyword(a: string, b: string): boolean {
  const folded = wordsOf(a).join(' ');
  if (folded === '' || folded !== wordsOf(b).join(' ')) return false;
  const marked = (s: string) => (s.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(toneLast).join(' ');
  const [x, y] = [marked(a), marked(b)];
  return x === y || x === folded || y === folded;
}

// Mọi lượng từ dưới đây có trần: thân bài tới 200.000 ký tự có thể là một chuỗi liền, lượng từ mở sẽ chạy bậc hai và treo tiến trình API.
const PACK_SIZE = /\d{1,9}(?:[.,]\d{1,9})?\s?(?:(?:x|đến|tới|-|–)\s?\d{1,9}(?:[.,]\d{1,9})?\s?)?(?:ml|l|lít|g|gr|gram|kg|gói|túi|chai|hộp|lon|hũ|can|món)(?![\p{L}\p{N}])/giu;
const DATE_OR_LABEL =
  /(?:(?:bước|tuần|mục|phần|cách|lưu ý|năm|tháng|ngày|mùng)\s\d{1,4}(?:[/.-]\d{1,4}){0,3}|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{1,2}\s(?:tháng\s)?(?:chạp|giêng|âm lịch)|\d{1,2}\stháng\s\d{1,2})(?![\p{L}\p{N}])/giu;
const PRODUCT_CODE = /\p{L}{1,20}\d{1,9}[\p{L}\p{N}]{0,20}/gu;
/** Số thứ tự gõ tay đầu dòng ("1. Chọn trà"). */
const LIST_MARKER = /^\d{1,2}[.)](?=\s|$)/;
const INGREDIENT_CLAIMS =
  /(?:không|có) chứa|chiết xuất|hoạt chất|hàm lượng|chất bảo quản|hương liệu|enzyme|paraben|sulfate|caffeine|vitamin|collagen|canxi|omega|protein|chất (?:đạm|béo|xơ)|thành phần (?:gồm|có|chính|là)/i;
const BENEFIT_CLAIMS = /tốt cho (?:tim|tiêu ho|xương|khớp|da|tóc|mắt|gan|não|mẹ|bé|trẻ|bà bầu)|(?:giảm|tăng) (?:cân|\d{1,3}(?:[.,]\d)?\s?(?:kg|cân))/i;
/** Lời khuyên "hỏi bác sĩ" không phải lời khẳng định về sức khoẻ. */
const ASK_DOCTOR = /(?:hỏi|gặp|tham khảo)(?: thêm| trước)?(?: ý kiến)?(?: của)? (?:bác sĩ|dược sĩ)/gi;

/** Câu đầu tiên cần nguồn: có con số (trừ dung tích, số gói, ngày tháng, nhãn bước/tuần, mã hàng) hoặc nói về sức khoẻ, thành phần. Câu hỏi không phải lời khẳng định. */
function claimNeedingSource(texts: readonly string[]): string | null {
  for (const text of texts) {
    for (const raw of splitSentences(normalizePlainCopyText(text))) {
      const s = raw.trim();
      if (s === '' || s.endsWith('?')) continue;
      const claim = s.replace(LIST_MARKER, ' ').replace(ASK_DOCTOR, ' ');
      const bare = claim.replace(PRODUCT_CODE, ' ').replace(PACK_SIZE, ' ').replace(DATE_OR_LABEL, ' ');
      if (/\d/.test(bare) || [MEDICAL_CLAIMS, ARTICLE_HEALTH_CLAIMS, INGREDIENT_CLAIMS, BENEFIT_CLAIMS].some((re) => re.test(claim))) return s;
    }
  }
  return null;
}

const OPENING_WORDS = 100;
/** Phần từ chính của câu hỏi mà một câu trả lời phải nhắc. */
const ANSWER_COVERAGE = 0.6;
const ANSWER_MIN_WORDS = 8;
const SIGNPOST = /bài viết(?: này)?|bài này|dưới đây|sau đây|cùng tìm hiểu|hãy cùng/i;
const STOP_WORDS = 'la gi co khong cho va cua the nao bao nhieu cach khi de nhu moi cac nhung mot trong voi hay ra sao vi thi'.split(' ');

/** Chữ trước tiêu đề mục đầu tiên. Bài mở bằng tiêu đề thì lấy đoạn ngay sau nó. */
function openingText(nodes: readonly ArticleNode[]): string {
  const before: ArticleNode[] = [];
  for (const n of nodes) {
    if (n.type === 'el' && /^h[2-4]$/.test(n.tag)) {
      if (before.length > 0) break;
      continue;
    }
    before.push(n);
  }
  return bodyText(before);
}

/** Trong 100 chữ đầu có một câu khẳng định nhắc phần lớn từ chính của câu hỏi; câu hỏi lại và câu giới thiệu bài không tính. */
function openingAnswers(nodes: readonly ArticleNode[], question: string): boolean {
  const all = wordsOf(question);
  const terms = Array.from(new Set(all.filter((w) => !STOP_WORDS.includes(w))));
  const wanted = terms.length > 0 ? terms : all;
  let seen = 0;
  for (const raw of splitSentences(openingText(nodes))) {
    if (seen >= OPENING_WORDS) return false;
    const s = raw.trim();
    const words = wordsOf(s);
    seen += words.length;
    if (words.length < ANSWER_MIN_WORDS || s.endsWith('?') || SIGNPOST.test(s)) continue;
    if (wanted.filter((t) => words.includes(t)).length >= wanted.length * ANSWER_COVERAGE) return true;
  }
  return false;
}

const quote = (s: string): string => (s.length > 90 ? `${s.slice(0, 89)}…` : s);

/** Báo cáo chất lượng của một bài so với các bài đã đăng. Bài trùng `slug` trong `published` là chính nó nên bị bỏ qua. */
export function articleQualityReport(a: ArticleQualityInput, published: readonly ArticleQualityPeer[]): ArticleQualityReport {
  const nodes = parseArticleHtml(a.bodyHtml);
  const peers = published.filter((p) => p.slug !== a.slug);
  const text = bodyText(withoutImages(nodes));
  const words = countWords(text);
  const sources = (a.sources ?? []).filter((s) => s.label.trim() !== '' && /^https?:\/\/[^\s/]/i.test(s.url.trim())).length;

  const links = new Set<string>();
  let images = 0;
  eachElement(nodes, (n) => {
    if (n.tag === 'img' && n.attrs.src) images += 1;
    const path = n.tag === 'a' && n.attrs.href ? internalPath(n.attrs.href) : null;
    if (path && path !== `/cam-nang/${a.slug}`) links.add(path);
  });

  const block: ArticleQualityIssue[] = [];
  if (words < ARTICLE_MIN_WORDS) block.push({ code: 'chat-luong:ngan', message: `Bài mới có ${words} chữ, cần ít nhất ${ARTICLE_MIN_WORDS}.` });
  if (sources === 0) {
    const claim = claimNeedingSource([a.title, a.description, text, ...(a.faq ?? []).flatMap((f) => [f.q, f.a])]);
    if (claim) block.push({ code: 'chat-luong:nguon', message: `Thiếu nguồn tham khảo. Câu cần nguồn: "${quote(claim)}"` });
  }
  const phrase = mainPhrase(a);
  const rival = peers.find((p) => sameKeyword(phrase, mainPhrase(p)));
  if (rival) block.push({ code: 'chat-luong:tu-khoa', message: `Từ khoá "${phrase}" trùng bài đã đăng "${rival.title}".` });

  const own = shinglesOf(bodyText(nodes));
  let similarity = 0;
  let similar: ArticleQualityPeer | null = null;
  for (const p of peers) {
    const s = articleSimilarity(own, p.shingles);
    if (s > similarity) {
      similarity = s;
      similar = p;
    }
  }

  const warn: ArticleQualityIssue[] = [];
  if (links.size < ARTICLE_MIN_INTERNAL_LINKS) {
    warn.push({ code: 'chat-luong:lien-ket', message: `Có ${links.size} liên kết tới trang khác của Tubu Tree, nên có ít nhất ${ARTICLE_MIN_INTERNAL_LINKS}.` });
  }
  if (similar && similarity > ARTICLE_SIMILARITY_MAX) {
    // Bậc 10% nằm trong mã: xác nhận lúc giống 16% không dùng lại được khi bài đã chép tới 90%.
    warn.push({ code: `chat-luong:giong-${Math.floor(similarity * 10) * 10}:${similar.slug}`.slice(0, CODE_MAX), message: `Giống ${Math.round(similarity * 100)}% bài "${similar.title}".` });
  }
  if (!openingAnswers(nodes, phrase)) warn.push({ code: 'chat-luong:mo-dau', message: `Đoạn mở đầu chưa trả lời thẳng "${phrase}".` });
  if (images === 0) warn.push({ code: 'chat-luong:anh', message: 'Chưa có ảnh trong thân bài.' });

  return { block, warn, stats: { words, internalLinks: links.size, images, sources, similarity, similarSlug: similar?.slug ?? null } };
}
