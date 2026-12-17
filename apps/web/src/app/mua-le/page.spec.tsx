// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), food: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/mua-le',
}));
vi.mock('@/lib/core-http-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/core-http-server')>()),
  createServerHttp: () => ({ get: mocks.get }),
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getFoodZonePage: mocks.food,
}));
vi.mock('@/components/mini/product-card', () => ({
  PRIORITY_CARDS: 2,
  ProductCard: ({ product, shelf }: { product: { slug: string }; shelf: string }) => <a data-testid="card" data-shelf={shelf} href={`/san-pham/${product.slug}`} />,
}));

import { ApiUnavailableError } from '@/lib/api';
import { ApiNotFoundError } from '@/lib/core-http-server';
import { HOLIDAY_COPY } from '@/lib/holiday-landing-copy';
import HolidayPage, { generateMetadata, revalidate } from './page';

const ON = {
  enabled: true,
  wheelEnabled: true,
  countdownTo: '2099-12-25T16:59:59.000Z',
  coupon: { code: 'NOEL2026', type: 'AMOUNT', value: 30_000, minOrder: 299_000, maxDiscount: null, endAt: '2099-12-25T16:59:59.000Z' },
};
const card = (slug: string) => ({ id: slug, slug, brand: '', name: slug, thumbnail: null, basePrice: 100_000, salePrice: null, isFeatured: false, inStock: true });

function api(holiday: unknown | Error, opts: { flower?: boolean; food?: boolean; products?: Record<string, unknown[] | Error> } = {}) {
  const { flower = true, food = true, products = {} } = opts;
  mocks.food.mockResolvedValue(food ? { slug: 'an-ngon', badge: 'Giao bởi Chợ Deli', cutoff: '10:00' } : null);
  mocks.get.mockImplementation(async (path: string, o?: { query?: Record<string, string> }) => {
    if (path === '/campaigns/holiday-landing') {
      if (holiday instanceof Error) throw holiday;
      return holiday;
    }
    if (path === '/config/public') return { flowerZoneEnabled: flower };
    if (path === '/products') {
      const r = products[o?.query?.storefront ?? ''] ?? [];
      if (r instanceof Error) throw r;
      return { data: r, meta: { page: 1, limit: 8, total: r.length } };
    }
    throw new Error(`đường dẫn lạ ${path}`);
  });
}

beforeEach(() => {
  mocks.get.mockReset();
  mocks.food.mockReset();
});

describe('/mua-le khi cờ tắt', () => {
  it.each([
    ['cờ tắt', { enabled: false, countdownTo: null, coupon: null }],
    ['API bản cũ chưa có endpoint', new ApiNotFoundError('/campaigns/holiday-landing')],
  ])('%s: trang 404, metadata noindex, không đọc sản phẩm', async (_n, h) => {
    api(h);
    await expect(HolidayPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(await generateMetadata()).toEqual({ robots: { index: false, follow: false } });
    expect(mocks.get).not.toHaveBeenCalledWith('/products', expect.anything());
  });

  it('lúc next build API chưa lên: dựng như đang tắt', async () => {
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    api(new ApiUnavailableError('/campaigns/holiday-landing', null));
    await expect(HolidayPage()).rejects.toThrow('NEXT_NOT_FOUND');
    vi.unstubAllEnvs();
  });

  it('lỗi tạm của API được ném lên để Next giữ bản cũ, không lưu 404', async () => {
    api(new ApiUnavailableError('/campaigns/holiday-landing', 503));
    await expect(HolidayPage()).rejects.toThrow(ApiUnavailableError);
  });
});

describe('/mua-le khi cờ bật', () => {
  it('metadata lập chỉ mục, canonical /mua-le; ISR 5 phút', async () => {
    api(ON);
    const m = await generateMetadata();
    expect(m.title).toBe(HOLIDAY_COPY.metaTitle);
    expect(m.alternates?.canonical).toBe('/mua-le');
    expect(m.robots).toBeUndefined();
    expect(revalidate).toBe(300);
  });

  it('một h1, đếm ngược, banner mã, nút vòng quay và hai kệ sản phẩm', async () => {
    api(ON, { products: { 'la-vie-est-belle': [card('thong-1')], 'an-ngon': [card('combo-1'), card('combo-2')] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('data-testid="tet-countdown"');
    expect(html).toContain('NOEL2026');
    expect(html).toContain('href="/vuon-xanh?tab=games#game-wheel"');
    expect(html).toContain('data-testid="holiday-pine"');
    expect(html).toContain('data-testid="holiday-party"');
    expect(html.match(/data-testid="card"/g)).toHaveLength(3);
    expect(html).toContain('application/ld+json');
  });

  it('kệ hoa rỗng thì ẩn hẳn cả tiêu đề, kệ thực phẩm vẫn hiện', async () => {
    api(ON, { products: { 'la-vie-est-belle': [], 'an-ngon': [card('combo-1')] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="holiday-pine"');
    expect(html).not.toContain(HOLIDAY_COPY.pine.title);
    expect(html).not.toContain(HOLIDAY_COPY.pine.more);
    expect(html).toContain('data-testid="holiday-party"');
    expect(html).toContain(HOLIDAY_COPY.subNoPine);
    expect(html).not.toContain(HOLIDAY_COPY.sub);
  });

  it('kệ hoa lọc theo đúng thẻ dip-noel của khu hoa', async () => {
    api(ON, { products: { 'la-vie-est-belle': [card('thong-1')], 'an-ngon': [] } });
    renderToStaticMarkup(await HolidayPage());
    expect(mocks.get).toHaveBeenCalledWith('/products', expect.objectContaining({ query: expect.objectContaining({ storefront: 'la-vie-est-belle', tags: 'dip-noel', inStock: 'true' }) }));
  });

  it('không có mã giảm giá thì không đếm ngược "ưu đãi kết thúc"', async () => {
    api({ ...ON, coupon: null });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="tet-countdown"');
  });

  it('metadata và JSON-LD dùng câu không nhắc hoa thông', async () => {
    api(ON, { products: { 'la-vie-est-belle': [card('thong-1')], 'an-ngon': [card('combo-1')] } });
    const m = await generateMetadata();
    expect(m.description).toBe('Mùa lễ cùng Tubu Tree: vòng quay quà tặng và combo thực phẩm cho bữa tiệc gia đình, giao tại TP.HCM.');
    expect(m.description).not.toMatch(/hoa/i);
    const html = renderToStaticMarkup(await HolidayPage());
    const ld = html.match(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/s)?.[1] ?? '';
    expect(ld).toContain('combo thực phẩm cho bữa tiệc gia đình');
    expect(ld).not.toMatch(/hoa thông/);
  });

  describe.each([[undefined], [false]])('cờ vòng quay event_wheel.enabled = %s', (wheelEnabled) => {
    it('không khối vòng quay, không nút, câu mở đầu và meta không nhắc quay quà', async () => {
      api({ ...ON, wheelEnabled }, { products: { 'la-vie-est-belle': [card('thong-1')], 'an-ngon': [card('combo-1')] } });
      const html = renderToStaticMarkup(await HolidayPage());
      expect(html).not.toContain('data-testid="holiday-wheel"');
      expect(html).not.toContain('game-wheel');
      expect(html).not.toContain(HOLIDAY_COPY.wheel.title);
      expect(html).not.toContain(HOLIDAY_COPY.wheel.cta);
      expect(html).toContain(HOLIDAY_COPY.subNoWheel);
      const m = await generateMetadata();
      expect(m.description).toBe(HOLIDAY_COPY.metaDescriptionNoWheel);
      expect(`${m.description}${html}`).not.toMatch(/quay quà|vòng quay/i);
    });
    it('kệ hoa cũng rỗng: câu mở đầu chỉ nói tiệc gia đình', async () => {
      api({ ...ON, wheelEnabled }, { products: { 'la-vie-est-belle': [], 'an-ngon': [card('combo-1')] } });
      const html = renderToStaticMarkup(await HolidayPage());
      expect(html).toContain(HOLIDAY_COPY.subNeither);
    });
  });

  it('kệ rỗng hoặc lỗi thì ẩn kệ đó; vòng quay vẫn còn', async () => {
    api({ enabled: true, wheelEnabled: true, countdownTo: null, coupon: null }, { products: { 'la-vie-est-belle': new Error('boom'), 'an-ngon': [] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="holiday-pine"');
    expect(html).not.toContain('data-testid="holiday-party"');
    expect(html).not.toContain('data-testid="tet-countdown"');
    expect(html).not.toContain('data-testid="tet-coupon"');
    expect(html).toContain('data-testid="holiday-wheel"');
  });

  it('khu hoa tắt hoặc khu thực phẩm tắt thì không gọi sản phẩm của khu đó', async () => {
    api(ON, { flower: false, food: false, products: { 'la-vie-est-belle': [card('a')], 'an-ngon': [card('b')] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="holiday-pine"');
    expect(html).not.toContain('data-testid="holiday-party"');
    expect(mocks.get).not.toHaveBeenCalledWith('/products', expect.anything());
  });
});
