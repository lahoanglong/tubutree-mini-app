// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Ba trạng thái của /tet với khối combo THẬT (page.spec.tsx thay khối đó bằng bản giả): cờ tắt, bật có combo, bật mà không combo nào còn hàng.

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/tet',
}));
vi.mock('@/lib/core-http-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/core-http-server')>()),
  createServerHttp: () => ({ get: mocks.get }),
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: null, status: 'anonymous', initialized: true }) }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'anonymous' }));
vi.mock('@/lib/use-public-config', async (orig) => ({ ...(await orig<typeof import('@/lib/use-public-config')>()), usePublicConfig: () => ({ seasonalTheme: null, isLoaded: true, isPending: false }) }));

const offers = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/tet-landing-copy', async (orig) => {
  const real = await orig<typeof import('@/lib/tet-landing-copy')>();
  return {
    ...real,
    get TET_OFFERS_ON() {
      return offers.on;
    },
  };
});

import { TET_ARTICLE_SLUGS } from '@/lib/article-tet-combos';
import { TET_COPY, TET_EVE, TET_GIFT_COPY } from '@/lib/tet-landing-copy';
import TetPage, { generateMetadata } from './page';

const item = (id: string, name: string, price: number) => ({
  productId: id, variationId: `v-${id}`, maxQty: 1, addonPrice: null, inStock: true,
  product: { id, slug: `sp-${id}`, brand: 'Tubu', name, thumbnail: null, basePrice: price, salePrice: null, isFeatured: false, inStock: true },
});
const combo = (id: string, items: ReturnType<typeof item>[]) => ({ id, kind: 'BUNDLE_PCT', title: `Combo ${id}`, pct: 10, endAt: '2099-01-01T00:00:00Z', anchorProductId: null, items });
const COMBOS = [
  combo('dọn nhà', [item('a', 'Nước lau sàn', 150_000), item('b', 'Nước rửa chén', 100_000)]),
  combo('nhâm nhi', [item('c', 'Cà phê rang xay', 400_000), item('d', 'Trà gừng', 300_000)]),
];
const article = (slug: string) => ({ slug, title: `Bài ${slug}`, description: 'Gợi ý.', coverImage: null, coverAlt: null, publishedAt: '2026-11-30T15:00:00.000Z', updatedAt: '2026-11-30T15:00:00.000Z', topic: null });

const ON = { enabled: true, countdownTo: TET_EVE, coupon: null, orderBy: '2099-01-28T16:59:59.000Z' };
let articles: unknown;
const serve = (tet: unknown, combos: unknown[]) =>
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/campaigns/tet-landing') return tet;
    if (path === '/bundles/gift-landing') return { combos, freeshipThreshold: 199_000, giftTrialMinOrder: null };
    if (path === '/articles') {
      if (articles instanceof Error) throw articles;
      return articles;
    }
    throw new Error(`đường dẫn lạ ${path}`);
  });
const page = async () => {
  const box = document.createElement('div');
  const el = await TetPage();
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};

beforeEach(() => {
  offers.on = true;
  mocks.get.mockReset();
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2027-01-05T03:00:00Z') });
  articles = { data: ['bai-la', ...[...TET_ARTICLE_SLUGS].reverse()].map(article), meta: { page: 1, limit: 12, total: 6 } };
  return () => vi.useRealTimers();
});

describe('/tet: ba trạng thái', () => {
  it('cờ tắt: 404, không gọi combo hay bài viết', async () => {
    serve({ enabled: false, countdownTo: null, coupon: null, orderBy: null }, COMBOS);
    await expect(TetPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.get.mock.calls.map(([p]) => p)).toEqual(['/campaigns/tet-landing']);
  });

  it('bật, có combo: đếm tới Tết, hạn đặt, bộ lọc, combo, rồi 5 bài Tết đúng thứ tự (bài lạ do API cũ trả về bị bỏ)', async () => {
    serve(ON, COMBOS);
    const box = await page();
    const text = box.textContent!;
    expect(text).toContain(TET_COPY.sub);
    expect(text).toContain(TET_COPY.countdownToTet);
    expect(text).not.toContain(TET_COPY.countdownLead);
    expect(box.querySelector('[data-testid="tet-order-by"]')!.textContent).toBe('Đặt đến hết ngày 28/01/2099 để kịp nhận trước Tết');
    expect(box.querySelector('[data-testid="gift-filters"]')).not.toBeNull();
    expect([...box.querySelectorAll('[data-testid="gift-combos-list"] h3')].map((h) => h.textContent)).toEqual(['Combo dọn nhà', 'Combo nhâm nhi']);
    const sec = box.querySelector('[data-testid="tet-articles"]')!;
    expect(sec.querySelector('h2')!.textContent).toBe(TET_COPY.articlesTitle);
    expect([...sec.querySelectorAll('[data-testid="article-card"]')].map((a) => a.getAttribute('href'))).toEqual([...TET_ARTICLE_SLUGS].map((s) => `/cam-nang/${s}`));
    expect(box.querySelectorAll('h1')).toHaveLength(1);
  });

  it('bật mà không combo nào còn hàng: không hứa giá cả bộ, không bộ lọc, có lối sang sản phẩm khác và 5 bài Tết', async () => {
    serve(ON, []);
    const box = await page();
    expect(box.textContent).not.toContain(TET_COPY.sub);
    expect(box.textContent).toContain(TET_COPY.subNoCombo);
    expect(box.querySelector('[data-testid="gift-filters"]')).toBeNull();
    expect(box.querySelector('[data-testid="gift-combos-list"]')).toBeNull();
    expect(box.querySelector('a[href="/san-pham"]')).not.toBeNull();
    expect(box.querySelectorAll('[data-testid="tet-articles"] [data-testid="article-card"]')).toHaveLength(5);
  });

  it('bài Tết đọc bằng một lượt gọi theo slug; bài đã gỡ thì thiếu thẻ đó; API lỗi hay cũ (400) thì trang vẫn dựng, không có khối bài', async () => {
    articles = { data: [article('qua-tet-ca-phe')], meta: { page: 1, limit: 12, total: 1 } };
    serve(ON, COMBOS);
    expect((await page()).querySelectorAll('[data-testid="article-card"]')).toHaveLength(1);
    const calls = mocks.get.mock.calls.filter(([p]) => p === '/articles');
    expect(calls).toHaveLength(1);
    expect(calls[0]![1].query.slugs).toBe([...TET_ARTICLE_SLUGS].join(','));
    articles = new Error('400');
    const box = await page();
    expect(box.querySelector('[data-testid="tet-articles"]')).toBeNull();
    expect(box.querySelector('[data-testid="gift-combos-list"]')).not.toBeNull();
  });

  it('chưa đặt hạn, hoặc API cũ chưa trả trường này: không có dòng hạn đặt', async () => {
    for (const tet of [{ ...ON, orderBy: null }, { enabled: true, countdownTo: TET_EVE, coupon: null }]) {
      serve(tet, COMBOS);
      expect((await page()).querySelector('[data-testid="tet-order-by"]')).toBeNull();
    }
  });

  it('chưa có ưu đãi Tết: không combo, không mã, không "Ưu đãi kết thúc sau"; vẫn đếm tới Tết, hạn đặt và bài viết', async () => {
    offers.on = false;
    const coupon = { code: 'TET2027', type: 'AMOUNT', value: 50_000, minOrder: 499_000, maxDiscount: null, endAt: '2027-01-20T16:59:59.000Z' };
    serve({ ...ON, coupon }, COMBOS);
    const box = await page();
    expect(box.textContent).not.toMatch(/giảm|ưu đãi|TET2027|Combo /i);
    expect(box.textContent).toContain(TET_COPY.subNoCombo);
    expect(box.textContent).toContain(TET_COPY.countdownToTet);
    expect(box.querySelector('[data-testid="tet-order-by"]')).not.toBeNull();
    expect(box.querySelectorAll('[data-testid="tet-articles"] [data-testid="article-card"]')).toHaveLength(5);
    expect(mocks.get.mock.calls.map(([p]) => p)).not.toContain('/bundles/gift-landing');

    serve({ ...ON, coupon, countdownTo: '2027-01-20T16:59:59.000Z' }, COMBOS);
    expect((await page()).querySelector('[data-testid="tet-countdown"]')).toBeNull();
  });

  it('chưa có ưu đãi Tết, cờ bộ quà bật nhưng máy chủ ẩn kệ: trang còn tiêu đề và bài viết, không kệ, không chữ của kệ', async () => {
    offers.on = false;
    serve({ ...ON, giftSets: true }, COMBOS);
    const base = mocks.get.getMockImplementation()!;
    mocks.get.mockImplementation(async (path: string) => (path === '/bundles/tet-gift-sets' ? { enabled: false, sets: [] } : base(path)));
    const box = await page();
    expect(box.querySelector('h1')!.textContent).toBe(TET_COPY.h1);
    expect(box.querySelector('[data-testid="tet-gift-sets"]')).toBeNull();
    for (const s of [TET_GIFT_COPY.sub, TET_GIFT_COPY.priceNote, TET_GIFT_COPY.empty]) expect(box.textContent).not.toContain(s);
    expect(box.querySelectorAll('[data-testid="tet-articles"] [data-testid="article-card"]')).toHaveLength(5);
    expect((await generateMetadata()).title).toBe(TET_COPY.h1);
  });

  it('admin đặt mốc khác giao thừa: đếm ngược là hạn ưu đãi, không nói "đến Tết"', async () => {
    serve({ ...ON, countdownTo: '2027-01-20T16:59:59.000Z' }, COMBOS);
    const text = (await page()).textContent!;
    expect(text).toContain(TET_COPY.countdownLead);
    expect(text).not.toContain(TET_COPY.countdownToTet);
  });
});
