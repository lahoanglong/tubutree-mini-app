import { legacyKeywordOverlap } from '@tubutree/shared-types';
import {
  ARTICLE_IDEA_CLUSTER_KEYS,
  articleCovering,
  guessCluster,
  ideaKey,
  ideaScore,
  ideaSeason,
  isSafeIdeaTerm,
  planIdeaSync,
  type IdeaCandidate,
  type StoredIdea,
} from './article-idea.rules';
import { ARTICLE_IDEA_SEEDS } from './article-idea.seeds';

const cand = (term: string, over: Partial<IdeaCandidate> = {}): IdeaCandidate => ({ term, source: 'ZERO_RESULT', count: 1, ...over });
const stored = (id: string, keyword: string, over: Partial<StoredIdea> = {}): StoredIdea => ({
  id,
  keyword,
  dedupeKey: ideaKey(keyword),
  aliases: [],
  sources: ['ZERO_RESULT'],
  searchCount: 0,
  ...over,
});
const now = new Date('2026-12-23T03:00:00Z');

describe('gộp cụm gần giống', () => {
  it.each([
    ['khác dấu và hoa thường', 'Nước lau sàn', 'nuoc LAU san'],
    ['đảo thứ tự chữ', 'giặt đồ sơ sinh', 'đồ sơ sinh giặt'],
    ['thừa chữ "cách", "cho"', 'cách giặt đồ cho bé', 'giặt đồ bé'],
    ['rửa bát và rửa chén', 'nước rửa bát', 'nước rửa chén'],
    ['gõ dính', 'nuocgiat', 'nước giặt'],
    ['sót một chữ cái ở chữ dài', 'granla trái cây', 'granola trái cây'],
  ])('%s: một ý tưởng, cộng dồn lượt tìm', (_name, a, b) => {
    const plan = planIdeaSync([], [cand(a, { count: 2 }), cand(b, { count: 3 })]);
    expect(plan.create).toHaveLength(1);
    expect(plan.create[0]).toMatchObject({ searchCount: 5, aliases: [expect.any(String)] });
  });

  it.each([
    ['trà chanh', 'trà thanh'],
    ['nước giặt', 'nước giặt cho bé'],
    ['sữa tắm', 'sữa tắm cho chó'],
    ['sua tam cho cho', 'sữa tắm'],
    ['quà tết', 'quà noel'],
    ['tẩy tế bào chết da đầu', 'tẩy tế bào chết da dầu'],
    ['nước dừa', 'nước dứa'],
    ['giỏ hoa quà', 'giỏ hoa quả'],
  ])('"%s" và "%s" là hai ý tưởng', (a, b) => {
    expect(planIdeaSync([], [cand(a), cand(b)]).create).toHaveLength(2);
  });

  it('chọn cách viết có dấu làm từ khoá, giữ cách viết kia ở aliases', () => {
    const { create } = planIdeaSync([], [cand('nuoc lau san'), cand('nước lau sàn', { source: 'POPULAR_SEARCH' })]);
    expect(create[0]).toMatchObject({ keyword: 'nước lau sàn', aliases: ['nuoc lau san'], sources: ['ZERO_RESULT', 'POPULAR_SEARCH'] });
  });
});

describe('lọc số điện thoại, email trước khi lưu', () => {
  const bad = ['0912345678', 'gọi 0912 345 678', '0912_345_678', '０９１２３４５６７８', 'a@b.com', '84-912-345-678 nước giặt', 'x', 'https://a.vn/b', 'a'.repeat(101)];
  it.each(bad)('%s bị bỏ', (t) => expect(isSafeIdeaTerm(t)).toBe(false));
  it.each(['nước giặt 3,5L', 'hoa tặng mẹ 8/3', 'quà 20/10'])('%s được giữ', (t) => expect(isSafeIdeaTerm(t)).toBe(true));

  it('cụm bị lọc không vào keyword, aliases hay kế hoạch; chỉ đếm số lượng', () => {
    const plan = planIdeaSync([], [cand('nước giặt'), ...bad.map((t) => cand(t))]);
    expect(plan.skipped).toBe(bad.length);
    expect(plan.create.map((c) => [c.keyword, c.aliases])).toEqual([['nước giặt', []]]);
    expect(JSON.stringify(plan)).not.toMatch(/345|@/);
  });
});

describe('cùng chữ không dấu nhưng khác nghĩa', () => {
  const terms = ['nuoc dua', 'nước dừa', 'nước dứa', 'NƯỚC DỪA'].map((t) => cand(t));
  it('cụm không dấu chỉ vào một nhóm, không kéo hai nhóm lại; khoá chống trùng khác nhau', () => {
    const { create } = planIdeaSync([], terms);
    expect(create.map((c) => [c.keyword, c.searchCount])).toEqual([['nước dừa', 3], ['nước dứa', 1]]);
    expect(new Set(create.map((c) => c.dedupeKey)).size).toBe(2);
  });
  it('nạp lại, kể cả khi DB trả thứ tự khác, không sinh dòng hay đổi số', () => {
    const rows = planIdeaSync([], terms).create.map((c, i) => stored(`i${i}`, c.keyword, { ...c }));
    for (const r of [rows, [...rows].reverse()]) expect(planIdeaSync(r, terms)).toMatchObject({ create: [], update: [] });
  });
  it('đặt dấu kiểu cũ và kiểu mới là một', () => expect(planIdeaSync([], [cand('hoà tan bột giặt'), cand('hòa tan bột giặt')]).create).toHaveLength(1));
  it('bài về da dầu không phủ ý tưởng về da đầu', () => {
    const art = (focusKeyword: string | null, title: string) => ({ id: 'a', slug: 'a', title, focusKeyword, status: 'PUBLISHED' as const });
    expect(articleCovering('dầu gội da đầu', [art('dầu gội da dầu', 'Dầu gội da dầu loại nào tốt')])).toBeNull();
    expect(articleCovering('dầu gội da đầu', [art(null, 'Chọn dầu gội da đầu nhạy cảm')])).not.toBeNull();
  });
});

describe('nạp lần hai', () => {
  const cands = [cand('nuoc lau san', { count: 4 }), cand('nước lau sàn', { source: 'POPULAR_SEARCH', count: 2 }), cand('granla'), cand('granola')];
  it('không sinh dòng mới và không ghi gì khi dữ liệu không đổi', () => {
    const first = planIdeaSync([], cands);
    const rows = first.create.map((c, i) => stored(`i${i}`, c.keyword, { ...c }));
    const second = planIdeaSync(rows, cands);
    expect(second.create).toEqual([]);
    expect(second.update).toEqual([]);
  });

  it('lượt tìm là số của lần nạp mới, không cộng thêm vào số cũ', () => {
    const plan = planIdeaSync([stored('a', 'nước lau sàn', { searchCount: 50 })], [cand('nước lau sàn', { count: 7 })]);
    expect(plan.update).toEqual([expect.objectContaining({ id: 'a', searchCount: 7 })]);
  });

  it('nguồn không có số đếm không xoá số đã có', () => {
    const plan = planIdeaSync([stored('a', 'nước lau sàn', { searchCount: 50 })], [cand('nước lau sàn', { source: 'EDITORIAL', count: null })]);
    expect(plan.update).toEqual([expect.objectContaining({ id: 'a', searchCount: null, sources: ['ZERO_RESULT', 'EDITORIAL'] })]);
  });
});

describe('đã có bài', () => {
  const art = (focusKeyword: string | null, title = 'x', slug = 's') => ({ id: slug, slug, title, focusKeyword, status: 'PUBLISHED' as const });
  it('trùng từ khoá chính, kể cả khác dấu', () => expect(articleCovering('rua tay dung cach', [art('rửa tay đúng cách')])?.id).toBe('s'));
  it('cả cụm từ 3 chữ nằm trong tiêu đề', () => expect(articleCovering('vệ sinh tủ lạnh', [art(null, 'Vệ sinh tủ lạnh trước Tết trong 30 phút')])).not.toBeNull());
  it('cụm 2 chữ chung chung không tính là đã có bài', () => expect(articleCovering('nước giặt', [art('nước giặt cho bé', 'Nước giặt cho bé')])).toBeNull());
  it('không có bài nào hợp thì null', () => expect(articleCovering('hoa khai trương', [art('rửa tay đúng cách')])).toBeNull());
});

describe('điểm xếp hạng', () => {
  const base = { keyword: 'nước lau sàn', searchCount: 10, searchedAt: now, inStock: true, hasArticle: false, legacyOverlap: false };
  const total = (over: Partial<typeof base> = {}) => ideaScore({ ...base, ...over }, now).total;
  it('nhiều lượt tìm hơn thì cao hơn, tối đa 100', () => {
    expect(total({ searchCount: 100 })).toBeGreaterThan(total());
    expect(total({ searchCount: 1e6, keyword: 'quà tết' })).toBe(100);
  });
  it('còn hàng hơn hết hàng', () => expect(total()).toBeGreaterThan(total({ inStock: false })));
  it('chưa có bài hơn trùng blog cũ hơn đã có bài', () => {
    expect(total()).toBeGreaterThan(total({ legacyOverlap: true }));
    expect(total({ legacyOverlap: true })).toBeGreaterThan(total({ hasArticle: true }));
  });
  it('đúng mùa hơn quanh năm hơn trái mùa', () => {
    expect(total({ keyword: 'quà tết' })).toBeGreaterThan(total());
    expect(total()).toBeGreaterThan(total({ keyword: 'đèn trung thu' }));
  });
  it('số lượt tìm cũ quá 60 ngày không còn tính', () => {
    expect(total({ searchedAt: new Date(now.getTime() - 61 * 86_400_000) })).toBe(total({ searchCount: 0 }));
  });
  it('mùa tính theo giờ Việt Nam và vắt qua năm mới', () => {
    expect(ideaSeason('quà tết', new Date('2027-01-05T00:00:00Z'))).toBe('in');
    expect(ideaSeason('quà noel', new Date('2026-12-24T16:59:00Z'))).toBe('in');
    expect(ideaSeason('quà noel', new Date('2026-12-24T17:01:00Z'))).toBe('off');
    expect(ideaSeason('nước giặt', now)).toBe('none');
  });
});

describe('cụm chủ đề và ý tưởng biên tập', () => {
  it.each([
    ['nước lau sàn', 'NHA_SACH'],
    ['giặt khăn sữa', 'GIAT_GIU_BE'],
    ['dầu gội thảo dược', 'CO_THE'],
    ['bó hoa tặng mẹ', 'HOA_QUA'],
    ['mật hoa dừa', 'THUC_PHAM'],
    ['xyz', 'KHAC'],
  ])('%s vào %s', (t, c) => expect(guessCluster(t)).toBe(c));

  const editorial = ARTICLE_IDEA_SEEDS.filter((s) => s.source === 'EDITORIAL');
  it('đúng 30 ý tưởng, 6 mỗi cụm, không trùng nhau và không trùng 10 bài nháp', () => {
    expect(editorial).toHaveLength(30);
    for (const c of ARTICLE_IDEA_CLUSTER_KEYS.filter((k) => k !== 'KHAC')) expect(editorial.filter((s) => s.cluster === c)).toHaveLength(6);
    expect(planIdeaSync([], ARTICLE_IDEA_SEEDS.map((s) => ({ ...s, count: null }))).create).toHaveLength(ARTICLE_IDEA_SEEDS.length);
  });
  it('không ý tưởng biên tập nào giành từ khoá blog cũ', () => {
    expect(editorial.filter((s) => legacyKeywordOverlap(s.term).length > 0)).toEqual([]);
  });
});
