import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getProducts: vi.fn(), getStorefrontList: vi.fn(), getBrands: vi.fn(), getLegalDoc: vi.fn(), getCategories: vi.fn() }));
const flags = vi.hoisted(() => ({ cashback: false }));
vi.mock('@tubutree/app-core/features', () => ({
  get CASHBACK_ENABLED() {
    return flags.cashback;
  },
}));
const routeMocks = vi.hoisted(() => ({ publicStaticRoutes: vi.fn(() => ['/']) }));
vi.mock('@/lib/route-map', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/route-map')>()),
  publicStaticRoutes: routeMocks.publicStaticRoutes,
}));
const http = vi.hoisted(() => ({ get: vi.fn(), revalidateOf: new Map<string, number | undefined>() }));
vi.mock('@/lib/core-http-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/core-http-server')>()),
  createServerHttp: (opts?: { revalidate?: number }) => ({
    get: (path: string, ...rest: unknown[]) => {
      http.revalidateOf.set(path, opts?.revalidate);
      return http.get(path, ...rest);
    },
  }),
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getProducts: mocks.getProducts,
  getStorefrontList: mocks.getStorefrontList,
  getBrands: mocks.getBrands,
  getLegalDoc: mocks.getLegalDoc,
  getCategories: mocks.getCategories,
}));

import sitemap from './sitemap';
import { ApiNotFoundError } from '@/lib/core-http-server';
import { ApiUnavailableError } from '@/lib/api';

// API chặn limit > 100 (apps/api/src/common/pagination.ts): gọi limit lớn hơn trả 400 và sitemap 500.
const API_MAX_LIMIT = 100;
const products = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ slug: `sp-${from + i}` }));
const entryOf = (out: Awaited<ReturnType<typeof sitemap>>, suffix: string) => out.find((e) => e.url.endsWith(suffix));
const productUrls = (out: Awaited<ReturnType<typeof sitemap>>) => out.filter((e) => e.url.includes('/san-pham/'));

beforeEach(() => {
  mocks.getProducts.mockReset().mockResolvedValue([]);
  mocks.getStorefrontList.mockReset().mockResolvedValue([]);
  mocks.getBrands.mockReset().mockResolvedValue([]);
  mocks.getLegalDoc.mockReset().mockResolvedValue({ content: null, vars: {} });
  mocks.getCategories.mockReset().mockResolvedValue([]);
  http.get.mockReset().mockResolvedValue([]);
});

describe('sitemap', () => {
  it('bài và chủ đề Cẩm nang đọc với hạn 300 giây: bài hẹn giờ không chờ cả giờ mới vào sitemap', async () => {
    await sitemap();
    expect(http.revalidateOf.get('/articles/public-slugs')).toBe(300);
    expect(http.revalidateOf.get('/articles/topics')).toBe(300);
  });

  it('nộp mọi danh mục còn sản phẩm đang bán (cả danh mục con) theo đúng dạng canonical của trang danh mục; danh mục rỗng hay thiếu số đếm thì bỏ', async () => {
    mocks.getCategories.mockResolvedValue([
      { id: 'cat-tay-rua', name: 'Tẩy rửa', slug: 'tay-rua', sortOrder: 1, productCount: 40, children: [
        { id: 'cat-nuoc-giat', name: 'Nước giặt', slug: 'nuoc-giat', sortOrder: 1, productCount: 12 },
        { id: 'cat-rong', name: 'Rỗng', slug: 'rong', sortOrder: 2, productCount: 0 },
      ] },
      { id: 'cat-cu', name: 'API cũ', slug: 'cu', sortOrder: 2 },
      { id: 'cat-tay-rua', name: 'Lặp vòng', slug: 'lap', sortOrder: 3, productCount: 5 },
    ]);
    const out = await sitemap();
    const urls = out.filter((e) => /category=|\/danh-muc\//.test(e.url)).map((e) => e.url);
    expect(urls).toEqual(['https://tubutree.com/danh-muc/tay-rua', 'https://tubutree.com/danh-muc/nuoc-giat']);
    const { browseCanonicalPath } = await import('@/lib/home-seo');
    expect(urls[1]).toBe(`https://tubutree.com${browseCanonicalPath({ category: { id: 'cat-nuoc-giat', slug: 'nuoc-giat', name: 'Nước giặt' } })}`);
  });

  it('không nộp trang riêng tư (giỏ, thanh toán, theo dõi đơn, quản trị) dù dùng route map thật', async () => {
    const actual = await vi.importActual<typeof import('@/lib/route-map')>('@/lib/route-map');
    routeMocks.publicStaticRoutes.mockReturnValueOnce(actual.publicStaticRoutes());
    const paths = (await sitemap()).map((e) => new URL(e.url).pathname);
    for (const p of ['/gio-hang', '/thanh-toan', '/don', '/admin', '/tai-khoan', '/dang-nhap', '/merchant']) {
      expect(paths.filter((x) => x === p || x.startsWith(`${p}/`))).toEqual([]);
    }
    for (const p of ['/doi-rac', '/doi-rac/quy-dinh', '/vuon-xanh', '/gioi-thieu', '/san-pham']) expect(paths).toContain(p);
  });

  it('thêm route công khai tĩnh của route map, trang chủ không bị lặp', async () => {
    routeMocks.publicStaticRoutes.mockReturnValueOnce(['/', '/gioi-thieu']);
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain('https://tubutree.com/gioi-thieu');
    expect(urls.filter((u) => u === 'https://tubutree.com/')).toHaveLength(1);
  });

  it('không nộp /ds-gallery: trang dev trả 404 khi production (dùng route map thật)', async () => {
    const actual = await vi.importActual<typeof import('@/lib/route-map')>('@/lib/route-map');
    routeMocks.publicStaticRoutes.mockReturnValueOnce(actual.publicStaticRoutes());
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain('https://tubutree.com/gioi-thieu');
    expect(urls.filter((u) => u.includes('ds-gallery'))).toEqual([]);
  });

  it('nộp /bo-qua-tang (trang Bộ quà tặng & combo khởi đầu, lập chỉ mục) theo route map thật', async () => {
    const actual = await vi.importActual<typeof import('@/lib/route-map')>('@/lib/route-map');
    routeMocks.publicStaticRoutes.mockReturnValueOnce(actual.publicStaticRoutes());
    const entry = (await sitemap()).find((e) => e.url === 'https://tubutree.com/bo-qua-tang');
    expect(entry).toMatchObject({ changeFrequency: 'weekly', priority: 0.6 });
  });

  it('không nộp /uu-dai và /ma-giam-gia: hai trang công khai nhưng noindex (dùng route map thật)', async () => {
    const actual = await vi.importActual<typeof import('@/lib/route-map')>('@/lib/route-map');
    routeMocks.publicStaticRoutes.mockReturnValueOnce([...actual.publicStaticRoutes(), '/uu-dai', '/ma-giam-gia']);
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain('https://tubutree.com/gioi-thieu');
    expect(urls).not.toContain('https://tubutree.com/uu-dai');
    expect(urls).not.toContain('https://tubutree.com/ma-giam-gia');
  });

  it('/hop-xanh (trang ghép Hộp Xanh, noindex) có dòng route map nhưng không vào sitemap', async () => {
    const actual = await vi.importActual<typeof import('@/lib/route-map')>('@/lib/route-map');
    const routes = actual.publicStaticRoutes();
    expect(routes).toContain('/hop-xanh');
    routeMocks.publicStaticRoutes.mockReturnValueOnce(routes);
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain('https://tubutree.com/bo-qua-tang');
    expect(urls).not.toContain('https://tubutree.com/hop-xanh');
  });

  it('/tiet-kiem-refill chỉ vào sitemap khi trang có thẻ gói bán được (cùng luật noindex của trang)', async () => {
    const actual = await vi.importActual<typeof import('@/lib/route-map')>('@/lib/route-map');
    const routes = actual.publicStaticRoutes();
    expect(routes).toContain('/tiet-kiem-refill');
    const offer = { productId: 'p-refill', slug: 'refill-10l', name: 'Túi Refill 10L', thumbnail: null, variationId: 'v-refill', price: 250_000, compareAt: null, sizeLabel: '10L', inStock: true, tubu: true };
    const bottle = { productId: 'p-chai', slug: 'chai-500ml', name: 'Nước rửa chén 500ml', thumbnail: null, price: 68_000, compareAt: null, sizeLabel: '500ml', inStock: true };
    const landing = (body: unknown) => (path: string) => Promise.resolve(path === '/catalog/refill-pairs/landing' ? body : []);

    routeMocks.publicStaticRoutes.mockReturnValueOnce(routes);
    http.get.mockImplementation(landing({ enabled: true, pairs: [{ bottle, refill: offer, savingPct: 26 }] }));
    expect(entryOf(await sitemap(), '/tiet-kiem-refill')).toMatchObject({ url: 'https://tubutree.com/tiet-kiem-refill', changeFrequency: 'weekly', priority: 0.6 });
    expect(http.get).toHaveBeenCalledWith('/catalog/refill-pairs/landing', { anonymous: true });

    for (const body of [
      { enabled: false, pairs: [] },
      { enabled: true, pairs: [] },
      { enabled: true, pairs: [{ bottle, refill: { ...offer, inStock: false }, savingPct: 26 }] },
    ]) {
      routeMocks.publicStaticRoutes.mockReturnValueOnce(routes);
      http.get.mockImplementation(landing(body));
      expect(entryOf(await sitemap(), '/tiet-kiem-refill')).toBeUndefined();
    }
  });

  it('/tiet-kiem-refill: lỗi lúc build hay 404 (API cũ) thì không nộp, lỗi tạm lúc chạy thì ném (Next giữ bản trước)', async () => {
    const actual = await vi.importActual<typeof import('@/lib/route-map')>('@/lib/route-map');
    const PATH = '/catalog/refill-pairs/landing';
    routeMocks.publicStaticRoutes.mockReturnValueOnce(actual.publicStaticRoutes());
    http.get.mockImplementation((path: string) => (path === PATH ? Promise.reject(new ApiNotFoundError(PATH)) : Promise.resolve([])));
    expect(entryOf(await sitemap(), '/tiet-kiem-refill')).toBeUndefined();
    const fail = (path: string) => (path === PATH ? Promise.reject(new ApiUnavailableError(PATH, 503)) : Promise.resolve([]));
    const prev = process.env.NEXT_PHASE;
    try {
      process.env.NEXT_PHASE = 'phase-production-build';
      routeMocks.publicStaticRoutes.mockReturnValueOnce(actual.publicStaticRoutes());
      http.get.mockImplementation(fail);
      expect(entryOf(await sitemap(), '/tiet-kiem-refill')).toBeUndefined();
      delete process.env.NEXT_PHASE;
      routeMocks.publicStaticRoutes.mockReturnValueOnce(actual.publicStaticRoutes());
      await expect(sitemap()).rejects.toThrow('không sẵn sàng');
    } finally {
      if (prev === undefined) delete process.env.NEXT_PHASE;
      else process.env.NEXT_PHASE = prev;
    }
  });

  it('/vuon-xanh/chon-chuan-xanh chỉ vào sitemap khi cờ game.matcher_enabled bật (cùng luật noindex của trang)', async () => {
    const actual = await vi.importActual<typeof import('@/lib/route-map')>('@/lib/route-map');
    const routes = actual.publicStaticRoutes();
    expect(routes).toContain('/vuon-xanh/chon-chuan-xanh');
    const status = (body: unknown) => (path: string) => Promise.resolve(path === '/game/matcher/status' ? body : []);

    routeMocks.publicStaticRoutes.mockReturnValueOnce(routes);
    http.get.mockImplementation(status({ enabled: true }));
    expect(entryOf(await sitemap(), '/vuon-xanh/chon-chuan-xanh')).toMatchObject({ url: 'https://tubutree.com/vuon-xanh/chon-chuan-xanh', changeFrequency: 'weekly', priority: 0.6 });
    expect(http.get).toHaveBeenCalledWith('/game/matcher/status');

    for (const body of [{ enabled: false }, {}, null]) {
      routeMocks.publicStaticRoutes.mockReturnValueOnce(routes);
      http.get.mockImplementation(status(body));
      expect(entryOf(await sitemap(), '/vuon-xanh/chon-chuan-xanh')).toBeUndefined();
    }
  });

  it('/thuc-pham và /hoa-tuoi chỉ vào sitemap khi cờ khu tương ứng bật (cờ tắt thì trang 404, không nộp URL không có)', async () => {
    const cfg = (body: unknown) => (path: string) => Promise.resolve(path === '/config/public' ? body : []);
    http.get.mockImplementation(cfg({ foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'food', slug: 'cho-deli' }], flowerZoneEnabled: true }));
    const on = await sitemap();
    expect(entryOf(on, '/thuc-pham')).toMatchObject({ url: 'https://tubutree.com/thuc-pham', changeFrequency: 'weekly' });
    expect(entryOf(on, '/hoa-tuoi')).toMatchObject({ url: 'https://tubutree.com/hoa-tuoi', changeFrequency: 'weekly' });
    http.get.mockImplementation(cfg({ ...({ foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'food', slug: 'cho-deli' }], flowerZoneEnabled: true }), flowerZoneEnabled: false }));
    const half = await sitemap();
    expect(entryOf(half, '/thuc-pham')).toBeDefined();
    expect(entryOf(half, '/hoa-tuoi')).toBeUndefined();
    for (const body of [{}, null]) {
      http.get.mockImplementation(cfg(body));
      const off = await sitemap();
      expect(entryOf(off, '/thuc-pham')).toBeUndefined();
      expect(entryOf(off, '/hoa-tuoi')).toBeUndefined();
    }
  });

  it('/qua-tang-doanh-nghiep chỉ vào sitemap khi cấu hình công khai có b2bGifting (cờ tắt thì trang 404)', async () => {
    const cfg = (body: unknown) => (path: string) => Promise.resolve(path === '/config/public' ? body : []);
    const count = async (body: unknown) => {
      routeMocks.publicStaticRoutes.mockReturnValueOnce(['/', '/qua-tang-doanh-nghiep']);
      http.get.mockImplementation(cfg(body));
      return (await sitemap()).filter((e) => e.url.endsWith('/qua-tang-doanh-nghiep')).length;
    };
    expect(await count({ b2bGifting: { tiers: [{ minQty: 20, discountPct: 5 }] } })).toBe(1);
    for (const body of [{}, null]) expect(await count(body)).toBe(0);
  });

  it('trang hoa theo dịp: chỉ nộp dịp có từ 8 mẫu còn bán; khu hoa tắt thì không nộp và không hỏi danh mục', async () => {
    const totals: Record<string, number> = { 'dip-sinh-nhat': 117, 'dip-khai-truong': 8, 'dip-chia-buon': 7, 'dip-tet': 0, 'dip-noel': 48 };
    const serve = (flowerZoneEnabled: boolean) => (path: string, o?: { query?: { tags?: string } }) => {
      if (path === '/config/public') return Promise.resolve({ flowerZoneEnabled });
      if (path === '/products') return Promise.resolve({ data: [], meta: { page: 1, limit: 1, total: totals[o!.query!.tags!.split(',')[0]!] } });
      return Promise.resolve([]);
    };
    const pages = (out: Awaited<ReturnType<typeof sitemap>>) => out.map((e) => new URL(e.url).pathname).filter((p) => p.startsWith('/hoa-tuoi/'));
    http.get.mockImplementation(serve(true));
    expect(pages(await sitemap())).toEqual(['/hoa-tuoi/sinh-nhat', '/hoa-tuoi/khai-truong', '/hoa-tuoi/noel']);
    http.get.mockReset().mockImplementation(serve(false));
    expect(pages(await sitemap())).toEqual([]);
    expect(http.get.mock.calls.some((c) => c[0] === '/products')).toBe(false);
  });

  it('/vuon-xanh/chon-chuan-xanh: lỗi lúc build hay 404 (API cũ) thì không nộp, lỗi tạm lúc chạy thì ném (Next giữ bản trước)', async () => {
    const actual = await vi.importActual<typeof import('@/lib/route-map')>('@/lib/route-map');
    const PATH = '/game/matcher/status';
    routeMocks.publicStaticRoutes.mockReturnValueOnce(actual.publicStaticRoutes());
    http.get.mockImplementation((path: string) => (path === PATH ? Promise.reject(new ApiNotFoundError(PATH)) : Promise.resolve([])));
    expect(entryOf(await sitemap(), '/vuon-xanh/chon-chuan-xanh')).toBeUndefined();
    const fail = (path: string) => (path === PATH ? Promise.reject(new ApiUnavailableError(PATH, 503)) : Promise.resolve([]));
    const prev = process.env.NEXT_PHASE;
    try {
      process.env.NEXT_PHASE = 'phase-production-build';
      routeMocks.publicStaticRoutes.mockReturnValueOnce(actual.publicStaticRoutes());
      http.get.mockImplementation(fail);
      expect(entryOf(await sitemap(), '/vuon-xanh/chon-chuan-xanh')).toBeUndefined();
      delete process.env.NEXT_PHASE;
      routeMocks.publicStaticRoutes.mockReturnValueOnce(actual.publicStaticRoutes());
      await expect(sitemap()).rejects.toThrow('không sẵn sàng');
    } finally {
      if (prev === undefined) delete process.env.NEXT_PHASE;
      else process.env.NEXT_PHASE = prev;
    }
  });

  it('/hoan-tien chỉ vào sitemap khi CASHBACK_ENABLED bật, vì trang đang noindex khi cờ tắt', async () => {
    routeMocks.publicStaticRoutes.mockReturnValue(['/', '/hoan-tien']);
    try {
      flags.cashback = false;
      expect((await sitemap()).map((e) => e.url)).not.toContain('https://tubutree.com/hoan-tien');
      flags.cashback = true;
      expect((await sitemap()).map((e) => e.url)).toContain('https://tubutree.com/hoan-tien');
    } finally {
      routeMocks.publicStaticRoutes.mockImplementation(() => ['/']);
    }
  });

  it('thêm /brand/<slug> cho nhãn đã công khai, bỏ nhãn không có slug', async () => {
    mocks.getBrands.mockResolvedValue([{ brand: 'A', count: 2, slug: 'nhan-a' }, { brand: 'B', count: 1, slug: null }, { brand: 'C', count: 1 }]);
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain('https://tubutree.com/brand/nhan-a');
    expect(urls.filter((u) => u.includes('/brand/'))).toHaveLength(1);
  });

  it('chỉ nộp trang chính sách đã có nội dung duyệt; bản nháp (content null) thì không', async () => {
    mocks.getLegalDoc.mockImplementation(async (slug: string) => ({ content: slug === 'doi-tra' || slug === 'bao-mat' ? '# nội dung' : null, vars: {} }));
    const urls = (await sitemap()).map((e) => e.url).filter((u) => u.includes('/chinh-sach/'));
    expect(urls.sort()).toEqual(['https://tubutree.com/chinh-sach/bao-mat', 'https://tubutree.com/chinh-sach/doi-tra']);
  });

  it('lúc build: chính sách có nội dung vẫn nộp (không chờ revalidate); trang lỗi API thì bỏ riêng trang đó; lỗi khác vẫn ném', async () => {
    const prev = process.env.NEXT_PHASE;
    try {
      process.env.NEXT_PHASE = 'phase-production-build';
      mocks.getLegalDoc.mockImplementation(async (slug: string) => {
        if (slug === 'van-chuyen') throw new ApiUnavailableError('/config/legal/van-chuyen', 503);
        return { content: slug === 'thanh-toan' ? null : '# nội dung', vars: {} };
      });
      const urls = (await sitemap()).map((e) => e.url).filter((u) => u.includes('/chinh-sach/'));
      expect(urls.sort()).toEqual(['bao-mat', 'dieu-khoan', 'dieu-kien-cung-cap', 'doi-tra', 'gia', 'khieu-nai'].map((slug) => `https://tubutree.com/chinh-sach/${slug}`));
      mocks.getLegalDoc.mockRejectedValueOnce(new Error('legal hỏng khuôn'));
      await expect(sitemap()).rejects.toThrow('legal hỏng khuôn');
    } finally {
      if (prev === undefined) delete process.env.NEXT_PHASE;
      else process.env.NEXT_PHASE = prev;
    }
  });

  it('nhãn hoặc chính sách lỗi thì ném lỗi, không nuốt', async () => {
    mocks.getBrands.mockRejectedValueOnce(new Error('brands lỗi'));
    await expect(sitemap()).rejects.toThrow('brands lỗi');
    mocks.getLegalDoc.mockRejectedValueOnce(new Error('legal lỗi'));
    await expect(sitemap()).rejects.toThrow('legal lỗi');
  });

  it('không bao giờ xin limit vượt trần của API', async () => {
    await sitemap();
    for (const [params] of mocks.getProducts.mock.calls) {
      expect(Number(params.limit)).toBeLessThanOrEqual(API_MAX_LIMIT);
    }
  });

  it('phân trang tới khi gặp trang ngắn: 100 + 30 sản phẩm ra đủ 130 URL', async () => {
    mocks.getProducts.mockResolvedValueOnce(products(0, 100)).mockResolvedValueOnce(products(100, 30));
    const out = await sitemap();
    expect(productUrls(out)).toHaveLength(130);
    expect(mocks.getProducts.mock.calls.map(([p]) => p.page)).toEqual(['1', '2']);
  });

  it('món không còn phân loại bán được (thẻ thiếu repVariationId) không vào sitemap vì trang của nó noindex', async () => {
    mocks.getProducts.mockResolvedValueOnce([{ slug: 'ban-duoc', repVariationId: 'v1' }, { slug: 'het-phan-loai' }, { slug: 'ban-duoc-2', repVariationId: 'v2' }]);
    expect(productUrls(await sitemap()).map((e) => e.url)).toEqual(['https://tubutree.com/san-pham/ban-duoc', 'https://tubutree.com/san-pham/ban-duoc-2']);
  });

  it('API bản cũ không trả repVariationId ở dòng nào: giữ nguyên mọi sản phẩm, không đoán', async () => {
    mocks.getProducts.mockResolvedValueOnce(products(1, 3));
    expect(productUrls(await sitemap())).toHaveLength(3);
  });

  it('danh mục hơn 500 sản phẩm: sản phẩm thứ 501 trở đi vẫn vào sitemap, dừng ở trang ngắn đầu tiên (không gọi thừa)', async () => {
    mocks.getProducts.mockImplementation(async ({ page }: { page: string }) => products((Number(page) - 1) * 100, Number(page) === 7 ? 30 : 100));
    const out = await sitemap();
    expect(mocks.getProducts).toHaveBeenCalledTimes(7);
    expect(productUrls(out)).toHaveLength(630);
    expect(productUrls(out).map((e) => e.url)).toContain('https://tubutree.com/san-pham/sp-600');
  });

  it('dừng ở trần số trang dù API vẫn trả trang đầy', async () => {
    mocks.getProducts.mockImplementation(async ({ page }: { page: string }) => products((Number(page) - 1) * 100, 100));
    const out = await sitemap();
    expect(mocks.getProducts).toHaveBeenCalledTimes(20);
    expect(productUrls(out)).toHaveLength(2000);
  });

  it('API lỗi thì ném lỗi, không trả sitemap rút gọn', async () => {
    mocks.getProducts.mockRejectedValue(new Error('API /products không sẵn sàng'));
    await expect(sitemap()).rejects.toThrow('không sẵn sàng');
  });
});

describe('sitemap món của hai khu (GET /products không kèm storefront bỏ hàng khu)', () => {
  const FOOD_ON = { foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'food', slug: 'cho-deli' }] };
  const FLOWER_ON = { flowerZoneEnabled: true };
  const config = (body: unknown) => http.get.mockImplementation((path: string) => Promise.resolve(path === '/config/public' ? body : []));
  /** Danh mục giả theo gian hàng (khoá '' là danh sách chung), cắt trang như API. */
  const catalog = (byStorefront: Record<string, { slug: string; repVariationId?: string }[]>) =>
    mocks.getProducts.mockImplementation(async ({ storefront = '', page, limit }: Record<string, string>) =>
      (byStorefront[storefront] ?? []).slice((Number(page) - 1) * Number(limit), Number(page) * Number(limit)),
    );
  const items = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => ({ slug: `${prefix}-${i}` }));
  const slugsOf = (out: Awaited<ReturnType<typeof sitemap>>) => productUrls(out).map((e) => e.url.split('/san-pham/')[1]!);

  it('hai khu bật: số URL sản phẩm bằng cửa hàng chính cộng cả hai khu, đọc hết các trang của khu', async () => {
    config({ ...FOOD_ON, ...FLOWER_ON });
    catalog({ '': items('tubu', 168), 'cho-deli': items('rau', 793), 'la-vie-est-belle': items('hoa', 522) });
    const slugs = slugsOf(await sitemap());
    expect(slugs).toHaveLength(168 + 793 + 522);
    expect(slugs).toEqual(expect.arrayContaining(['tubu-167', 'rau-792', 'hoa-521']));
  });

  it.each([
    ['tắt cả hai', {}, []],
    ['chỉ bật Thực phẩm', FOOD_ON, ['rau-0']],
    ['chỉ bật Hoa', FLOWER_ON, ['hoa-0']],
    ['Thực phẩm có thẻ khu nhưng chưa mở công khai', { zoneCards: FOOD_ON.zoneCards }, []],
  ])('%s: khu tắt không nộp món nào và không bị hỏi tới', async (_name, body, zoneSlugs) => {
    config(body);
    catalog({ '': items('tubu', 1), 'cho-deli': items('rau', 1), 'la-vie-est-belle': items('hoa', 1) });
    expect(slugsOf(await sitemap())).toEqual(['tubu-0', ...zoneSlugs]);
    expect(mocks.getProducts).toHaveBeenCalledTimes(1 + zoneSlugs.length);
  });

  it('món có ở cả danh sách chung và danh sách khu chỉ nộp một lần', async () => {
    config(FLOWER_ON);
    catalog({ '': items('chung', 2), 'la-vie-est-belle': [...items('chung', 2), { slug: 'hoa-0' }] });
    expect(slugsOf(await sitemap())).toEqual(['chung-0', 'chung-1', 'hoa-0']);
  });

  it('API của một khu lỗi: cửa hàng chính, khu kia và các trang đã đọc của khu lỗi vẫn còn, lỗi được ghi log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    config({ ...FOOD_ON, ...FLOWER_ON });
    mocks.getProducts.mockImplementation(async ({ storefront, page }: Record<string, string>) => {
      if (storefront === 'cho-deli') {
        if (page === '1') return items('rau', 100);
        throw new ApiUnavailableError('/products', 503);
      }
      return items(storefront ? 'hoa' : 'tubu', 3);
    });
    const slugs = slugsOf(await sitemap());
    expect(slugs.filter((s) => s.startsWith('tubu-'))).toHaveLength(3);
    expect(slugs.filter((s) => s.startsWith('hoa-'))).toHaveLength(3);
    expect(slugs.filter((s) => s.startsWith('rau-'))).toHaveLength(100);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('cho-deli'), expect.any(ApiUnavailableError));
    log.mockRestore();
  });

  it('danh sách chung lỗi thì vẫn ném dù khu còn đọc được (Next giữ bản đầy đủ lần trước)', async () => {
    config(FLOWER_ON);
    mocks.getProducts.mockImplementation(async ({ storefront }: Record<string, string>) => {
      if (!storefront) throw new ApiUnavailableError('/products', 503);
      return items('hoa', 1);
    });
    await expect(sitemap()).rejects.toThrow(ApiUnavailableError);
  });

  it('khu cũng dừng ở trần số trang', async () => {
    config(FLOWER_ON);
    mocks.getProducts.mockImplementation(async ({ storefront, page }: Record<string, string>) => (storefront ? products((Number(page) - 1) * 100, 100) : []));
    expect(slugsOf(await sitemap())).toHaveLength(2000);
  });

  it('món khu không còn phân loại bán được không vào sitemap, kể cả khi đứng một mình ở trang cuối', async () => {
    config(FLOWER_ON);
    const sellable = items('hoa', 100).map((p) => ({ ...p, repVariationId: `v-${p.slug}` }));
    catalog({ 'la-vie-est-belle': [...sellable, { slug: 'hoa-het-phan-loai' }] });
    const slugs = slugsOf(await sitemap());
    expect(slugs).toHaveLength(100);
    expect(slugs).not.toContain('hoa-het-phan-loai');
  });

  it('xin thứ tự cố định (mới nhất): thứ tự mặc định xếp theo tồn kho nên tồn đổi giữa hai trang làm sót món', async () => {
    config(FLOWER_ON);
    await sitemap();
    expect(mocks.getProducts.mock.calls.map(([p]) => p.sort)).toEqual(['newest', 'newest']);
  });
});

describe('sitemap lastmod', () => {
  it('sản phẩm KHÔNG có lastModified dù API trả updatedAt: ngày đó bị sync đêm đẩy tiến nên không phản ánh sửa đổi thật', async () => {
    mocks.getProducts.mockResolvedValueOnce([{ slug: 'sp-a', updatedAt: '2026-11-02T08:30:00.000Z' }, { slug: 'sp-b' }]);
    const out = await sitemap();
    for (const slug of ['sp-a', 'sp-b']) {
      const entry = entryOf(out, `/san-pham/${slug}`);
      expect(entry, slug).toBeDefined();
      expect(entry && 'lastModified' in entry, slug).toBe(false);
    }
  });

  it('gian hàng CTV: lastModified từ updatedAt, ngày hỏng thì bỏ chứ không ném lỗi Invalid Date', async () => {
    mocks.getStorefrontList.mockResolvedValue([
      { slug: 'an', updatedAt: '2026-10-20T03:00:00.000Z' },
      { slug: 'bi-hong', updatedAt: 'xxx' },
    ]);
    const out = await sitemap();
    expect(entryOf(out, '/s/an')?.lastModified).toEqual(new Date('2026-10-20T03:00:00.000Z'));
    const broken = entryOf(out, '/s/bi-hong');
    expect(broken).toBeDefined();
    expect(broken && 'lastModified' in broken).toBe(false);
  });

  it('trang chủ, trang tĩnh, nhãn và chính sách không có nguồn ngày thật nên không có lastModified', async () => {
    routeMocks.publicStaticRoutes.mockReturnValueOnce(['/', '/gioi-thieu']);
    mocks.getBrands.mockResolvedValue([{ brand: 'A', count: 1, slug: 'nhan-a' }]);
    mocks.getLegalDoc.mockImplementation(async (slug: string) => ({ content: slug === 'doi-tra' ? '# nội dung' : null, vars: {} }));
    const out = await sitemap();
    for (const e of out) expect('lastModified' in e, e.url).toBe(false);
    expect(out.length).toBeGreaterThanOrEqual(4);
  });
});

describe('sitemap trang chiến dịch (/chien-dich/[slug])', () => {
  const campaignEntries = (out: Awaited<ReturnType<typeof sitemap>>) => out.filter((e) => e.url.includes('/chien-dich/'));

  it('nộp mỗi chiến dịch đang chạy một URL đúng dạng canonical của trang, lastModified từ updatedAt (ngày admin sửa thật)', async () => {
    http.get.mockResolvedValue([
      { slug: 'giua-thu', updatedAt: '2026-11-09T02:00:00.000Z' },
      { slug: 'black-friday', updatedAt: '2026-11-15T10:00:00.000Z' },
    ]);
    const out = await sitemap();
    expect(http.get).toHaveBeenCalledWith('/campaigns/public-slugs', undefined);
    expect(campaignEntries(out)).toEqual([
      { url: 'https://tubutree.com/chien-dich/giua-thu', lastModified: new Date('2026-11-09T02:00:00.000Z'), changeFrequency: 'daily', priority: 0.6 },
      { url: 'https://tubutree.com/chien-dich/black-friday', lastModified: new Date('2026-11-15T10:00:00.000Z'), changeFrequency: 'daily', priority: 0.6 },
    ]);
  });

  it('API trả rỗng: không có URL chiến dịch, sitemap vẫn đủ phần khác', async () => {
    mocks.getProducts.mockResolvedValueOnce([{ slug: 'sp-a' }]);
    http.get.mockResolvedValue([]);
    const out = await sitemap();
    expect(campaignEntries(out)).toEqual([]);
    expect(entryOf(out, '/san-pham/sp-a')).toBeDefined();
  });

  it('API chưa có endpoint (404, API bản cũ): bỏ qua chiến dịch, không làm hỏng sitemap', async () => {
    http.get.mockRejectedValue(new ApiNotFoundError('/campaigns/public-slugs'));
    const out = await sitemap();
    expect(campaignEntries(out)).toEqual([]);
    expect(out[0]!.url).toBe('https://tubutree.com/');
  });

  it('dữ liệu hỏng: bỏ dòng thiếu slug, slug trùng chỉ nộp một lần, ngày hỏng thì bỏ lastModified, thân không phải mảng thì coi như rỗng', async () => {
    http.get.mockResolvedValue([{ slug: 'giua-thu', updatedAt: 'xxx' }, { slug: '' }, { updatedAt: '2026-11-09T02:00:00.000Z' }, null, { slug: 'giua-thu', updatedAt: '2026-11-09T02:00:00.000Z' }]);
    const out = campaignEntries(await sitemap());
    expect(out.map((e) => e.url)).toEqual(['https://tubutree.com/chien-dich/giua-thu']);
    expect('lastModified' in out[0]!).toBe(false);
    http.get.mockResolvedValue({ data: [] });
    expect(campaignEntries(await sitemap())).toEqual([]);
  });

  it('slug lạ được mã hoá như canonical của trang (encodeURIComponent)', async () => {
    http.get.mockResolvedValue([{ slug: 'a b/c', updatedAt: '2026-11-09T02:00:00.000Z' }]);
    expect(campaignEntries(await sitemap()).map((e) => e.url)).toEqual(['https://tubutree.com/chien-dich/a%20b%2Fc']);
  });

  it('API lỗi tạm (5xx) lúc chạy: ném như mọi danh sách khác để Next giữ sitemap đầy đủ lần trước', async () => {
    http.get.mockRejectedValue(new ApiUnavailableError('/campaigns/public-slugs', 503));
    await expect(sitemap()).rejects.toThrow('không sẵn sàng');
  });
});

describe('sitemap trang landing Tết (/tet, cờ mặc định tắt)', () => {
  const tetEntries = (out: Awaited<ReturnType<typeof sitemap>>) => out.filter((e) => e.url.endsWith('/tet'));
  const answer = (tet: unknown) =>
    http.get.mockImplementation(async (p: string) => (p === '/campaigns/tet-landing' ? tet : []));

  it('cờ bật: nộp đúng một URL /tet', async () => {
    answer({ enabled: true, countdownTo: '2026-12-12T16:59:59.000Z', coupon: null });
    expect(tetEntries(await sitemap())).toEqual([{ url: 'https://tubutree.com/tet', changeFrequency: 'daily', priority: 0.8 }]);
  });

  it('đọc cờ với hạn 60 giây: tắt cờ thì URL rời sitemap theo, không nằm lại cả giờ trỏ vào trang 404', async () => {
    http.revalidateOf.clear();
    answer({ enabled: true, countdownTo: null, coupon: null });
    await sitemap();
    expect(http.revalidateOf.get('/campaigns/tet-landing')).toBe(60);
  });

  it('cờ tắt hoặc thân lạ: không có URL /tet', async () => {
    for (const tet of [{ enabled: false, countdownTo: null, coupon: null }, { enabled: 'true' }, [], null]) {
      answer(tet);
      expect(tetEntries(await sitemap())).toEqual([]);
    }
  });

  it('API bản cũ chưa có endpoint (404): sitemap vẫn dựng, không có /tet', async () => {
    http.get.mockImplementation(async (p: string) => {
      if (p === '/campaigns/tet-landing') throw new ApiNotFoundError(p);
      return [];
    });
    const out = await sitemap();
    expect(tetEntries(out)).toEqual([]);
    expect(out[0]!.url).toBe('https://tubutree.com/');
  });
});

describe('sitemap trang landing mùa lễ (/mua-le, cờ mặc định tắt)', () => {
  const entries = (out: Awaited<ReturnType<typeof sitemap>>) => out.filter((e) => e.url.endsWith('/mua-le'));
  const answer = (body: unknown) => http.get.mockImplementation(async (p: string) => (p === '/campaigns/holiday-landing' ? body : []));

  it('cờ bật: nộp đúng một URL /mua-le', async () => {
    answer({ enabled: true, countdownTo: '2026-12-25T16:59:59.000Z', coupon: null });
    expect(entries(await sitemap())).toEqual([{ url: 'https://tubutree.com/mua-le', changeFrequency: 'daily', priority: 0.8 }]);
  });

  it('cờ tắt, thân lạ hoặc API bản cũ (404): không có URL /mua-le, sitemap vẫn dựng', async () => {
    for (const body of [{ enabled: false, countdownTo: null, coupon: null }, { enabled: 'true' }, [], null]) {
      answer(body);
      expect(entries(await sitemap())).toEqual([]);
    }
    http.get.mockImplementation(async (p: string) => {
      if (p === '/campaigns/holiday-landing') throw new ApiNotFoundError(p);
      return [];
    });
    const out = await sitemap();
    expect(entries(out)).toEqual([]);
    expect(out[0]!.url).toBe('https://tubutree.com/');
  });
});
