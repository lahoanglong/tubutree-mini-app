import type { ArticleIdeaSource, ArticleStatus } from '@prisma/client';
import { isShareableSearchTerm } from '@tubutree/shared-types';
import { looksLikePii } from '../analytics/event-props';
import { foldVietnamese } from '../catalog/search-text';

/** Phần thuần của hàng đợi chủ đề bài viết: lọc cụm, gộp cụm gần giống, đoán cụm chủ đề, dò bài đã có, chấm điểm. Không đọc DB, không đọc đồng hồ. */

export const ARTICLE_IDEA_CLUSTERS = [
  { key: 'NHA_SACH', label: 'Nhà sạch lành tính' },
  { key: 'GIAT_GIU_BE', label: 'Giặt giũ cho bé' },
  { key: 'CO_THE', label: 'Chăm sóc cơ thể thiên nhiên' },
  { key: 'HOA_QUA', label: 'Hoa và quà' },
  { key: 'THUC_PHAM', label: 'Thực phẩm và nông sản' },
  { key: 'KHAC', label: 'Khác' },
] as const;
export type ArticleIdeaCluster = (typeof ARTICLE_IDEA_CLUSTERS)[number]['key'];
export const ARTICLE_IDEA_CLUSTER_KEYS = ARTICLE_IDEA_CLUSTERS.map((c) => c.key);

/** Cùng trần với luật `SEARCH_Q` của `event-props.ts`. */
export const IDEA_TERM_MAX = 100;
const IDEA_TERM_MIN = 2;
const ALIASES_MAX = 10;

/**
 * Cụm được phép lưu: cùng hai bộ lọc mà `event-props.ts` áp cho cụm khách gõ (`looksLikePii`, `isShareableSearchTerm`), thêm luật có chữ cái và không phải link.
 */
export function isSafeIdeaTerm(term: string): boolean {
  const t = term.trim();
  if (t.length < IDEA_TERM_MIN || t.length > IDEA_TERM_MAX) return false;
  if (looksLikePii(t) || !isShareableSearchTerm(t)) return false;
  return /\p{L}/u.test(t) && !/https?:|www\.|:\/\//i.test(t);
}

export const cleanTerm = (term: string): string => term.normalize('NFC').trim().replace(/\s+/g, ' ');

const splitWords = (s: string): string[] => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Chữ đệm chỉ bỏ khi viết đủ dấu: bỏ dấu rồi thì "là" lẫn với "lá", "của" với "cua". */
const FILLER_ACCENTED = new Set(['là', 'gì', 'của', 'và', 'các']);

/** Các chữ mang nghĩa của cụm, đã gấp dấu, giữ thứ tự gõ. */
export function ideaTokens(term: string): string[] {
  const raw = splitWords(cleanTerm(term).toLocaleLowerCase('vi'));
  const kept = raw.filter((w, i) => {
    if (raw.length <= 2) return true;
    if (FILLER_ACCENTED.has(w)) return false;
    if (i === 0 && (w === 'cách' || w === 'cach')) return false;
    // "cho" cuối cụm có thể là "chó" gõ không dấu ("sua tam cho cho").
    return !(w === 'cho' && i > 0 && i < raw.length - 1);
  });
  const folded = kept.map(foldVietnamese);
  return folded.map((w, i) => (w === 'bat' && folded[i - 1] === 'rua' ? 'chen' : w));
}

/** Khoá chống trùng (cột `dedupeKey`, duy nhất): không phân biệt dấu, hoa thường, thứ tự chữ và chữ đệm. */
export const ideaKey = (term: string): string => [...ideaTokens(term)].sort().join(' ');

const TYPO_WORD_MIN = 6;
/**
 * `a` là `b` sót đúng một chữ cái (hoặc ngược lại). Không nhận thay chữ và chữ ngắn: "chanh"/"thanh", "khong"/"khoang" là những tiếng khác nhau.
 */
function missesOneLetter(a: string, b: string): boolean {
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (s.length < TYPO_WORD_MIN || l.length - s.length !== 1) return false;
  let i = 0;
  while (i < s.length && s[i] === l[i]) i += 1;
  return s.slice(i) === l.slice(i + 1);
}

interface PhraseForm {
  key: string;
  joined: string;
  sorted: string[];
}
const formOf = (term: string): PhraseForm => {
  const tokens = ideaTokens(term);
  const sorted = [...tokens].sort();
  return { key: sorted.join(' '), joined: tokens.join(''), sorted };
};

function nearlySame(a: PhraseForm, b: PhraseForm): boolean {
  if (a.sorted.length !== b.sorted.length) return false;
  const [onlyA, ...moreA] = a.sorted.filter((w) => !b.sorted.includes(w));
  const [onlyB, ...moreB] = b.sorted.filter((w) => !a.sorted.includes(w));
  return onlyA !== undefined && onlyB !== undefined && moreA.length === 0 && moreB.length === 0 && missesOneLetter(onlyA, onlyB);
}

/** Tra ý tưởng đã có theo cụm: trùng khoá, gõ dính/tách chữ, hoặc sót một chữ cái. */
export class IdeaIndex<T> {
  private readonly byKey = new Map<string, T>();
  private readonly byJoined = new Map<string, T>();
  private readonly forms: { form: PhraseForm; value: T }[] = [];

  add(term: string, value: T): void {
    const form = formOf(term);
    if (!form.key || this.byKey.has(form.key)) return;
    this.byKey.set(form.key, value);
    if (!this.byJoined.has(form.joined)) this.byJoined.set(form.joined, value);
    this.forms.push({ form, value });
  }

  find(term: string): T | undefined {
    const form = formOf(term);
    return this.byKey.get(form.key) ?? this.byJoined.get(form.joined) ?? this.forms.find((f) => nearlySame(f.form, form))?.value;
  }
}

export interface IdeaCandidate {
  term: string;
  source: ArticleIdeaSource;
  /** Số lượt tìm trong khung ngày; null khi nguồn không đếm được (bài nháp, blog cũ, biên tập). */
  count: number | null;
  cluster?: ArticleIdeaCluster;
  /** Cụm dùng để dò sản phẩm khi khác với từ khoá. */
  productQuery?: string;
  productSlugs?: readonly string[];
}

export interface StoredIdea {
  id: string;
  keyword: string;
  dedupeKey: string;
  aliases: string[];
  sources: ArticleIdeaSource[];
  searchCount: number;
}

export interface NewIdea {
  keyword: string;
  dedupeKey: string;
  aliases: string[];
  sources: ArticleIdeaSource[];
  cluster: ArticleIdeaCluster;
  searchCount: number;
  /** Có nguồn đếm được lượt tìm: đặt mốc `searchedAt`. */
  counted: boolean;
  productQuery: string;
  productSlugs: readonly string[];
}

export interface IdeaUpdate {
  id: string;
  aliases: string[];
  sources: ArticleIdeaSource[];
  /** null: giữ số cũ. */
  searchCount: number | null;
}

export interface IdeaSyncPlan {
  create: NewIdea[];
  update: IdeaUpdate[];
  /** Ý tưởng đã có mà lần nạp này có số đếm: làm mới mốc `searchedAt` dù số không đổi. */
  countedIds: string[];
  /** Số cụm bị bộ lọc bỏ. Chỉ là con số: không trả hay ghi log cụm. */
  skipped: number;
}

const hasDiacritics = (s: string): boolean => foldVietnamese(s) !== s.toLowerCase();

interface Group {
  existing: StoredIdea | null;
  phrases: string[];
  sources: ArticleIdeaSource[];
  count: number | null;
  first: IdeaCandidate;
}

/** Gộp cụm vừa đọc vào ý tưởng đã có, phần còn lại thành ý tưởng mới. Chạy lại trên cùng dữ liệu thì không ra dòng mới hay dòng cần ghi. */
export function planIdeaSync(existing: readonly StoredIdea[], candidates: readonly IdeaCandidate[]): IdeaSyncPlan {
  const index = new IdeaIndex<Group>();
  const groups: Group[] = [];
  for (const row of existing) {
    const g: Group = {
      existing: row,
      phrases: [row.keyword, ...row.aliases],
      sources: [...row.sources],
      count: null,
      first: { term: row.keyword, source: 'MANUAL', count: null },
    };
    groups.push(g);
    g.phrases.forEach((p) => index.add(p, g));
  }
  let skipped = 0;
  for (const c of candidates) {
    const term = cleanTerm(c.term);
    if (!isSafeIdeaTerm(term) || ideaTokens(term).length === 0) {
      skipped += 1;
      continue;
    }
    let g = index.find(term);
    if (!g) {
      g = { existing: null, phrases: [], sources: [], count: null, first: c };
      groups.push(g);
    }
    if (!g.phrases.some((p) => p.toLocaleLowerCase('vi') === term.toLocaleLowerCase('vi'))) g.phrases.push(term);
    index.add(term, g);
    if (!g.sources.includes(c.source)) g.sources.push(c.source);
    if (c.count !== null) g.count = (g.count ?? 0) + c.count;
  }

  const plan: IdeaSyncPlan = { create: [], update: [], countedIds: [], skipped };
  for (const g of groups) {
    if (g.existing) {
      const old = g.existing;
      const aliases = g.phrases.slice(1, 1 + ALIASES_MAX);
      if (g.count !== null) plan.countedIds.push(old.id);
      const searchCount = g.count !== null && g.count !== old.searchCount ? g.count : null;
      if (aliases.length !== old.aliases.length || g.sources.length !== old.sources.length || searchCount !== null)
        plan.update.push({ id: old.id, aliases, sources: g.sources, searchCount });
      continue;
    }
    const keyword = g.phrases.find(hasDiacritics) ?? cleanTerm(g.first.term);
    plan.create.push({
      keyword,
      dedupeKey: ideaKey(keyword),
      aliases: g.phrases.filter((p) => p !== keyword).slice(0, ALIASES_MAX),
      sources: g.sources,
      cluster: g.first.cluster ?? guessCluster(keyword),
      searchCount: g.count ?? 0,
      counted: g.count !== null,
      productQuery: g.first.productQuery ?? keyword,
      productSlugs: g.first.productSlugs ?? [],
    });
  }
  return plan;
}

const hasPhrase = (words: string, phrase: string): boolean => ` ${words} `.includes(` ${phrase} `);
const foldedWords = (s: string): string => splitWords(foldVietnamese(s)).join(' ');

/** Xét lần lượt: "giặt khăn cho bé" là giặt giũ, "mật hoa dừa" là thực phẩm chứ không phải hoa. */
const CLUSTER_PHRASES: readonly (readonly [ArticleIdeaCluster, readonly string[]])[] = [
  ['GIAT_GIU_BE', ['giat', 'nuoc xa vai', 'phoi quan ao', 'phoi do']],
  [
    'THUC_PHAM',
    ['hoa dua', 'ca phe', 'granola', 'sua hat', 'gao lut', 'nuoc tuong', 'trai cay', 'rau', 'cu qua', 'thuc pham', 'nong san', 'an vat', 'mat ong', 'banh', 'thit', 'hat dinh duong'],
  ],
  ['HOA_QUA', ['hoa tuoi', 'bo hoa', 'lang hoa', 'gio hoa', 'hoa tang', 'hoa tet', 'hoa valentine', 'hoa khai truong', 'hoa chuc mung', 'hoa hong', 'qua', 'tang']],
  [
    'CO_THE',
    ['dau goi', 'goi dau', 'dau xa', 'son', 'toc', 'da dau', 'tay trang', 'rua mat', 'duong da', 'duong am', 'da tay', 'rua tay', 'sua tam', 'tam', 'mat na', 'moi kho', 'nuoc mui'],
  ],
  [
    'NHA_SACH',
    ['lau san', 'lau nha', 'lau ban', 'lau kinh', 'lau da nang', 'rua chen', 'rua bat', 've sinh', 'nha tam', 'bon cau', 'toilet', 'don bep', 'tay rua', 'refill', 'khu mui', 'nam moc', 'o to', 'nha'],
  ],
];

export function guessCluster(term: string): ArticleIdeaCluster {
  const words = foldedWords(term);
  return CLUSTER_PHRASES.find(([, phrases]) => phrases.some((p) => hasPhrase(words, p)))?.[0] ?? 'KHAC';
}

export interface CoveringArticle {
  id: string;
  slug: string;
  title: string;
  focusKeyword: string | null;
  status: ArticleStatus;
}

/** Cụm dưới chừng này chữ quá chung ("nước giặt") để coi việc nằm trong một tiêu đề là đã có bài. */
const COVER_MIN_WORDS = 3;

/** Bài đã nói đúng chủ đề này: trùng từ khoá chính, hoặc cả cụm (từ 3 chữ) nằm liền trong từ khoá chính hay tiêu đề. Bài đang đăng được chọn trước. */
export function articleCovering(term: string, articles: readonly CoveringArticle[]): CoveringArticle | null {
  const key = ideaKey(term);
  const tokens = ideaTokens(term);
  const phrase = tokens.join(' ');
  const hits = articles.filter((a) => {
    if (a.focusKeyword && ideaKey(a.focusKeyword) === key) return true;
    if (tokens.length < COVER_MIN_WORDS) return false;
    return hasPhrase(ideaTokens(a.title).join(' '), phrase) || (!!a.focusKeyword && hasPhrase(ideaTokens(a.focusKeyword).join(' '), phrase));
  });
  return hits.find((a) => a.status === 'PUBLISHED') ?? hits[0] ?? null;
}

/** Khung ngày nên có bài, tính theo tháng-ngày giờ Việt Nam và gồm cả hai đầu; mở trước ngày lễ vài tuần để Google kịp đọc bài. */
const SEASONS: readonly { phrases: readonly string[]; from: string; to: string }[] = [
  { phrases: ['tet', 'tat nien', 'ban tho'], from: '11-20', to: '02-10' },
  { phrases: ['noel', 'giang sinh'], from: '11-10', to: '12-24' },
  { phrases: ['valentine'], from: '01-15', to: '02-14' },
  { phrases: ['8 3'], from: '02-01', to: '03-08' },
  { phrases: ['mua nom', 'nom am'], from: '01-15', to: '04-15' },
  { phrases: ['mua he'], from: '04-01', to: '08-15' },
  { phrases: ['mua mua'], from: '04-15', to: '10-31' },
  { phrases: ['trung thu'], from: '08-01', to: '10-05' },
  { phrases: ['20 10'], from: '09-15', to: '10-20' },
  { phrases: ['20 11'], from: '10-20', to: '11-20' },
  { phrases: ['mua lanh', 'hanh kho', 'mua dong'], from: '10-15', to: '02-28' },
];
const VN_OFFSET_MS = 7 * 3_600_000;

/** `in` đúng mùa, `off` trái mùa, `none` là chủ đề quanh năm. */
export function ideaSeason(term: string, now: Date): 'in' | 'off' | 'none' {
  const words = foldedWords(term);
  const hits = SEASONS.filter((s) => s.phrases.some((p) => hasPhrase(words, p)));
  if (hits.length === 0) return 'none';
  const today = new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(5, 10);
  return hits.some((s) => (s.from <= s.to ? today >= s.from && today <= s.to : today >= s.from || today <= s.to)) ? 'in' : 'off';
}

export interface IdeaScoreInput {
  keyword: string;
  searchCount: number;
  searchedAt: Date | null;
  inStock: boolean;
  hasArticle: boolean;
  legacyOverlap: boolean;
}
export interface IdeaScore {
  total: number;
  demand: number;
  stock: number;
  gap: number;
  season: number;
}

/** Số lượt tìm cũ hơn chừng này không còn nói lên nhu cầu hiện tại. */
export const SEARCH_COUNT_STALE_DAYS = 60;
const SEASON_POINTS = { in: 10, none: 5, off: 0 } as const;

/** Điểm 0..100: lượt tìm (tối đa 40, tăng chậm dần), còn hàng (25), chưa có bài (25; trùng blog cũ còn 10), mùa vụ (đúng mùa 10, quanh năm 5). */
export function ideaScore(input: IdeaScoreInput, now: Date): IdeaScore {
  const fresh = input.searchedAt !== null && now.getTime() - input.searchedAt.getTime() <= SEARCH_COUNT_STALE_DAYS * 86_400_000;
  const demand = fresh ? Math.min(40, Math.round(6 * Math.log2(1 + Math.max(0, input.searchCount)))) : 0;
  const stock = input.inStock ? 25 : 0;
  const gap = input.hasArticle ? 0 : input.legacyOverlap ? 10 : 25;
  const season = SEASON_POINTS[ideaSeason(input.keyword, now)];
  return { total: demand + stock + gap + season, demand, stock, gap, season };
}
