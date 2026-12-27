import { ARTICLE_PRODUCTS_MAX } from '@tubutree/shared-types';
import { ideaKey } from './article-idea.rules';
import { ARTICLE_IDEA_SEEDS } from './article-idea.seeds';
import { planEditorialImport, type EditorialImportState } from './editorial-ideas-import.core';

const EDITORIAL = ARTICLE_IDEA_SEEDS.filter((s) => s.source === 'EDITORIAL');
const slugs = [...new Set(EDITORIAL.flatMap((s) => s.productSlugs ?? []))];
const state = (over: Partial<EditorialImportState> = {}): EditorialImportState => ({
  ideas: [],
  articles: [],
  products: slugs.map((slug) => ({ id: `id-${slug}`, slug, isActive: true, approvalStatus: 'APPROVED', inStock: true })),
  ...over,
});
const idea = (keyword: string, status = 'IDEA', aliases: string[] = []) => ({ keyword, aliases, dedupeKey: ideaKey(keyword), status });

describe('planEditorialImport', () => {
  it('bảng trống: thêm đủ 30 ý, ý nào cũng có món và không quá trần món của bài', () => {
    const plan = planEditorialImport(state());
    expect(plan.create).toHaveLength(30);
    expect(plan.skipped).toEqual([]);
    expect(plan.create.filter((c) => c.products.length === 0 || c.products.length > ARTICLE_PRODUCTS_MAX)).toEqual([]);
    expect(plan.missingProducts).toEqual([]);
    expect(new Set(plan.create.map((c) => c.dedupeKey)).size).toBe(30);
  });

  it('ý đã có trong hàng thì bỏ ra, kể cả gõ không dấu, nằm ở cách viết khác hoặc đã bị chủ bỏ', () => {
    const ideas = [idea('ve sinh tu lanh truoc tet'), idea('hoa ngày Valentine', 'IDEA', ['chọn hoa Valentine']), idea('dọn nhà sau Tết', 'DROPPED')];
    const plan = planEditorialImport(state({ ideas }));
    expect(plan.create).toHaveLength(27);
    expect(plan.skipped.map((s) => [s.keyword, s.reason])).toEqual([
      ['vệ sinh tủ lạnh trước Tết', 'IN_QUEUE'],
      ['dọn nhà sau Tết', 'IN_QUEUE'],
      ['chọn hoa Valentine', 'IN_QUEUE'],
    ]);
    expect(plan.skipped[1]?.detail).toContain('DROPPED');
  });

  it('ý đã có bài thì bỏ ra và nêu bài đó', () => {
    const articles = [{ id: 'a', slug: 'tay-trang', title: 'Tẩy trang đúng cách: 4 bước', focusKeyword: null, status: 'PUBLISHED' as const }];
    const plan = planEditorialImport(state({ articles }));
    expect(plan.create).toHaveLength(29);
    expect(plan.skipped).toEqual([{ keyword: 'tẩy trang đúng cách', reason: 'HAS_ARTICLE', detail: 'tay-trang (PUBLISHED)' }]);
  });

  it('món ngừng bán, chưa duyệt, hết hàng hoặc không còn: không gắn, và được báo ra', () => {
    const off = 'nuoc-mui-gia-po-lang-160ml-458227';
    const pending = 'dau-bo-tuoi-po-lang-30ml-10ml-40349e';
    const soldOut = 'nuoc-tuong-mat-hoa-dua-sokfarm-nau-2dc907';
    const gone = 'xit-khu-mui-o-to-fuwa3e-150ml-f33f4a';
    const bad = [off, pending, soldOut, gone];
    const products = state()
      .products.filter((p) => p.slug !== gone)
      .map((p) => ({ ...p, isActive: p.slug !== off, approvalStatus: p.slug === pending ? 'PENDING_REVIEW' : 'APPROVED', inStock: p.slug !== soldOut }));
    const plan = planEditorialImport(state({ products }));
    expect(plan.create).toHaveLength(30);
    expect(plan.create.flatMap((c) => c.products.map((p) => p.slug)).filter((s) => bad.includes(s))).toEqual([]);
    expect(plan.create.find((c) => c.keyword === 'tắm nước mùi già tất niên')?.products).toEqual([]);
    expect(new Set(plan.missingProducts.map((m) => m.slug))).toEqual(new Set(bad));
  });
});
