import { BadRequestException } from '@nestjs/common';
import {
  ARTICLE_BRIEF_TYPE_INFO,
  ARTICLE_DESC_MAX,
  ARTICLE_OWN_FACT_LABEL,
  ARTICLE_TITLE_MAX,
  ARTICLE_UNVERIFIED_MARK,
  articleBriefProblems,
  parseArticleHtml,
  safeArticleUrl,
  sanitizeArticleHtml,
  serializeArticleHtml,
  type ArticleBrief,
  type ArticleBriefType,
  type ArticleNode,
} from '@tubutree/shared-types';
import { maskVnPhonesInText } from '../../common/mask-pii';
import type { ArticleDraftReply } from './article-draft-prompt';
import { ARTICLE_FAQ_A_MAX, ARTICLE_FAQ_Q_MAX } from './dto/article.dto';

/**
 * Phiếu của người biên tập trong trợ lý soạn bài: luật cho prompt, dữ liệu gửi đi (đã che SĐT, email, tham số link) và bước hoàn thiện bản nháp.
 * AI không tự viết link hay ảnh: nó đặt mã `{{nguon:N}}`, `{{anh:N}}`, máy chủ thay bằng địa chỉ lấy từ phiếu nên địa chỉ không bao giờ bị bịa.
 */
const TYPE_RULES: Record<ArticleBriefType, string> = {
  QUICK: 'Bài trả lời nhanh: 2 đến 3 mục h2, mỗi mục một ý giúp người đọc hiểu hoặc làm theo câu trả lời.',
  GUIDE: 'Bài hướng dẫn: nêu thứ cần chuẩn bị, rồi các bước theo thứ tự trong thẻ ol, rồi lỗi hay gặp.',
  COMPARE: 'Bài so sánh: so các loại hoặc các cách làm, không so hãng. Có đúng một bảng theo tiêu chí, rồi nói loại nào hợp với ai.',
  GIFT: 'Bài chọn quà: chia theo người nhận hoặc dịp tặng, mỗi mục nói vì sao món đó hợp. Không ghi giá.',
};

/** Thẻ HTML prompt cho phép trong thân bài: chỉ bài so sánh có bảng. */
export const articleBodyTags = (type: ArticleBriefType): string => `h2, h3, p, ul, ol, li, strong, em${type === 'COMPARE' ? ', table, tr, th, td' : ''}`;

export function articleBriefRules(type: ArticleBriefType): string {
  const { minWords, maxWords } = ARTICLE_BRIEF_TYPE_INFO[type];
  return `Luật dùng phiếu (bắt buộc). "phieu" trong dữ liệu là phiếu của người biên tập:
- Đoạn mở đầu trả lời thẳng "cauHoi" trong 2 câu đầu, không dẫn dắt, không chào hỏi.
- Chỉ dùng dữ kiện có trong "yChinh" của nguồn, trong "thongTinRieng" và trong dữ liệu sản phẩm. Không thêm con số, tên tổ chức, nghiên cứu hay kết luận từ trí nhớ.
- Câu nào nêu dữ kiện mà không có căn cứ trong dữ liệu thì ghi ${ARTICLE_UNVERIFIED_MARK} ngay sau câu đó, kể cả trong faq. Tiêu đề và mô tả chỉ nói điều có căn cứ.
- Sau câu lấy từ nguồn, ghi mã ({{nguon:N}}) với N là "so" của nguồn đó; chỉ ghi trong bodyHtml. Nguồn có "yChinh" là null thì không được viện dẫn. Không tự viết link.
- Mỗi ảnh trong "thongTinRieng" có số "anh": đặt đúng một dòng riêng <p>{{anh:N}}</p> ở chỗ hợp với nội dung ảnh. Không tự chèn ảnh khác.
- Đưa mọi mục của "thongTinRieng" vào bài, nói rõ đó là của Tubu Tree, vd "Nhân viên Tubu Tree gợi ý...", "Trên nhãn ghi...".
- Không tự nhận trải nghiệm: không viết "tôi vừa đi", "tôi đã dùng", "mình từng thử", "nhà mình hay dùng" hay câu tương tự. Chỉ nói Tubu Tree đã thử khi "thongTinRieng" có mục "${ARTICLE_OWN_FACT_LABEL.TEST}".
- Thân bài ${minWords} đến ${maxWords} chữ. Thiếu dữ kiện thì viết ngắn hơn, không kéo dài bằng câu chung chung.
- ${TYPE_RULES[type]}
`;
}

/** Luật phiếu mà DTO không diễn được (nguồn trùng link, ảnh thiếu link). */
export function assertArticleBrief(brief: ArticleBrief): void {
  const problems = articleBriefProblems(brief);
  if (problems.length > 0) throw new BadRequestException(`Phiếu soạn bài chưa đủ: ${problems.join('; ')}.`);
}

const EMAIL_RE = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;

const URL_IN_TEXT_RE = /https?:\/\/[^\s<>"']+/gi;

const maskContacts = (text: string): string => maskVnPhonesInText(text.replace(EMAIL_RE, '(email đã ẩn)'), { strict: true }).trim();

/** Bỏ tài khoản, tham số và phần sau `#` của link (chỗ hay mang mã truy cập), che số điện thoại và email trong đường dẫn. */
function promptUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    return maskContacts(`${u.origin}${u.pathname}`);
  } catch {
    return '';
  }
}

/** Chữ người biên tập gõ, trước khi gửi đi hoặc lên trang: họ hay dán nguyên tin nhắn của khách. */
export const hidePii = (text: string): string => maskContacts(text.replace(URL_IN_TEXT_RE, promptUrl));

const photosOf = (brief: ArticleBrief) => brief.ownFacts.flatMap((f) => (f.kind === 'PHOTO' && f.imageUrl ? [{ url: f.imageUrl.trim(), alt: hidePii(f.detail).slice(0, 200) }] : []));

export function articleBriefData(brief: ArticleBrief): Record<string, unknown> {
  let photo = 0;
  return {
    cauHoi: hidePii(brief.question),
    loaiBai: ARTICLE_BRIEF_TYPE_INFO[brief.type].label,
    nguon: brief.sources.map((s, i) => ({ so: i + 1, ten: hidePii(s.label), diaChi: promptUrl(s.url), yChinh: s.note?.trim() ? hidePii(s.note) : null })),
    thongTinRieng: brief.ownFacts.map((f) => ({
      loai: ARTICLE_OWN_FACT_LABEL[f.kind],
      noiDung: hidePii(f.detail),
      ...(f.kind === 'PHOTO' && f.imageUrl ? { anh: (photo += 1) } : {}),
    })),
  };
}

const MARK_VARIANT_RE = /[[(［【][\s*]{0,10}cần[\s_-]+kiểm(?:\s+(?:chứng|tra|lại|định))?[\s*]{0,10}[\])］】]/giu;
const normalizeMarks = (text: string): string => text.normalize('NFC').replace(MARK_VARIANT_RE, ARTICLE_UNVERIFIED_MARK);

/** Cắt theo trần của ô mà không làm mất dấu kiểm nằm ở phần bị cắt; dấu viết kiểu khác được đưa về một dạng trước. */
export function cutKeepingMark(raw: string, max: number): string {
  const text = normalizeMarks(raw);
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  if (!text.includes(ARTICLE_UNVERIFIED_MARK) || head.includes(ARTICLE_UNVERIFIED_MARK)) return head;
  return `${text.slice(0, max - ARTICLE_UNVERIFIED_MARK.length - 1)} ${ARTICLE_UNVERIFIED_MARK}`;
}

const SELF_RE =
  /(?<![\p{L}\p{M}])(?:(?:chúng |tụi |nhà |bản thân )?(?:tôi|mình))\s+(?:(?:cũng|đều)\s+)?(?:vừa|đã|từng|mới|hay|thường)\s+(?:(?:từng|mới|tự|hay)\s+)?(?:đi|dùng|xài|sử dụng|thử|trải nghiệm|mua|ghé|đến|tới|ăn|uống|nấu|giặt|rửa|lau|đo|kiểm tra|thấy|nhận)(?![\p{L}\p{M}])/iu;
const SELF_STORY_RE = /(?<![\p{L}\p{M}])(?:trải nghiệm|kinh nghiệm) (?:thật |thực tế |riêng )?(?:của )?(?:chúng |tụi |nhà )?(?:tôi|mình)(?![\p{L}\p{M}])/iu;
const SHOP_TEST_RE = /(?<![\p{L}\p{M}])(?:tubu(?: tree)?|cửa hàng|đội ngũ)\s+(?:đã|vừa|từng|tự)\s+(?:tự\s+)?(?:thử|dùng|đo|kiểm tra|trải nghiệm)(?![\p{L}\p{M}])/iu;

const claimsExperience = (text: string, brief: ArticleBrief): boolean => {
  const t = text.normalize('NFC').replace(/\s+/g, ' ');
  return SELF_RE.test(t) || SELF_STORY_RE.test(t) || (SHOP_TEST_RE.test(t) && !brief.ownFacts.some((f) => f.kind === 'TEST'));
};

// Mọi đoạn lặp đều có trần: chữ do AI trả về, mã hỏng kèm hàng nghìn khoảng trắng không được làm nghẽn máy chủ.
const TOKEN_RE = /\{\{[ \t]{0,5}(nguồn|nguon|ảnh|anh)[^{}\d]{0,20}(\d{0,3})[^{}]{0,40}\}\}/giu;
const PHOTO_ONLY_RE = /^\{\{[ \t]{0,5}(?:ảnh|anh)[^{}\d]{0,20}(\d{1,3})[^{}\d]{0,20}\}\}$/iu;
const LEFTOVER_TOKEN_RE = /\{\{(?![ \t]{0,5}product:)/i;
const isSourceToken = (kind: string): boolean => /^ngu/i.test(kind);
const INLINE_TAGS = new Set(['strong', 'em', 'a', 'br']);

const textOf = (nodes: readonly ArticleNode[]): string => nodes.map((n) => (n.type === 'text' ? n.text : n.tag === 'br' ? ' ' : textOf(n.children))).join('');

const SENTENCE_RE = /(?:[^.!?…]|[.!?…](?!\s|$))+[.!?…]*/g;

/** Vị trí cần đặt dấu: cuối mỗi câu tự nhận trải nghiệm hoặc còn mã hỏng, trừ câu đã có dấu trong câu hay ngay sau câu. */
function markSpots(text: string, brief: ArticleBrief): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(SENTENCE_RE)) {
    const sentence = m[0].trimEnd();
    const end = m.index + sentence.length;
    if (!claimsExperience(sentence, brief) && !LEFTOVER_TOKEN_RE.test(sentence)) continue;
    if (sentence.includes(ARTICLE_UNVERIFIED_MARK) || text.slice(end, end + 40).trimStart().startsWith(ARTICLE_UNVERIFIED_MARK)) continue;
    out.push(end);
  }
  return out;
}

const insertMarks = (text: string, spots: readonly number[]): string => [...spots].reverse().reduce((t, at) => `${t.slice(0, at)} ${ARTICLE_UNVERIFIED_MARK}${t.slice(at)}`, text);

/** Đặt dấu vào đúng nút chữ chứa vị trí; vị trí tính theo `textOf` của cả dãy nút. */
function insertMarksInNodes(nodes: readonly ArticleNode[], spots: readonly number[]): ArticleNode[] {
  let from = 0;
  const walk = (list: readonly ArticleNode[]): ArticleNode[] =>
    list.map((n): ArticleNode => {
      if (n.type === 'el') {
        if (n.tag === 'br') {
          from += 1;
          return n;
        }
        return { ...n, children: walk(n.children) };
      }
      const start = from;
      from += n.text.length;
      const mine = spots.filter((at) => at > start && at <= from).map((at) => at - start);
      return mine.length > 0 ? { ...n, text: insertMarks(n.text, mine) } : n;
    });
  return walk(nodes);
}

const hasImage = (n: ArticleNode): boolean => n.type === 'el' && (n.tag === 'img' || n.children.some(hasImage));

/** Chỉ viện dẫn được nguồn có trong phiếu và có ý chính do người biên tập ghi. */
const citedUrl = (brief: ArticleBrief, n: string): string | null => {
  const s = brief.sources[Number(n) - 1];
  return s?.note?.trim() ? safeArticleUrl(s.url, 'href') : null;
};

function plainField(text: string, max: number, brief: ArticleBrief): string {
  const clean = normalizeMarks(text)
    .replace(TOKEN_RE, (_m, kind: string, n: string) => (isSourceToken(kind) && !citedUrl(brief, n) ? ` ${ARTICLE_UNVERIFIED_MARK}` : ''))
    .replace(/ ?\([ ,;]{0,20}\)/g, '')
    .trim();
  return cutKeepingMark(insertMarks(clean, markSpots(clean, brief)), max);
}

/**
 * Hoàn thiện bản nháp AI theo phiếu: thay mã nguồn và mã ảnh bằng link, ảnh thật; bỏ link và ảnh AI tự viết; đặt dấu kiểm vào chỗ viện dẫn nguồn không có
 * căn cứ và câu tự nhận trải nghiệm. Ảnh trong phiếu mà AI quên đặt thì nằm cuối bài.
 */
export function finishArticleDraft<T extends ArticleDraftReply>(draft: T, brief: ArticleBrief): T {
  const photos = photosOf(brief);
  const placed = new Set<number>();
  const figure = (i: number): ArticleNode | null => {
    const photo = photos[i];
    const src = photo && !placed.has(i) ? safeArticleUrl(photo.url, 'src') : null;
    if (!photo || !src) return null;
    placed.add(i);
    return { type: 'el', tag: 'figure', attrs: {}, children: [{ type: 'el', tag: 'img', attrs: { src, alt: photo.alt }, children: [] }] };
  };

  const inline = (nodes: readonly ArticleNode[]): ArticleNode[] =>
    nodes.flatMap((n): ArticleNode[] => {
      if (n.type === 'el') {
        if (n.tag === 'img') return [];
        const children = inline(n.children);
        return n.tag === 'a' ? children : [{ ...n, children }];
      }
      const text = normalizeMarks(n.text);
      const out: ArticleNode[] = [];
      let last = 0;
      for (const m of text.matchAll(TOKEN_RE)) {
        out.push({ type: 'text', text: text.slice(last, m.index) });
        last = m.index + m[0].length;
        if (!isSourceToken(m[1]!)) continue;
        const href = citedUrl(brief, m[2]!);
        out.push(href ? { type: 'el', tag: 'a', attrs: { href }, children: [{ type: 'text', text: `nguồn ${Number(m[2])}` }] } : { type: 'text', text: ARTICLE_UNVERIFIED_MARK });
      }
      out.push({ type: 'text', text: text.slice(last) });
      return out;
    });

  const blocks = (nodes: readonly ArticleNode[]): ArticleNode[] => {
    const out: ArticleNode[] = [];
    let run: ArticleNode[] = [];
    const flush = () => {
      if (run.length === 0) return;
      const nodes = inline(run);
      out.push(...insertMarksInNodes(nodes, markSpots(textOf(nodes), brief)));
      run = [];
    };
    for (const n of nodes) {
      if (n.type === 'text' || INLINE_TAGS.has(n.tag)) {
        run.push(n);
        continue;
      }
      flush();
      if (n.tag === 'img' || (n.tag === 'figure' && hasImage(n))) continue;
      const photo = n.tag === 'p' ? PHOTO_ONLY_RE.exec(textOf(n.children).normalize('NFC').trim()) : null;
      if (photo) {
        const fig = figure(Number(photo[1]) - 1);
        if (fig) out.push(fig);
        continue;
      }
      out.push({ ...n, children: blocks(n.children) });
    }
    flush();
    return out;
  };

  const body = blocks(parseArticleHtml(draft.bodyHtml));
  photos.forEach((_photo, i) => {
    const fig = figure(i);
    if (fig) body.push(fig);
  });
  return {
    ...draft,
    title: plainField(draft.title, ARTICLE_TITLE_MAX, brief),
    description: plainField(draft.description, ARTICLE_DESC_MAX, brief),
    bodyHtml: sanitizeArticleHtml(serializeArticleHtml(body)),
    faq: draft.faq.map((f) => ({ q: plainField(f.q, ARTICLE_FAQ_Q_MAX, brief), a: plainField(f.a, ARTICLE_FAQ_A_MAX, brief) })).filter((f) => f.q !== '' && f.a !== ''),
  };
}
