import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { GiftLanding } from '@tubutree/app-core/api/bundle';
import { FORBIDDEN_TERMS } from '@tubutree/app-core/shop-copy';
const offers = vi.hoisted(() => ({ on: true }));
vi.mock('./tet-landing-copy', async (orig) => {
  const real = await orig<typeof import('./tet-landing-copy')>();
  return {
    ...real,
    get TET_OFFERS_ON() {
      return offers.on;
    },
  };
});

import {
  ARTICLE_TET_COPY,
  ARTICLE_TET_COPY_BUDGET,
  TET_ARTICLE_SLUGS,
  TET_COMBO_TITLES,
  isTetArticle,
  loadTetComboLinks,
  tetComboLinks,
  tetCopy,
  type ArticleTetCopyKey,
} from './article-tet-combos';

const NOW = Date.parse('2026-12-02T10:00:00Z');
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const card = (slug: string, price = 100_000) => ({ id: `id-${slug}`, slug, brand: 'Fuwa3e', name: `Món ${slug}`, thumbnail: null, basePrice: price, salePrice: null, isFeatured: false, inStock: true });
const combo = (id: string, title: string, pct: number, items: { slug: string; inStock?: boolean }[], endAt = '2099-01-01T00:00:00Z') => ({
  id,
  kind: 'BUNDLE_PCT' as const,
  title,
  pct,
  endAt,
  anchorProductId: null,
  items: items.map((i) => ({ productId: `id-${i.slug}`, variationId: `v-${i.slug}`, maxQty: 1, addonPrice: null, inStock: i.inStock ?? true, product: card(i.slug) })),
});
const landing = (combos: ReturnType<typeof combo>[]): GiftLanding => ({ combos, freeshipThreshold: 199_000, giftTrialMinOrder: null });

describe('chữ khối combo Tết của bài (web)', () => {
  it('chữ và ngân sách cùng tập khoá, không câu rỗng, không dấu chấm than', () => {
    expect(Object.keys(ARTICLE_TET_COPY).sort()).toEqual(Object.keys(ARTICLE_TET_COPY_BUDGET).sort());
    for (const [key, text] of Object.entries(ARTICLE_TET_COPY)) {
      expect(text.trim(), key).not.toBe('');
      expect(text, key).not.toContain('!');
    }
  });

  it('điền giá trị dài nhất vẫn trong ngân sách', () => {
    for (const [key, max] of Object.entries(ARTICLE_TET_COPY_BUDGET) as [ArticleTetCopyKey, number][]) {
      expect(tetCopy(key, { pct: 99 }).length, key).toBeLessThanOrEqual(max);
    }
  });

  it('không câu nào dính thuật ngữ cấm', () => {
    for (const [key, text] of Object.entries(ARTICLE_TET_COPY)) {
      expect(FORBIDDEN_TERMS.filter((t) => t.pattern.test(text)).map((t) => t.use), key).toEqual([]);
    }
  });

  it('thiếu biến thì báo lỗi kèm tên khoá', () => {
    expect(() => tetCopy('pct')).toThrow('articleTet.pct');
    expect(tetCopy('pct', { pct: 10 })).toBe('Giảm 10%');
  });
});

describe('nhận ra bài Tết và combo Tết', () => {
  it('đúng 5 bài Tết đã import; bài khác không phải', () => {
    expect([...TET_ARTICLE_SLUGS].sort()).toEqual(
      ['cach-lau-ban-tho-ngay-tet', 'don-nha-don-tet-lich-don-tung-phong', 'giat-chan-man-cuoi-nam', 'qua-tet-ca-phe', 'qua-tet-cho-bo-me'].sort(),
    );
    expect(isTetArticle('qua-tet-ca-phe')).toBe(true);
    expect(isTetArticle('nuoc-rua-chen-an-toan-cho-da-tay')).toBe(false);
    expect(isTetArticle('')).toBe(false);
  });

  // Hai danh sách này chép từ API (web không import được mã API): đổi tên combo hay thêm bài Tết ở API mà quên đây thì khối combo lặng lẽ biến mất.
  it('khớp nguồn ở API: 3 tên combo của bộ 12.12 và 5 slug bài Tết đã import', () => {
    const campaign = read('../../../api/src/modules/bundles/campaign-1212-tet.ts');
    const titles = [...campaign.matchAll(/title: '(Combo Tết [^']+)'/g)].map((m) => m[1]);
    expect(titles).toHaveLength(3);
    expect([...TET_COMBO_TITLES].sort()).toEqual([...titles].sort());

    const blog = read('../../../api/src/modules/articles/blog-import.core.ts');
    const block = blog.slice(blog.indexOf('TET_2027_POSTS'), blog.indexOf('];', blog.indexOf('TET_2027_POSTS')));
    const slugs = [...block.matchAll(/slug: '([^']+)'/g)].map((m) => m[1]);
    expect(slugs).toHaveLength(5);
    expect([...TET_ARTICLE_SLUGS].sort()).toEqual([...slugs].sort());
  });
});

describe('tetComboLinks', () => {
  const an = combo('c1', 'Combo Tết An Khang', 10, [{ slug: 'an-1' }, { slug: 'an-2' }]);
  const sum = combo('c2', 'Combo Tết Sum Vầy', 5, [{ slug: 'sum-1', inStock: false }, { slug: 'sum-2' }]);
  const other = combo('c3', 'Combo bếp xanh', 10, [{ slug: 'b-1' }, { slug: 'b-2' }]);

  it('chỉ giữ combo Tết theo tên, theo thứ tự API; link tới món còn hàng đầu tiên của combo', () => {
    expect(tetComboLinks(landing([other, an, sum]), NOW)).toEqual([
      { id: 'c1', title: 'Combo Tết An Khang', pct: 10, href: '/san-pham/an-1' },
      { id: 'c2', title: 'Combo Tết Sum Vầy', pct: 5, href: '/san-pham/sum-2' },
    ]);
  });

  it('combo có chữ Tết nhưng tên không đúng 3 combo của bộ khuyến mãi thì không nhận', () => {
    expect(tetComboLinks(landing([combo('c9', 'Combo Tết tự dựng', 10, [{ slug: 'x-1' }, { slug: 'x-2' }])]), NOW)).toEqual([]);
  });

  it('combo hết hạn hay không giảm (giỏ không giảm) bị bỏ, như trang Bộ quà tặng', () => {
    expect(tetComboLinks(landing([combo('c1', 'Combo Tết An Khang', 10, [{ slug: 'a' }, { slug: 'b' }], '2026-12-01T00:00:00Z')]), NOW)).toEqual([]);
    expect(tetComboLinks({ ...landing([an]), combos: [{ ...an, saving: 0 }] }, NOW)).toEqual([]);
  });

  it('không có combo, hay không có dữ liệu: rỗng', () => {
    expect(tetComboLinks(landing([]), NOW)).toEqual([]);
    expect(tetComboLinks(undefined, NOW)).toEqual([]);
    expect(tetComboLinks(null, NOW)).toEqual([]);
  });

  it('slug món có ký tự lạ được mã hoá trong link', () => {
    const [link] = tetComboLinks(landing([combo('c1', 'Combo Tết An Khang', 10, [{ slug: 'a b/c' }, { slug: 'd' }])]), NOW);
    expect(link!.href).toBe('/san-pham/a%20b%2Fc');
  });
});

describe('loadTetComboLinks', () => {
  const an = combo('c1', 'Combo Tết An Khang', 10, [{ slug: 'an-1' }, { slug: 'an-2' }]);

  it('bài Tết: gọi trang Bộ quà tặng một lần và trả link', async () => {
    const get = vi.fn().mockResolvedValue(landing([an]));
    const links = await loadTetComboLinks({ get } as never, 'qua-tet-ca-phe', NOW);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('/bundles/gift-landing', { anonymous: true });
    expect(links.map((l) => l.id)).toEqual(['c1']);
  });

  it('chưa có ưu đãi Tết: combo đang bật cũng không hiện mức giảm trong bài, không gọi API', async () => {
    offers.on = false;
    const get = vi.fn().mockResolvedValue(landing([an]));
    const links = await loadTetComboLinks({ get } as never, 'qua-tet-ca-phe', NOW);
    offers.on = true;
    expect(links).toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });

  it('bài không phải bài Tết: không gọi API', async () => {
    const get = vi.fn();
    expect(await loadTetComboLinks({ get } as never, 'meo-giat-do', NOW)).toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });

  it('API lỗi, hay trả dữ liệu hỏng: rỗng, không ném', async () => {
    expect(await loadTetComboLinks({ get: vi.fn().mockRejectedValue(new Error('503')) } as never, 'qua-tet-ca-phe', NOW)).toEqual([]);
    expect(await loadTetComboLinks({ get: vi.fn().mockResolvedValue({ combos: 'hỏng' }) } as never, 'qua-tet-ca-phe', NOW)).toEqual([]);
  });
});
