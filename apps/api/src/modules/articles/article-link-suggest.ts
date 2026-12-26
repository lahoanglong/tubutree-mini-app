import { parseArticleHtml, type ArticleNode } from '@tubutree/shared-types';
import { LINK_PAGES, newStyleTone, type LinkBan, type LinkPick } from './article-link-picks';

/**
 * Gợi ý liên kết trong thân bài Cẩm nang: cụm chữ CÓ SẴN trong bài và đích trong site (bài khác, trang chủ đề, sản phẩm còn hàng). Thuần tính toán, không gọi AI,
 * không ghi gì: người biên tập bấm từng gợi ý ở form rồi tự lưu.
 *
 * So chữ sau khi bỏ dấu, nhưng hai cụm cùng có dấu mà khác dấu thì không khớp ("bàn chải tre" khác "bàn chải trẻ").
 */
export const ARTICLE_LINKS_MAX = 6;
/** Mỗi loại đích giữ tối đa chừng này trước, chỗ còn thừa mới bù bằng loại khác: bài nào cũng vừa dẫn sang bài liên quan vừa dẫn tới sản phẩm. */
const QUOTA = { article: 3, product: 2, topic: 1 } as const;
/** Cụm rút từ tiêu đề có ở quá tỉ lệ này của các bài khác thì là chữ thường gặp ("hướng dẫn", "sản phẩm"), không chỉ về một bài. */
const COMMON_SHARE = 0.4;
/** Bài đích phải nhắc cụm rút từ tiêu đề ít nhất chừng này lần thì mới coi là nói về nó. */
const MIN_TARGET_MENTIONS = 3;
const MAX_PHRASE_WORDS = 8;
/** Phải khớp `AROUND` của `packages/app-core/src/content/article-link-insert.ts`. */
const AROUND = 40;

export interface LinkArticle {
  slug: string;
  title: string;
  focusKeyword: string | null;
  topicSlug: string | null;
  bodyHtml: string;
}
export interface LinkTopic {
  slug: string;
  name: string;
}
export interface LinkProduct {
  slug: string;
  name: string;
  brand: string | null;
  sold: number;
  /** Đang bán công khai và còn hàng. Món không bán vẫn được truyền vào để tên của nó chặn cụm ngắn hơn nằm bên trong. */
  sellable: boolean;
  /** Đã gắn kèm bài ở khối "Mua chính hãng". */
  attached: boolean;
}
export interface LinkSuggestInput {
  article: LinkArticle;
  others: readonly LinkArticle[];
  topics: readonly LinkTopic[];
  products: readonly LinkProduct[];
  /** Chỗ chọn tay và cụm cấm của bài này (`curatedLinks`). */
  picks?: readonly LinkPick[];
  bans?: readonly LinkBan[];
  /** Mã nhóm hàng đang có món còn bán. */
  categories?: ReadonlySet<string>;
}
export interface ArticleLinkSuggestion {
  kind: 'article' | 'topic' | 'product' | 'page';
  /** Cụm chữ đúng như trong bài. */
  anchor: string;
  /** Câu chứa cụm chữ, để người duyệt đọc. */
  context: string;
  /** Tối đa `AROUND` ký tự ngay trước và ngay sau cụm trong cùng khối, để `insertArticleLink` (app-core) chèn đúng chỗ đã chọn. */
  before: string;
  after: string;
  href: string;
  label: string;
  reason: string;
}

interface Word {
  base: string;
  marks: string;
  start: number;
  end: number;
}
type Phrase = readonly Word[];

const WORD_RE = /[\p{L}\p{M}\p{N}]+/gu;

/** Dấu xếp theo thứ tự cố định nên "khoẻ" và "khỏe" (dấu đặt khác chữ) là một. */
function foldWord(raw: string): { base: string; marks: string } {
  const nfd = raw.toLowerCase().normalize('NFD');
  const marks = (nfd.match(/[\u0300-\u036fđ]/g) ?? []).sort().join('');
  return { base: nfd.replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd'), marks };
}

/** Các dãy chữ liền nhau chỉ cách bằng khoảng trắng: dấu câu cắt dãy, nên cụm không bao giờ ghép qua dấu câu. */
function wordRuns(text: string): Word[][] {
  const runs: Word[][] = [];
  let last = -1;
  for (const m of text.matchAll(WORD_RE)) {
    const w = { ...foldWord(m[0]), start: m.index, end: m.index + m[0].length };
    if (last !== -1 && /^\s+$/.test(text.slice(last, w.start))) runs[runs.length - 1]!.push(w);
    else runs.push([w]);
    last = w.end;
  }
  return runs;
}

const baseKey = (p: Phrase): string => p.map((w) => w.base).join(' ');
const fullKey = (p: Phrase): string => p.map((w) => `${w.base}${w.marks}`).join(' ');
const isUnmarked = (p: Phrase): boolean => p.every((w) => w.marks === '');

/**
 * `phrase` nằm ở `run[at…]`: cùng chữ sau khi bỏ dấu, và dấu cũng trùng trừ khi bài gõ hoàn toàn không dấu. `loose` (từ khoá admin gõ tay) nhận cả cụm gõ không
 * dấu; tên chủ đề và tên hàng thì không, vì "Da tay" đúng chính tả là chữ không dấu và không phải "đã tẩy".
 */
function matchesAt(run: readonly Word[], at: number, phrase: Phrase, loose: boolean): boolean {
  if (at + phrase.length > run.length) return false;
  for (let i = 0; i < phrase.length; i++) if (run[at + i]!.base !== phrase[i]!.base) return false;
  const slice = run.slice(at, at + phrase.length);
  return slice.every((w, i) => w.marks === phrase[i]!.marks) || isUnmarked(slice) || (loose && isUnmarked(phrase));
}

interface Segment {
  text: string;
  runs: Word[][];
  /** Chữ của cả khối (đoạn, gạch đầu dòng, ô bảng) chứa khúc này, kể cả phần in đậm và phần đã có liên kết; `offset` là chỗ khúc này bắt đầu trong khối. */
  block: { text: string };
  offset: number;
  /** Đoạn văn và gạch đầu dòng thường; chữ trong khung tóm tắt hay ô bảng chỉ dùng khi không còn chỗ nào khác. */
  prose: boolean;
}

const NOT_LINKABLE = new Set(['h2', 'h3', 'h4', 'figcaption', 'th']);
const TOKEN_RE = /\{\{product:([^{}\s]+)\}\}/g;

/** Đường dẫn trong site của một href (bỏ tên miền tubutree.com, tham số, neo, gạch cuối). */
const sitePath = (href: string): string =>
  href
    .trim()
    .replace(/^https?:\/\/(?:www\.)?tubutree\.com/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');

/** Khúc chữ được phép gắn liên kết, cùng các đích và cụm chữ đã có liên kết. */
function readBody(html: string) {
  const segments: Segment[] = [];
  const linkedPaths = new Set<string>();
  const linkedPhrases = new Set<string>();
  const linkText = (nodes: readonly ArticleNode[]): string => nodes.map((n) => (n.type === 'text' ? n.text : linkText(n.children))).join('');
  let block = { text: '' };
  const walk = (nodes: readonly ArticleNode[], prose: boolean) => {
    for (const n of nodes) {
      if (n.type === 'text') {
        const tokens = [...n.text.matchAll(TOKEN_RE)];
        for (const t of tokens) linkedPaths.add(`/san-pham/${t[1]!}`);
        if (tokens.length === 0) segments.push({ text: n.text, runs: wordRuns(n.text), block, offset: block.text.length, prose });
        block.text += n.text;
      } else if (n.tag === 'a') {
        if (n.attrs.href) linkedPaths.add(sitePath(n.attrs.href));
        linkedPhrases.add(wordRuns(linkText(n.children)).map(baseKey).join(' '));
        block.text += linkText(n.children);
      } else if (n.tag === 'br') {
        block.text += '\n';
      } else if (n.tag === 'strong' || n.tag === 'em') {
        walk(n.children, prose);
      } else {
        block = { text: '' };
        if (!NOT_LINKABLE.has(n.tag)) walk(n.children, prose && n.tag !== 'blockquote' && n.tag !== 'td');
        block = { text: '' };
      }
    }
  };
  walk(parseArticleHtml(html), true);
  return { segments, linkedPaths, linkedPhrases };
}

interface Spot {
  segment: number;
  start: number;
  end: number;
}
const overlaps = (a: Spot, b: Spot): boolean => a.segment === b.segment && a.start < b.end && b.start < a.end;

/** Chữ liền ngay trước chỗ này trong khối, dù nằm ở thẻ khác ("máy <strong>rửa chén</strong>"); không có khi trước đó là dấu câu hay đầu khối. */
function wordBefore({ block, offset }: Segment, { start }: Spot): Word | undefined {
  const text = block.text.slice(Math.max(0, offset + start - AROUND), offset + start);
  const last = wordRuns(text).at(-1)?.at(-1);
  return last && text.slice(last.end).trim() === '' ? last : undefined;
}

/** Câu chứa chỗ này, đọc trên cả khối nên không mất phần in đậm hay phần đã có liên kết. */
function sentenceAt(segment: Segment, spot: Spot): string {
  const { text } = segment.block;
  const start = segment.offset + spot.start;
  const end = segment.offset + spot.end;
  let from = 0;
  let to = text.length;
  for (const m of text.matchAll(/[.!?…;](?=\s)/g)) {
    const stop = m.index + 1;
    if (stop <= start) from = stop;
    else if (stop >= end) {
      to = stop;
      break;
    }
  }
  return text.slice(from, to).trim();
}

/** Từ nối và từ chức năng: cụm rút từ tiêu đề không bắt đầu hay kết thúc bằng chúng. */
const STOP = new Set(
  wordRuns(
    'và của cho có là khi thế nào ra sao theo với từ một các những gì được trong ở tại vì bao nhiêu nhưng làm vẫn không lại ít nhất mỗi nên cần để bắt ghi thêm mấy giúp chưa này đó về thể gây trước sau bên mà hay hoặc cùng cũng rất ngày',
  )
    .flat()
    .map((w) => fullKey([w])),
);
const isStop = (w: Word): boolean => STOP.has(fullKey([w]));

/** Cụm quá chung để chỉ về một bài, dù tiêu đề của bài đó có và thân bài nhắc nhiều. Từ khoá chính trùng trọn cụm thì không xét danh sách này. */
const GENERIC = ` ${wordRuns(
  'hỏi bác sĩ nhi, giảm tiếp xúc, thường gặp, chuẩn bị, mốc tham khảo, nguyên nhân, nguồn gốc, đúng cách, lưu ý, quan trọng, hướng dẫn, khuyến cáo, sản phẩm, gia dụng, thiên nhiên, châu Âu, bố mẹ, trẻ nhỏ, đồ ăn uống, quần áo, vệ sinh, cất giữ, lau dọn, dọn dẹp, cuối năm, gia đình, sức khoẻ, dị ứng, giặt riêng',
)
  .map(fullKey)
  .join(' | ')} `;
/** Kể cả khi cụm chỉ là một mẩu của cụm chung ("sĩ nhi" trong "hỏi bác sĩ nhi"). */
const isGeneric = (key: string): boolean => GENERIC.includes(` ${key} `);

/** Danh từ đứng ngay trước làm cụm thành một thứ khác: "máy rửa chén", "nước rửa tay", "muỗng cà phê", "mật hoa dừa". */
const HEAD_NOUNS = new Set(wordRuns('nước máy gel bọt xịt viên muối muỗng thìa mật đường tinh kem khăn').flat().map((w) => fullKey([w])));

/** Đơn vị đong đứng trước tên hàng thì cụm là nguyên liệu, không phải món hàng: "một muỗng cà phê muối". */
const MEASURES = new Set(wordRuns('muỗng thìa').flat().map((w) => fullKey([w])));

/** Mọi cụm từ 2 chữ trở lên trong tiêu đề hay từ khoá, không bắt đầu hoặc kết thúc bằng từ nối. */
function subPhrases(text: string): Phrase[] {
  const out: Phrase[] = [];
  for (const run of wordRuns(text)) {
    for (let i = 0; i < run.length; i++) {
      for (let j = i + 2; j <= Math.min(run.length, i + MAX_PHRASE_WORDS); j++) {
        if (!isStop(run[i]!) && !isStop(run[j - 1]!)) out.push(run.slice(i, j));
      }
    }
  }
  return out;
}

/** Chữ mở đầu phần mô tả hương, dạng, bao bì trong tên hàng: cắt ở đây ra tên loại ngắn hơn ("nước giặt hương Cam" thành "nước giặt"). */
const NAME_CUTS = new Set(['dạng', 'hương', 'cho', 'túi', 'chiết', 'sả', 'quế', 'và', 'hộp', 'lon']);

/** Tên loại hàng rút từ tên sản phẩm (bỏ thương hiệu, dung tích, refill, combo), dài trước ngắn sau; tên một chữ thì bỏ vì quá chung. */
export function productPhrases(name: string, brand: string | null): string[] {
  const clean = name
    .normalize('NFC')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .trim()
    .replace(/^combo\s+\d+\s+(?:(?:chai|bánh|gói|hộp|túi)\s+)?/i, '')
    .replace(/^refill\s+/i, '')
    .toLowerCase();
  const head = wordRuns(clean)[0] ?? [];
  const brandHead = brand ? wordRuns(brand)[0]?.[0]?.base : undefined;
  const stop = head.findIndex((w) => /^\d/.test(w.base) || w.base === brandHead);
  const type = (stop === -1 ? head : head.slice(0, stop)).map((w) => clean.slice(w.start, w.end));
  // Tên thương hiệu viết kiểu "C&Sea" để sót một chữ cái lẻ ở cuối.
  if (type.at(-1)?.length === 1) type.pop();
  const cut = type.findIndex((w, i) => i >= 2 && NAME_CUTS.has(w));
  return (cut === -1 ? [type] : [type, type.slice(0, cut)]).filter((p) => p.length >= 2 && p.length <= MAX_PHRASE_WORDS).map((p) => p.join(' '));
}

/** Refill, combo và chai dùng thử (tới 100ml): chỉ chọn khi loại hàng đó không còn chai thường. */
const isOddPack = (name: string): boolean => /^\s*(?:refill|combo)\b|(?:^|\s)(?:\d{1,2}|100)\s?ml\b/i.test(name);

/** Câu cảnh báo an toàn: gắn link mua hàng ở đây là phản cảm. */
const HAZARD = /nuốt|ngộ độc|khí độc|chống độc|dị ứng|kích ứng|dính mắt|cấp cứu|bỏng|gây bệnh|gây hại|giống nước ngọt|uống nhầm|được nếm/iu;

interface Candidate {
  kind: ArticleLinkSuggestion['kind'];
  phrase: Phrase;
  spots: Spot[];
  score: number;
  href: string;
  label: string;
  reason: string;
}
type SpotsOf = (phrase: Phrase, loose?: boolean) => Spot[];
type Chosen = Omit<Candidate, 'spots' | 'score'> & { spot: Spot };

/** Chỗ chọn tay trong bài: đúng cụm và đúng chữ hai bên, không kể chỗ đặt dấu. Không thấy khi câu đã sửa, hoặc cụm nay nằm trong tiêu đề hay liên kết. */
function pickSpot(segments: readonly Segment[], { anchor, before, after }: LinkPick): Spot | undefined {
  for (const [segment, { text: raw, block, offset }] of segments.entries()) {
    const text = newStyleTone(raw);
    for (let start = text.indexOf(anchor); start !== -1; start = text.indexOf(anchor, start + 1)) {
      const end = start + anchor.length;
      const [a, b] = [offset + start, offset + end];
      const around = newStyleTone(block.text);
      if (around.slice(Math.max(0, a - AROUND), a) === before && around.slice(b, b + AROUND) === after) return { segment, start, end };
    }
  }
  return undefined;
}

/** Tên và loại của đích chọn tay; không có khi bài đã gỡ, món hết bán hay nhóm hàng không còn món nào bán. */
function pickTarget(href: string, { article, others, products, categories }: LinkSuggestInput): Pick<Chosen, 'kind' | 'label'> | undefined {
  const slug = /^\/(?:cam-nang|san-pham)\/([^/?#]+)$/.exec(href)?.[1];
  if (slug && href.startsWith('/cam-nang/')) {
    const title = others.find((o) => o.slug === slug && o.slug !== article.slug)?.title;
    return title === undefined ? undefined : { kind: 'article', label: title };
  }
  if (slug) {
    const name = products.find((p) => p.slug === slug && p.sellable)?.name;
    return name === undefined ? undefined : { kind: 'product', label: name };
  }
  const label = LINK_PAGES[href];
  const category = /\?category=(.+)$/.exec(href)?.[1];
  return label === undefined || (category && !categories?.has(category)) ? undefined : { kind: 'page', label };
}

export function suggestArticleLinks(input: LinkSuggestInput): ArticleLinkSuggestion[] {
  const { article, others, topics, picks = [], bans = [] } = input;
  const bannedHrefs = new Set(bans.map((b) => b.href));
  // Món cấm coi như không bán: loại hàng đó còn món khác thì chọn món khác, và tên của nó vẫn chặn tên ngắn hơn.
  const products = input.products.map((p) => (bannedHrefs.has(`/san-pham/${p.slug}`) ? { ...p, sellable: false } : p));
  const { segments, linkedPaths, linkedPhrases } = readBody(article.bodyHtml);

  // Tập cụm có trong bài: loại nhanh hàng nghìn tên hàng và cụm tiêu đề trước khi dò từng chỗ.
  const present = new Set<string>();
  for (const { runs } of segments) {
    for (const run of runs) for (let i = 0; i < run.length; i++) for (let j = i + 2; j <= Math.min(run.length, i + MAX_PHRASE_WORDS); j++) present.add(baseKey(run.slice(i, j)));
  }
  const spotsOf: SpotsOf = (phrase, loose = false) => {
    const found: Spot[] = [];
    if (phrase.length <= MAX_PHRASE_WORDS && !present.has(baseKey(phrase))) return found;
    segments.forEach((s, segment) => {
      for (const run of s.runs) {
        for (let i = 0; i + phrase.length <= run.length; i++) {
          if (matchesAt(run, i, phrase, loose)) found.push({ segment, start: run[i]!.start, end: run[i + phrase.length - 1]!.end });
        }
      }
    });
    return [...found.filter((x) => segments[x.segment]!.prose), ...found.filter((x) => !segments[x.segment]!.prose)];
  };
  // Dò trên chữ cả khối chứ không trên từng khúc: bôi đậm một phần cụm cấm không làm nó lọt.
  const banPhrases = bans.map((b) => wordRuns(b.phrase).flat());
  const bannedAreas = [...new Set(banPhrases.length > 0 ? segments.map((s) => s.block) : [])].flatMap((block) =>
    wordRuns(block.text).flatMap((run) =>
      banPhrases.flatMap((phrase) => run.flatMap((w, i) => (matchesAt(run, i, phrase, false) ? [{ block, start: w.start, end: run[i + phrase.length - 1]!.end }] : []))),
    ),
  );
  const isBanned = (s: Spot): boolean => {
    const { block, offset } = segments[s.segment]!;
    return bannedAreas.some((x) => x.block === block && x.start < offset + s.end && offset + s.start < x.end);
  };

  const byPlace = (a: Chosen, b: Chosen): number => a.spot.segment - b.spot.segment || a.spot.start - b.spot.start;
  const handPicked = (weak: boolean): Chosen[] =>
    picks
      .filter((p) => (p.weak ?? false) === weak && !bannedHrefs.has(p.href) && !linkedPaths.has(sitePath(p.href)))
      .flatMap((p) => {
        const target = pickTarget(p.href, { ...input, products });
        const spot = pickSpot(segments, p);
        if (!target || !spot || isBanned(spot)) return [];
        return [{ ...target, href: p.href, spot, phrase: wordRuns(p.anchor).flat(), reason: weak ? 'Chỗ phụ, bỏ qua cũng được.' : 'Biên tập đã chọn chỗ này.' }];
      })
      .sort(byPlace);
  const strong = handPicked(false);
  const weak = handPicked(true);

  const names = productNames(products, spotsOf);
  /** Chỗ cho bài và chủ đề: cụm phải đứng trọn nghĩa, không nằm trong tên hàng dài hơn hay sau một danh từ ghép với nó. */
  const wholeSpotsOf: SpotsOf = (phrase, loose) =>
    spotsOf(phrase, loose).filter((s) => {
      if (names.some((n) => n.phrase.length > phrase.length && n.spots.some((x) => overlaps(x, s)))) return false;
      const before = wordBefore(segments[s.segment]!, s);
      return !before || !HEAD_NOUNS.has(fullKey([before]));
    });
  const onSale = new Set(names.filter((n) => n.rows.some((r) => r.product.sellable)).map((n) => fullKey(n.phrase)));

  const candidates = [
    ...articleCandidates(
      present,
      others.filter((o) => o.slug !== article.slug),
      onSale,
      wholeSpotsOf,
    ),
    ...productCandidates(segments, names),
    ...topicCandidates(
      topics.filter((t) => t.slug !== article.topicSlug),
      wholeSpotsOf,
    ),
  ].filter((c) => !linkedPaths.has(c.href) && !linkedPhrases.has(baseKey(c.phrase)));
  candidates.sort((a, b) => b.score - a.score || b.phrase.length - a.phrase.length || a.href.localeCompare(b.href));

  const chosen = [...strong, ...weak];
  const pick = (c: Candidate): void => {
    if (chosen.length >= ARTICLE_LINKS_MAX || chosen.some((x) => x.href === c.href || baseKey(x.phrase) === baseKey(c.phrase))) return;
    const spot = c.spots.find((s) => !isBanned(s) && !chosen.some((x) => overlaps(x.spot, s)));
    if (spot) chosen.push({ ...c, spot });
  };
  for (const kind of ['article', 'product', 'topic'] as const) {
    for (const c of candidates) if (c.kind === kind && chosen.filter((x) => x.kind === kind).length < QUOTA[kind]) pick(c);
  }
  for (const c of candidates) pick(c);

  const found = chosen.slice(strong.length + weak.length).sort(byPlace);
  return [...strong, ...found, ...weak].map(({ kind, spot, href, label, reason }) => {
    const segment = segments[spot.segment]!;
    const { text } = segment.block;
    const [start, end] = [segment.offset + spot.start, segment.offset + spot.end];
    return {
      kind,
      anchor: text.slice(start, end),
      context: sentenceAt(segment, spot),
      before: text.slice(Math.max(0, start - AROUND), start),
      after: text.slice(end, end + AROUND),
      href,
      label,
      reason,
    };
  });
}

/** `onSale`: tên loại hàng đang bán. Cụm trùng tên loại hàng dành cho sản phẩm, trừ khi tiêu đề bài mở đầu bằng chính cụm đó. */
function articleCandidates(present: ReadonlySet<string>, targets: readonly LinkArticle[], onSale: ReadonlySet<string>, spotsOf: SpotsOf): Candidate[] {
  let bodies: string[] | null = null;
  const memo = new Map<string, number[]>();
  /** Số lần cụm có trong từng bài đích (kể cả tiêu đề). */
  const mentions = (phrase: Phrase): number[] => {
    const key = fullKey(phrase);
    const known = memo.get(key);
    if (known) return known;
    bodies ??= targets.map((t) => {
      const plain = `${t.title}\n${t.bodyHtml.replace(/<[^>]*>/g, ' . ').replace(/&nbsp;/g, ' ').replace(TOKEN_RE, ' . ')}`;
      return ` ${wordRuns(plain).map(fullKey).join(' | ')} `;
    });
    const counts = bodies.map((b) => b.split(` ${key} `).length - 1);
    memo.set(key, counts);
    return counts;
  };

  const out: Candidate[] = [];
  targets.forEach((t, index) => {
    const target = { kind: 'article' as const, href: `/cam-nang/${t.slug}`, label: t.title };
    const keyword = wordRuns(t.focusKeyword ?? '');
    if (keyword.length === 1 && keyword[0]!.length >= 2) {
      const spots = spotsOf(keyword[0]!, true);
      if (spots.length > 0) out.push({ ...target, phrase: keyword[0]!, spots, score: 1000 + keyword[0]!.length, reason: `Trùng từ khoá chính "${t.focusKeyword!.trim()}" của bài này.` });
    }
    const seen = new Set<string>();
    const opening = `${fullKey(wordRuns(t.title)[0] ?? [])} `;
    for (const phrase of [...subPhrases(t.title), ...subPhrases(t.focusKeyword ?? '')]) {
      const key = fullKey(phrase);
      if (seen.has(key) || isGeneric(key) || !present.has(baseKey(phrase))) continue;
      seen.add(key);
      if (onSale.has(key) && !opening.startsWith(`${key} `)) continue;
      const counts = mentions(phrase);
      const own = counts[index]!;
      const rest = counts.filter((_, i) => i !== index);
      if (own < MIN_TARGET_MENTIONS || rest.some((n) => n >= own)) continue;
      const share = rest.length === 0 ? 0 : rest.filter((n) => n > 0).length / rest.length;
      if (share > COMMON_SHARE) continue;
      const spots = spotsOf(phrase);
      if (spots.length > 0) out.push({ ...target, phrase, spots, score: own * (1 - share) * phrase.length, reason: `Bài này nói kỹ về cụm đó (nhắc ${own} lần).` });
    }
  });
  return out;
}

function topicCandidates(topics: readonly LinkTopic[], spotsOf: SpotsOf): Candidate[] {
  return topics.flatMap((t) =>
    wordRuns(t.name)
      .filter((p) => p.length >= 2)
      .map((phrase) => ({ kind: 'topic' as const, phrase, spots: spotsOf(phrase), score: phrase.length, href: `/cam-nang/chu-de/${t.slug}`, label: t.name, reason: `Trùng tên chủ đề "${t.name}".` }))
      .filter((c) => c.spots.length > 0),
  );
}

interface ProductName {
  phrase: Phrase;
  /** Mọi chỗ tên này có trong bài. */
  spots: Spot[];
  /** Các món mang tên này; `full` là tên loại đầy đủ, không phải tên đã cắt ngắn. */
  rows: { full: boolean; product: LinkProduct }[];
}

/** Tên loại hàng có mặt trong bài, dài trước ngắn sau. */
function productNames(products: readonly LinkProduct[], spotsOf: SpotsOf): ProductName[] {
  const byPhrase = new Map<string, ProductName['rows']>();
  for (const product of products) {
    productPhrases(product.name, product.brand).forEach((phrase, i) => {
      const row = { full: i === 0, product };
      const rows = byPhrase.get(phrase);
      if (rows) rows.push(row);
      else byPhrase.set(phrase, [row]);
    });
  }
  return [...byPhrase]
    .map(([text, rows]) => {
      const phrase = wordRuns(text)[0]!;
      return { phrase, rows, spots: spotsOf(phrase) };
    })
    .filter((n) => n.spots.length > 0)
    .sort((a, b) => b.phrase.length - a.phrase.length);
}

function productCandidates(segments: readonly Segment[], names: readonly ProductName[]): Candidate[] {
  const rank = ({ full, product }: ProductName['rows'][number]): number[] => {
    const usual = !isOddPack(product.name);
    return [usual && product.attached ? 1 : 0, usual ? 1 : 0, full ? 1 : 0, product.sold];
  };
  const taken: Spot[] = [];
  const out: Candidate[] = [];
  for (const { phrase, rows, spots } of names) {
    // Chỗ chữ đã thuộc tên dài hơn (kể cả món ngừng bán) thì tên ngắn không được nhận.
    const free = spots.filter((s) => !taken.some((x) => overlaps(x, s)));
    taken.push(...free);
    const safe = free.filter((s) => {
      const segment = segments[s.segment]!;
      const unit = wordBefore(segment, s);
      return !HAZARD.test(sentenceAt(segment, s).normalize('NFC')) && !(unit && MEASURES.has(fullKey([unit])));
    });
    if (safe.length === 0) continue;
    const best = rows
      .filter((r) => r.product.sellable)
      .sort((a, b) => {
        const [x, y] = [rank(a), rank(b)];
        const i = x.findIndex((v, k) => v !== y[k]);
        return i === -1 ? a.product.slug.localeCompare(b.product.slug) : y[i]! - x[i]!;
      })[0]?.product;
    if (!best) continue;
    out.push({
      kind: 'product',
      phrase,
      spots: safe,
      score: (best.attached ? 100 : 0) + phrase.length,
      href: `/san-pham/${best.slug}`,
      label: best.name,
      reason: best.attached ? 'Trùng tên sản phẩm đã gắn kèm bài, còn hàng.' : 'Trùng tên sản phẩm đang bán, còn hàng.',
    });
  }
  return out;
}
