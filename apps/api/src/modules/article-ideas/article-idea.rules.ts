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

/** Khoá tư vấn Postgres cho mọi chỗ thêm dòng vào `article_ideas`: màn quản trị và lệnh nạp phải dùng chung. */
export const ARTICLE_IDEAS_LOCK_KEY = 'article-ideas';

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

interface Word {
  fold: string;
  /** Chữ có dấu, không phụ thuộc chỗ đặt dấu ("hoà" như "hòa"); rỗng khi gõ không dấu. */
  marks: string;
}
const wordOf = (w: string): Word => {
  const fold = foldVietnamese(w);
  return { fold, marks: fold === w ? '' : [...w.normalize('NFD')].sort().join('') };
};
const CHEN = wordOf('chén');

/** Các chữ mang nghĩa của cụm, giữ thứ tự gõ. */
function ideaWords(term: string): Word[] {
  const raw = splitWords(cleanTerm(term).toLocaleLowerCase('vi'));
  const kept = raw.filter((w, i) => {
    if (raw.length <= 2) return true;
    if (FILLER_ACCENTED.has(w)) return false;
    if (i === 0 && (w === 'cách' || w === 'cach')) return false;
    // "cho" cuối cụm có thể là "chó" gõ không dấu ("sua tam cho cho").
    return !(w === 'cho' && i > 0 && i < raw.length - 1);
  });
  const words = kept.map(wordOf);
  return words.map((w, i) => (w.fold === 'bat' && words[i - 1]?.fold === 'rua' ? { fold: CHEN.fold, marks: w.marks && CHEN.marks } : w));
}

/** Như `ideaWords`, đã gấp dấu. */
export const ideaTokens = (term: string): string[] => ideaWords(term).map((w) => w.fold);

/** Cùng một chữ, hoặc một bên gõ không dấu. "dừa" và "dứa" thì không. */
const sameWord = (a: Word, b: Word): boolean => a.fold === b.fold && (a.marks === b.marks || !a.marks || !b.marks);

/** Khoá gộp: không phân biệt dấu, hoa thường, thứ tự chữ và chữ đệm. */
export const ideaKey = (term: string): string => [...ideaTokens(term)].sort().join(' ');

/** Giá trị cột `dedupeKey` (duy nhất): khoá gộp, hoặc bản giữ dấu khi khoá gộp đã thuộc về một ý tưởng khác nghĩa ("nước dứa" sau "nước dừa"). */
export function ideaDedupeKey(term: string, taken: ReadonlySet<string>): string {
  const key = ideaKey(term);
  return taken.has(key) ? splitWords(cleanTerm(term).toLocaleLowerCase('vi')).sort().join(' ') : key;
}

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
  words: Word[];
  /** Dấu của cả cụm, theo thứ tự chữ đã xếp. */
  marks: string;
}
const formOf = (term: string): PhraseForm => {
  const words = ideaWords(term);
  const joined = words.map((w) => w.fold).join('');
  words.sort((a, b) => (a.fold === b.fold ? (a.marks < b.marks ? -1 : 1) : a.fold < b.fold ? -1 : 1));
  const sorted = words.map((w) => w.fold);
  return { key: sorted.join(' '), joined, sorted, words, marks: words.map((w) => w.marks).join('|') };
};

/** Cùng chữ khi bỏ dấu nhưng có chữ khác dấu nhau: hai cụm khác nghĩa. */
const clashes = (a: PhraseForm, b: PhraseForm): boolean => a.key === b.key && a.words.some((w, i) => !sameWord(w, b.words[i] ?? w));

function nearlySame(a: PhraseForm, b: PhraseForm): boolean {
  if (a.sorted.length !== b.sorted.length) return false;
  const [onlyA, ...moreA] = a.sorted.filter((w) => !b.sorted.includes(w));
  const [onlyB, ...moreB] = b.sorted.filter((w) => !a.sorted.includes(w));
  return onlyA !== undefined && onlyB !== undefined && moreA.length === 0 && moreB.length === 0 && missesOneLetter(onlyA, onlyB);
}

/**
 * Tra ý tưởng đã có theo cụm: trùng khoá, gõ dính/tách chữ, hoặc sót một chữ cái. Ý tưởng đã có một cách viết khác nghĩa với cụm đang tra thì bị loại,
 * kể cả khi nó còn cách viết không dấu trùng khoá: "nuoc dua" nằm ở "nước dừa" không kéo "nước dứa" vào theo.
 */
export class IdeaIndex<T> {
  private readonly forms: { form: PhraseForm; value: T }[] = [];
  private readonly byKey = new Map<string, { form: PhraseForm; value: T }[]>();

  add(term: string, value: T): void {
    const entry = { form: formOf(term), value };
    const same = this.byKey.get(entry.form.key) ?? [];
    if (!entry.form.key || same.some((e) => e.value === value && e.form.marks === entry.form.marks)) return;
    this.byKey.set(entry.form.key, [...same, entry]);
    this.forms.push(entry);
  }

  find(term: string): T | undefined {
    const form = formOf(term);
    const same = this.byKey.get(form.key) ?? [];
    const other = new Set(same.filter((e) => clashes(e.form, form)).map((e) => e.value));
    const open = (e: { value: T }): boolean => !other.has(e.value);
    const hit =
      same.find((e) => e.form.marks === form.marks) ??
      same.find(open) ??
      this.forms.find((e) => e.form.key !== form.key && e.form.joined === form.joined && open(e)) ??
      this.forms.find((e) => nearlySame(e.form, form) && open(e));
    return hit?.value;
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

  const taken = new Set(existing.map((r) => r.dedupeKey));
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
    const dedupeKey = ideaDedupeKey(keyword, taken);
    taken.add(dedupeKey);
    plan.create.push({
      keyword,
      dedupeKey,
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
  scheduledAt?: Date | null;
}

/** Cụm dưới chừng này chữ quá chung ("nước giặt") để coi việc nằm trong một tiêu đề là đã có bài. */
const COVER_MIN_WORDS = 3;

/** Bài đã nói đúng chủ đề này: trùng từ khoá chính, hoặc cả cụm (từ 3 chữ) nằm liền trong từ khoá chính hay tiêu đề. Bài đang đăng được chọn trước. */
export function articleCovering(term: string, articles: readonly CoveringArticle[]): CoveringArticle | null {
  const form = formOf(term);
  const words = ideaWords(term);
  const inText = (text: string): boolean => {
    const all = ideaWords(text);
    return all.some((_, at) => at + words.length <= all.length && words.every((w, i) => sameWord(w, all[at + i] ?? { fold: '', marks: '' })));
  };
  const hits = articles.filter((a) => {
    const focus = a.focusKeyword ? formOf(a.focusKeyword) : null;
    if (focus && focus.key === form.key && !clashes(focus, form)) return true;
    if (words.length < COVER_MIN_WORDS) return false;
    return inText(a.title) || (!!a.focusKeyword && inText(a.focusKeyword));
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
