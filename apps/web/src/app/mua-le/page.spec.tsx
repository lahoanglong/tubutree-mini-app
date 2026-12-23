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
import { HOLIDAY_COPY, holidayMetaDescription, holidaySub } from '@/lib/holiday-landing-copy';
import HolidayPage, { generateMetadata, revalidate } from './page';

const ON = {
  enabled: true,
  wheelEnabled: true,
  countdownTo: '2099-12-25T16:59:59.000Z',
  coupon: { code: 'NOEL2026', type: 'AMOUNT', value: 30_000, minOrder: 299_000, maxDiscount: null, endAt: '2099-12-25T16:59:59.000Z' },
};
/** Món giống PROD: không có thẻ dip-noel hay nhom-*, kệ chỉ nhận ra món qua TÊN. */
const item = (name: string, slug: string, inStock = true) => ({ id: slug, slug, brand: '', name, thumbnail: null, basePrice: 100_000, salePrice: null, isFeatured: false, inStock });
const THONG = item('Cây thông Noel 1m2 Kết Hoa', 'thong-noel-1m2');
const HOA_HONG = item('Hoa hồng bó', 'hoa-hong-bo');
const THIT = item('Thịt ba chỉ heo 500g', 'thit-ba-chi');
const CA = item('Cá hồi phi lê', 'ca-hoi');
const NUOC_MAM = item('Nước mắm Nam Ngư 500ml', 'nuoc-mam');
const FLOWER_SF = 'la-vie-est-belle';
const FOOD_SF = 'an-ngon';

/** Mô phỏng API PROD: trả cả gian hàng theo `storefront`, bỏ qua mọi tham số lọc khác (không lọc thẻ, không lọc còn hàng). */
function api(holiday: unknown | Error, opts: { flower?: boolean; food?: boolean; products?: Record<string, unknown[] | Error> } = {}) {
  const { flower = true, food = true, products = {} } = opts;
  mocks.food.mockResolvedValue(food ? { slug: FOOD_SF, badge: 'Giao bởi Chợ Deli', cutoff: '10:00' } : null);
  mocks.get.mockImplementation(async (path: string, o?: { query?: Record<string, string> }) => {
    if (path === '/campaigns/holiday-landing') {
      if (holiday instanceof Error) throw holiday;
      return holiday;
    }
    if (path === '/config/public') return { flowerZoneEnabled: flower };
    if (path === '/products') {
      const r = products[o?.query?.storefront ?? ''] ?? [];
      if (r instanceof Error) throw r;
      return { data: r, meta: { page: 1, limit: 100, total: r.length } };
    }
    throw new Error(`đường dẫn lạ ${path}`);
  });
}

const shelfHtml = (html: string, id: string) => html.match(new RegExp(`data-testid="${id}".*?</section>`, 's'))?.[0] ?? '';
const slugsOf = (html: string) => [...html.matchAll(/href="\/san-pham\/([^"]+)"/g)].map((m) => m[1]);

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

  it('một h1, đếm ngược, banner mã, nút vòng quay và hai kệ nhận ra món theo tên', async () => {
    api(ON, { products: { [FLOWER_SF]: [THONG, HOA_HONG], [FOOD_SF]: [THIT, CA, NUOC_MAM] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('data-testid="tet-countdown"');
    expect(html).toContain('NOEL2026');
    expect(html).toContain('href="/vuon-xanh?tab=games#game-wheel"');
    expect(slugsOf(shelfHtml(html, 'holiday-pine'))).toEqual(['thong-noel-1m2']);
    expect(slugsOf(shelfHtml(html, 'holiday-party'))).toEqual(['thit-ba-chi', 'ca-hoi']);
    expect(html).toContain('data-shelf="holidayPine"');
    expect(html).toContain('data-shelf="holidayParty"');
    expect(html).toContain(holidaySub({ pine: true, wheel: true, party: true }));
    expect(html).toContain('application/ld+json');
  });

  it('kệ tiệc không lấy hàng đóng gói hay đồ gia dụng có tên thịt, cá, trái cây; kệ thông không lấy nến', async () => {
    const goi = ['Phô Mai Con Bò Cười (Hộp 8 miếng) 112g, 36 hộp/thùng (Thùng)', 'Mì Omachi (Tôm Chua Cay, Bò Hầm, Sườn) 80g, 30 gói/thùng (Thùng)', 'Nước Rửa Chén POWER Hương Chanh 9 Kg/can (Thùng)', 'Tương Ớt Chinsu 250g, 24 chai/thùng (Thùng)', 'Đậu hủ trứng 240g/cây']
      .map((n, i) => item(n, `goi-${i}`));
    api(ON, { products: { [FLOWER_SF]: [item('Nến thơm Noel', 'nen-noel'), item('Warm Xmas', 'warm-xmas'), THONG], [FOOD_SF]: [...goi, THIT, CA, item('Rau càng cua (kg)', 'rau-cang-cua')] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(slugsOf(shelfHtml(html, 'holiday-pine'))).toEqual(['warm-xmas', 'thong-noel-1m2']);
    expect(slugsOf(shelfHtml(html, 'holiday-party'))).toEqual(['thit-ba-chi', 'ca-hoi', 'rau-cang-cua']);
  });

  it('không lọc theo thẻ: chỉ hỏi cả gian hàng còn bán, rồi chọn theo tên món', async () => {
    api(ON, { products: { [FLOWER_SF]: [THONG], [FOOD_SF]: [THIT] } });
    renderToStaticMarkup(await HolidayPage());
    const calls = mocks.get.mock.calls.filter(([path]) => path === '/products').map(([, o]) => o.query);
    expect(calls.map((q) => q.storefront).sort()).toEqual([FOOD_SF, FLOWER_SF]);
    for (const q of calls) {
      expect(q.inStock).toBe('true');
      expect(q).not.toHaveProperty('tags');
    }
  });

  it('kệ hoa không có món thông: ẩn hẳn, dòng mở đầu không nhắc hoa thông, kệ thực phẩm vẫn hiện', async () => {
    api(ON, { products: { [FLOWER_SF]: [HOA_HONG], [FOOD_SF]: [THIT] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="holiday-pine"');
    expect(html).not.toContain(HOLIDAY_COPY.pine.title);
    expect(html).not.toContain(HOLIDAY_COPY.pine.more);
    expect(html).not.toContain('hoa-hong-bo');
    expect(html).toContain('data-testid="holiday-party"');
    expect(html).toContain(holidaySub({ pine: false, wheel: true, party: true }));
    expect(html).not.toContain('hoa thông');
  });

  it('kệ thực phẩm không có món hợp tiệc: ẩn hẳn, dòng mở đầu và meta không nhắc tiệc', async () => {
    api(ON, { products: { [FLOWER_SF]: [THONG], [FOOD_SF]: [NUOC_MAM] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="holiday-party"');
    expect(html).not.toContain(HOLIDAY_COPY.party.title);
    expect(html).not.toContain('nuoc-mam');
    expect(html).toContain(holidaySub({ pine: true, wheel: true, party: false }));
    expect(html).not.toContain('bữa tiệc');
    const m = await generateMetadata();
    expect(m.description).toBe(HOLIDAY_COPY.metaDescriptionNoParty);
    expect(m.description).not.toMatch(/tiệc|thực phẩm/i);
  });

  it('món hết hàng không đếm: kệ chỉ có món hết hàng thì ẩn', async () => {
    const hetHang = { [FLOWER_SF]: [{ ...THONG, inStock: false }], [FOOD_SF]: [{ ...THIT, inStock: false }, { ...CA, inStock: false }] };
    api(ON, { products: hetHang });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="holiday-pine"');
    expect(html).not.toContain('data-testid="holiday-party"');
    expect(html).not.toContain('data-testid="card"');
    expect(html).toContain(holidaySub({ pine: false, wheel: true, party: false }));
    expect((await generateMetadata()).description).toBe(HOLIDAY_COPY.metaDescriptionNoParty);
  });

  it('món hết hàng nằm lẫn trong kệ thì bị bỏ, món còn hàng giữ', async () => {
    api(ON, { products: { [FLOWER_SF]: [{ ...THONG, inStock: false, slug: 'thong-het' }, THONG], [FOOD_SF]: [{ ...THIT, inStock: false, slug: 'thit-het' }, CA] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(slugsOf(shelfHtml(html, 'holiday-pine'))).toEqual(['thong-noel-1m2']);
    expect(slugsOf(shelfHtml(html, 'holiday-party'))).toEqual(['ca-hoi']);
  });

  it('mỗi kệ tối đa 8 món; kệ tiệc xen kẽ các nhóm, không dồn vào một nhóm', async () => {
    const thongs = Array.from({ length: 12 }, (_, i) => item(`Cây thông Noel mẫu ${i + 1}`, `thong-${i + 1}`));
    const raus = Array.from({ length: 20 }, (_, i) => item(`Rau muống bó ${i + 1}`, `rau-${i + 1}`));
    api(ON, { products: { [FLOWER_SF]: thongs, [FOOD_SF]: [...raus, THIT, CA, item('Trứng gà ta 10 quả', 'trung'), item('Táo Fuji 1kg', 'tao')] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(slugsOf(shelfHtml(html, 'holiday-pine'))).toHaveLength(8);
    const party = slugsOf(shelfHtml(html, 'holiday-party'));
    expect(party).toHaveLength(8);
    expect(party.slice(0, 5)).toEqual(['thit-ba-chi', 'ca-hoi', 'rau-1', 'tao', 'trung']);
    expect(party.slice(5)).toEqual(['rau-2', 'rau-3', 'rau-4']);
  });

  it('không có mã giảm giá thì không đếm ngược "ưu đãi kết thúc"', async () => {
    api({ ...ON, coupon: null });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="tet-countdown"');
  });

  it('metadata và JSON-LD chỉ nhắc thứ có thật: vòng quay + thực phẩm, không hoa thông', async () => {
    api(ON, { products: { [FLOWER_SF]: [THONG], [FOOD_SF]: [THIT] } });
    const m = await generateMetadata();
    expect(m.description).toBe(HOLIDAY_COPY.metaDescription);
    expect(m.description).not.toMatch(/hoa/i);
    expect(m.description).not.toMatch(/combo/i);
    const html = renderToStaticMarkup(await HolidayPage());
    const ld = html.match(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/s)?.[1] ?? '';
    expect(ld).toContain(HOLIDAY_COPY.metaDescription);
    expect(ld).not.toMatch(/hoa thông/);
  });

  describe.each([[undefined], [false]])('cờ vòng quay event_wheel.enabled = %s', (wheelEnabled) => {
    it('không khối vòng quay, không nút, câu mở đầu và meta không nhắc quay quà', async () => {
      api({ ...ON, wheelEnabled }, { products: { [FLOWER_SF]: [THONG], [FOOD_SF]: [THIT] } });
      const html = renderToStaticMarkup(await HolidayPage());
      expect(html).not.toContain('data-testid="holiday-wheel"');
      expect(html).not.toContain('game-wheel');
      expect(html).not.toContain(HOLIDAY_COPY.wheel.title);
      expect(html).not.toContain(HOLIDAY_COPY.wheel.cta);
      expect(html).toContain(holidaySub({ pine: true, wheel: false, party: true }));
      const m = await generateMetadata();
      expect(m.description).toBe(HOLIDAY_COPY.metaDescriptionNoWheel);
      expect(`${m.description}${html}`).not.toMatch(/quay quà|vòng quay/i);
    });
    it('kệ hoa cũng rỗng: câu mở đầu chỉ nói tiệc gia đình', async () => {
      api({ ...ON, wheelEnabled }, { products: { [FLOWER_SF]: [HOA_HONG], [FOOD_SF]: [THIT] } });
      const html = renderToStaticMarkup(await HolidayPage());
      expect(html).toContain(holidaySub({ pine: false, wheel: false, party: true }));
      expect(html).not.toMatch(/hoa thông|quay quà/);
    });
    it('không kệ nào có hàng: meta và câu mở đầu trung tính', async () => {
      api({ ...ON, wheelEnabled });
      const html = renderToStaticMarkup(await HolidayPage());
      expect(html).toContain(HOLIDAY_COPY.subNone);
      expect((await generateMetadata()).description).toBe(HOLIDAY_COPY.metaDescriptionNeither);
    });
  });

  it('API lỗi: kệ đó ẩn, trang không sập, vòng quay vẫn còn, meta không hứa tiệc', async () => {
    api({ enabled: true, wheelEnabled: true, countdownTo: null, coupon: null }, { products: { [FLOWER_SF]: new Error('boom'), [FOOD_SF]: new Error('boom') } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="holiday-pine"');
    expect(html).not.toContain('data-testid="holiday-party"');
    expect(html).not.toContain('data-testid="tet-countdown"');
    expect(html).not.toContain('data-testid="tet-coupon"');
    expect(html).toContain('data-testid="holiday-wheel"');
    expect((await generateMetadata()).description).toBe(HOLIDAY_COPY.metaDescriptionNoParty);
  });

  it('một kệ lỗi, kệ kia vẫn hiện', async () => {
    api(ON, { products: { [FLOWER_SF]: new Error('boom'), [FOOD_SF]: [THIT] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="holiday-pine"');
    expect(slugsOf(shelfHtml(html, 'holiday-party'))).toEqual(['thit-ba-chi']);
  });

  it('khu hoa tắt hoặc khu thực phẩm tắt thì không gọi sản phẩm của khu đó', async () => {
    api(ON, { flower: false, food: false, products: { [FLOWER_SF]: [THONG], [FOOD_SF]: [THIT] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="holiday-pine"');
    expect(html).not.toContain('data-testid="holiday-party"');
    expect(mocks.get).not.toHaveBeenCalledWith('/products', expect.anything());
  });

  it('khu hoa tắt: chỉ gọi gian thực phẩm', async () => {
    api(ON, { flower: false, products: { [FLOWER_SF]: [THONG], [FOOD_SF]: [THIT] } });
    const html = renderToStaticMarkup(await HolidayPage());
    expect(html).not.toContain('data-testid="holiday-pine"');
    expect(html).toContain('data-testid="holiday-party"');
    expect(mocks.get.mock.calls.filter(([p]) => p === '/products').every(([, o]) => o.query.storefront === FOOD_SF)).toBe(true);
  });
});

describe('meta theo kệ có hàng', () => {
  it.each([
    [true, true, HOLIDAY_COPY.metaDescription],
    [false, true, HOLIDAY_COPY.metaDescriptionNoWheel],
    [true, false, HOLIDAY_COPY.metaDescriptionNoParty],
    [false, false, HOLIDAY_COPY.metaDescriptionNeither],
  ])('wheel=%s party=%s', (wheel, party, text) => {
    expect(holidayMetaDescription({ wheel, party })).toBe(text);
  });
});
