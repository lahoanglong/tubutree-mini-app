// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { headingProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Dải câu chuyện nằm ở hai lớp chunk nạp lười (HTML máy chủ vẫn dựng đủ): nạp sẵn, kẻo máy bận thì `mount` xong trước khi chunk về.
beforeAll(async () => {
  await Promise.all([import('./pdp-story-band'), import('@/components/mini/product-story-showcase'), import('@/components/mini/story-scenes-v2')]);
});

// BUYERWEB-17: trang chi tiết chỉ hiện đúng một ảnh. BUYERWEB-16: thiếu JSON-LD Product, canonical, og:image đủ.

const api = vi.hoisted(() => ({
  product: null as unknown,
  flash: [] as unknown[],
  reviews: null as unknown,
  related: [] as unknown,
  together: [] as unknown,
  guides: [] as unknown,
  questions: null as unknown,
  questionPaths: [] as string[],
  bundles: { combos: [], addons: [] } as unknown,
  serverFails: false,
  auth: { status: 'idle', initialized: true, sessionUnavailable: false, user: null } as Record<string, unknown>,
  coupons: [] as unknown[],
  config: { freeshipThreshold: 199000, subscribeDiscountPct: 0.12 } as unknown,
  /** Cấu hình trình duyệt tải lại; null = tải lỗi, trang giữ bản dựng sẵn trong HTML. */
  clientConfig: null as unknown,
  compare: null as unknown,
  purchased: [] as unknown[],
  refillPairs: {} as unknown,
  categoryProductsError: false,
  categoryProducts: [] as unknown[],
  catalogCalls: [] as Record<string, unknown>[],
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getProduct: async () => api.product,
}));
// Bản giả giữ đúng chỗ của `beforeActions` và `afterActions` trong AddToCart thật: ngay trước và ngay sau hai nút mua của máy tính.
vi.mock('@/components/add-to-cart', async () => {
  const { usePdpSelection } = await import('@/components/pdp-selection');
  return {
    default: function MockAddToCart({ beforeActions, afterActions, refillPair }: { beforeActions?: import('react').ReactNode; afterActions?: import('react').ReactNode; refillPair?: { variationId: string } | null }) {
      const sel = usePdpSelection();
      return (
        <div data-testid="add-to-cart" data-refill-pair={refillPair?.variationId ?? undefined}>
          {refillPair && (
            <button type="button" data-testid="mock-pick-refill" onClick={() => sel?.setRefillPrice(sel.refillPrice == null ? 890_000 : null)}>
              chip
            </button>
          )}
          {beforeActions}
          <div data-testid="add-to-cart-actions" />
          {afterActions}
        </div>
      );
    },
  };
});
vi.mock('@/lib/core-http', () => ({
  coreHttp: {
    get: async (path: string) => {
      if (path === '/config/public' && api.clientConfig) return api.clientConfig;
      if (path === '/me/coupons') return api.coupons;
      if (path === '/me/purchased-items') return { items: api.purchased, nextCursor: null };
      return Promise.reject(new Error('offline'));
    },
    post: vi.fn(),
  },
}));
vi.mock('@/lib/core-http-server', () => ({
  createServerHttp: () => ({
    get: async (path: string, opts?: { query?: Record<string, unknown> }) => {
      if (api.serverFails) throw new Error('API tạm lỗi');
      if (path.endsWith('/bundles')) return api.bundles;
      if (path === '/flash-sales/active') return api.flash;
      if (path === '/config/public') return api.config;
      if (path === '/catalog/refill-pairs') return api.refillPairs;
      if (path === '/products') {
        if (api.categoryProductsError) throw new Error('API tạm lỗi');
        api.catalogCalls.push(opts?.query ?? {});
        return { data: api.categoryProducts, meta: { page: 1, limit: 12, total: api.categoryProducts.length } };
      }
      // Cờ so sánh tắt: máy chủ trả 404.
      if (path.endsWith('/compare')) {
        if (!api.compare) throw new Error('404');
        return api.compare;
      }
      if (path.startsWith('/articles/for-product/')) return api.guides;
      if (/\/questions(\?|$)/.test(path)) {
        api.questionPaths.push(path);
        if (api.questions === null) throw new Error('404');
        return api.questions;
      }
      return path.endsWith('/related') ? api.related : api.together;
    },
  }),
}));
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/use-flash-sales', () => ({ useActiveFlashSales: () => api.flash, useRunningFlash: () => ({ flash: (api.flash as { endAt?: string }[]).filter((f) => !f.endAt || Date.parse(f.endAt) > Date.now()), now: Date.now() }), FlashSalesSeed: ({ children }: { children: unknown }) => children }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => api.auth }));
vi.mock('@/lib/use-welcome-offer', () => ({ useWelcomeOffer: () => null }));
vi.mock('@/lib/reviews-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/reviews-client')>()),
  fetchProductReviews: async () => api.reviews,
  fetchCanReview: async () => {
    if (api.auth.status !== 'authenticated') throw new Error('khách chưa đăng nhập không hỏi can-review');
    return { canReview: false, reason: 'NOT_PURCHASED' };
  },
}));

import { PDP_BLOCK_ORDER } from '@tubutree/app-core/commerce/pdp-info';
import ProductPage, { generateMetadata } from './page';


const PRODUCT = {
  id: 'p1', slug: 'dau-goi-bo-ket', brand: 'Xanh Việt', name: 'Dầu gội bồ kết', shortDesc: 'Sạch dịu nhẹ',
  description: '<p>Thành phần</p><ul><li>Bồ kết</li><li>Gừng</li></ul>', images: ['https://cdn/a.jpg', 'https://cdn/b.jpg', 'https://cdn/c.jpg'],
  thumbnail: 'https://cdn/a.jpg', basePrice: 200000, salePrice: 150000, certifications: ['Hữu cơ'],
  variations: [{ id: 'v1', sku: 'DG-250', name: '250ml', retailPrice: 200000, salePrice: 150000, stock: 5 }],
  ratingAvg: 4.5, reviewCount: 8, appRating: { average: 4.5, count: 8 },
};

/** Chọn một nút của dải chọn cách mua (w47-01): chỉ chế độ đang chọn có dòng chi tiết (thẻ gói Refill, nút Đặt định kỳ). */
const pickMode = (c: HTMLElement, mode: 'retail' | 'refill' | 'subscribe') => click(c.querySelector(`[data-testid="pdp-buy-modes"] button[data-mode="${mode}"]`));

const REFILL_PAIR = {
  productId: 'p-refill', slug: 'refill-dau-goi-bo-ket-5l', name: 'Túi Refill dầu gội bồ kết 5L', thumbnail: null, variationId: 'v-refill',
  price: 1_500_000, compareAt: null, sizeLabel: '5L', inStock: true, tubu: true,
};

const COMPARE = {
  current: { productId: 'p1', slug: 'dau-goi-bo-ket', name: 'Dầu gội bồ kết', price: 150000, unitPrice: { per: '100ml', value: 60000 }, size: '250ml', keyIngredients: ['Bồ kết', 'Gừng'] },
  others: [
    { productId: 'p2', slug: 'dau-goi-buoi', name: 'Dầu gội bưởi', price: 120000, unitPrice: null, size: null, keyIngredients: [] },
    { productId: 'p3', slug: 'dau-goi-sa', name: 'Dầu gội sả', price: 150000, unitPrice: { per: '100ml', value: 50000 }, size: '300ml', keyIngredients: ['Sả'] },
  ],
};
const PURCHASED = {
  variationId: 'v1', productId: 'p1', slug: 'dau-goi-bo-ket', productName: 'Dầu gội bồ kết', variationName: '250ml', brand: 'Xanh Việt', thumbnail: null,
  price: 200000, salePrice: 150000, stock: 5, inStock: true, timesBought: 1, lastPurchasedAt: '2026-10-05T03:00:00.000Z',
};
const BUNDLE_END = new Date(Date.now() + 86_400_000).toISOString();
const BUNDLES_FOR_ORDER = {
  combos: [
    {
      id: 'c1', kind: 'BUNDLE_PCT', title: 'Combo gội xả', pct: 10, endAt: BUNDLE_END, anchorProductId: null,
      items: ['a', 'b'].map((id) => ({ productId: id, variationId: `v-${id}`, maxQty: 1, addonPrice: null, inStock: true, product: { id, slug: `sp-${id}`, brand: 'Tubu', name: `Sản phẩm ${id}`, thumbnail: null, basePrice: 100_000, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}` } })),
    },
  ],
  addons: [],
};

let mounted: Rendered[] = [];
const mount = async () => {
  const ui = await ProductPage({ params: Promise.resolve({ slug: 'dau-goi-bo-ket' }) });
  const r = render(ui);
  mounted.push(r);
  await flush();
  return r.container;
};

const REVIEWS = {
  average: 4.5,
  count: 2,
  videoCount: 0,
  distribution: { '5': 1, '4': 1 },
  items: [
    { id: 'r1', rating: 5, comment: 'Gội êm', images: [], videoUrl: null, createdAt: '2026-09-01T00:00:00.000Z', author: 'Lan', avatar: null, verifiedPurchase: true },
    { id: 'r2', rating: 4, comment: 'Thơm nhẹ', images: [], videoUrl: null, createdAt: '2026-08-01T00:00:00.000Z', author: 'Minh', avatar: null, verifiedPurchase: true },
  ],
};

beforeEach(() => {
  api.product = PRODUCT;
  api.flash = [];
  api.reviews = REVIEWS;
  api.related = [];
  api.together = [];
  api.guides = [];
  api.questions = { enabled: false, total: 0, items: [] };
  api.questionPaths = [];
  api.bundles = { combos: [], addons: [] };
  api.serverFails = false;
  api.auth = { status: 'idle', initialized: true, sessionUnavailable: false, user: null };
  api.coupons = [];
  api.compare = null;
  api.purchased = [];
  api.refillPairs = {};
  api.config = { freeshipThreshold: 199000, subscribeDiscountPct: 0.12 };
  api.clientConfig = null;
  api.categoryProductsError = false;
  api.categoryProducts = [];
  api.catalogCalls = [];
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/san-pham/[slug] — ghi "Đã xem gần đây"', () => {
  it('mở trang sản phẩm thì máy ghi mục đã xem (slug, tên, thumbnail); web trước đây không ghi nên dải Đã xem không bao giờ hiện', async () => {
    localStorage.clear();
    await mount();
    expect(JSON.parse(localStorage.getItem('tubu_recently_viewed')!)).toEqual([expect.objectContaining({ slug: 'dau-goi-bo-ket', name: 'Dầu gội bồ kết', thumbnail: 'https://cdn/a.jpg' })]);
  });

  it('không có thumbnail thì lưu ảnh đầu của images (như Mini App), không có ảnh nào thì null', async () => {
    localStorage.clear();
    api.product = { ...PRODUCT, thumbnail: null, images: ['https://cdn/first.jpg', 'https://cdn/b.jpg'] };
    await mount();
    expect(JSON.parse(localStorage.getItem('tubu_recently_viewed')!)[0].thumbnail).toBe('https://cdn/first.jpg');
    localStorage.clear();
    api.product = { ...PRODUCT, thumbnail: null, images: [] };
    await mount();
    expect(JSON.parse(localStorage.getItem('tubu_recently_viewed')!)[0].thumbnail).toBeNull();
  });
});

describe('/san-pham/[slug] — tên nhãn dẫn sang trang nhãn hàng (BUYERWEB-18)', () => {
  it('tên nhãn mở danh mục lọc theo nhãn như Mini App (brandBrowsePath), kể cả nhãn chưa có trang riêng', async () => {
    for (const brandSlug of ['xanh-viet', undefined]) {
      api.product = { ...PRODUCT, brandSlug };
      const c = await mount();
      const a = c.querySelector<HTMLAnchorElement>('a[aria-label="Xem sản phẩm thương hiệu Xanh Việt"]')!;
      expect(a.getAttribute('href')).toBe('/san-pham?brand=Xanh%20Vi%E1%BB%87t');
    }
  });

  const ZONES_ON = { foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'food', slug: 'cho-deli' }], flowerZoneEnabled: true };

  // Danh sách chung ẩn hàng của khu Thực phẩm và khu Hoa, nên `/san-pham?brand=` của hai nhãn này luôn ra 0 món.
  it.each([
    ['món Chợ Deli', { slug: 'cdl-tom-su', brand: 'Chợ Deli', sku: 'CDL-TOM-500' }, '/thuc-pham', '/thuc-pham'],
    ['hoa La Vie Est Belle', { slug: 'lveb-bo-hong', brand: 'La Vie Est Belle', sku: 'LVEB-1' }, '/hoa-tuoi', '/hoa-tuoi'],
    ['hàng Tubu', { slug: 'nuoc-giat', brand: 'Tubu Tree', sku: 'NG-1' }, '/san-pham?brand=Tubu%20Tree', '/san-pham?brand=Tubu+Tree'],
  ])('%s: tên thương hiệu hiện một lần trên đầu trang, nút và JSON-LD cùng về đích đúng khu', async (_ten, { slug, brand, sku }, href, ldPath) => {
    api.config = ZONES_ON;
    api.product = { ...PRODUCT, slug, brand, variations: [{ ...PRODUCT.variations[0]!, sku }] };
    const c = await mount();
    expect([...c.querySelectorAll('a')].filter((a) => a.textContent === brand)).toHaveLength(1);
    expect(c.querySelector('nav[aria-label="Đường dẫn"]')).toBeNull();
    const button = c.querySelector(`a[aria-label="Xem sản phẩm thương hiệu ${brand}"]`)!;
    const trail = [...c.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent!)).find((ld) => ld['@type'] === 'BreadcrumbList');
    expect([button.getAttribute('href'), trail.itemListElement[1].item]).toEqual([href, `https://tubutree.com${ldPath}`]);
    if (!href.startsWith('/san-pham')) expect(c.innerHTML).not.toContain('/san-pham?brand=');
  });

  // Trang khu trả 404 khi cờ khu tắt: tên nhãn chỉ còn là chữ, và JSON-LD bỏ mục nhãn (mục giữa vệt bắt buộc có địa chỉ).
  it.each([
    ['Thực phẩm tắt', { slug: 'cdl-tom-su', brand: 'Chợ Deli', sku: 'CDL-TOM-500' }, { ...ZONES_ON, foodZone: undefined }],
    ['cả cụm khu tắt', { slug: 'cdl-tom-su', brand: 'Chợ Deli', sku: 'CDL-TOM-500' }, { flowerZoneEnabled: true }],
    ['Hoa tắt', { slug: 'lveb-bo-hong', brand: 'La Vie Est Belle', sku: 'LVEB-1' }, { ...ZONES_ON, flowerZoneEnabled: undefined }],
  ])('%s: tên nhãn vẫn hiện nhưng không dẫn đi đâu', async (_ten, { slug, brand, sku }, config) => {
    api.config = config;
    api.product = { ...PRODUCT, slug, brand, variations: [{ ...PRODUCT.variations[0]!, sku }] };
    const c = await mount();
    const trail = [...c.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent!)).find((ld) => ld['@type'] === 'BreadcrumbList');
    expect(c.querySelector('[data-testid="pdp-brand-name"]')?.textContent).toBe(brand);
    expect(c.querySelector(`a[aria-label="Xem sản phẩm thương hiệu ${brand}"]`)).toBeNull();
    expect(trail.itemListElement.map((i: { name: string }) => i.name)).toEqual(['Trang chủ', PRODUCT.name]);
    expect(c.innerHTML).not.toMatch(/\/thuc-pham|\/hoa-tuoi|\/san-pham\?brand=/);
  });
});

describe('/san-pham/[slug] — thông số nhanh & cách dùng trong thẻ Chi tiết sản phẩm (w27-03)', () => {
  const specsOf = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="pdp-specs"]');
  const cellOf = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`[data-testid="pdp-spec-${key}"]`);

  it('nhãn vỏ "Tubu Tree": thẻ mở sẵn, ô Đến từ nêu nơi làm ra theo tên kèm một lối bản đồ trong chính ô, Bảo quản/Hạn dùng và Cách dùng theo câu chủ hàng viết; chữ nằm trong HTML', async () => {
    api.product = {
      ...PRODUCT,
      brand: 'Tubu Tree',
      name: 'Nước giặt Fuwa3e 2L',
      description: '<p>Nước giặt enzyme.</p><p><strong>Hướng dẫn sử dụng:</strong> 1 nắp cho 4kg đồ.</p><p>Bảo quản nơi khô ráo, tránh ánh nắng.</p>',
    };
    const c = await mount();
    const specs = specsOf(c)!;
    expect(specs).not.toBeNull();
    expect(specs.closest('[data-pdp-group="details"]')).not.toBeNull();
    expect(specs.closest('[hidden]')).toBeNull();
    expect(c.querySelector('[data-testid="pdp-origin-toggle"]')).toBeNull();
    expect(c.querySelector('[data-pdp-block="origin"]')).toBeNull();
    expect(cellOf(c, 'origin')!.textContent).toBe('Đến từFuwa3e · Thanh HóaXem trên bản đồ');
    expect(cellOf(c, 'storage')!.textContent).toBe('Bảo quảnNơi khô ráo, tránh ánh nắng.');
    expect(cellOf(c, 'lot')!.textContent).toBe('Hạn dùngIn trên bao bì');
    const usage = c.querySelector<HTMLElement>('[data-testid="pdp-usage"]')!;
    expect(usage.closest('[hidden]')).toBeNull();
    expect(usage.textContent).toBe('Cách dùng1 nắp cho 4kg đồ.');
    const map = cellOf(c, 'origin')!.querySelector<HTMLAnchorElement>('a[data-testid="pdp-origin-map"]')!;
    expect(map.getAttribute('href')).toBe('/cau-chuyen?brand=fuwa3e');
    expect(map.getAttribute('aria-label')).toBe('Xem Fuwa3e ở Thanh Hóa trên bản đồ');
    expect(map.className).toContain('tubu-hit-44');
    expect(c.querySelectorAll('[data-testid="pdp-origin-map"]')).toHaveLength(1);
    expect(c.querySelector('[data-testid="pdp-origin-link"]')).toBeNull();
  });

  it('gian Chợ Deli: hàng tẩy rửa không có huy hiệu "Thực phẩm tươi", món tươi vẫn có; cả hai giữ khung giao', async () => {
    const promise = (c: HTMLElement) => c.querySelector('[data-testid="pdp-promise"]')?.textContent ?? null;
    for (const [name, badge] of [['Nước Lau Sàn Light Hương Hoa 30 Lít/can (Thùng)', null], ['Tôm sú tươi 500g (Size 20-25c)', 'Thực phẩm tươi · Nay đặt, mai giao']] as const) {
      api.product = { ...PRODUCT, brand: 'Chợ Deli', name, fulfilment: 'MERCHANT', fulfiller: { kind: 'MERCHANT', name: 'Chợ Deli (TP.HCM)', shippingFee: 30000, freeShipFrom: null }, variations: [{ ...PRODUCT.variations[0]!, sku: 'CDL-1' }] };
      const c = await mount();
      expect(promise(c), name).toBe(badge);
      expect(cellOf(c, 'delivery')!.textContent, name).toContain('mai giao');
    }
  });

  it('chip xuất xứ đầu trang đã có (Pineboo): ô Đến từ ghi "Nhà máy Fuwa3e" nhưng không thêm lối bản đồ thứ hai', async () => {
    api.product = { ...PRODUCT, brand: 'Pineboo', name: 'Xịt tràm cho bé Pineboo 150ml' };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-origin-link"]')).not.toBeNull();
    expect(cellOf(c, 'origin')!.textContent).toBe('Đến từNhà máy Fuwa3e · Thanh Hóa');
    expect(c.querySelector('[data-testid="pdp-origin-map"]')).toBeNull();
    expect(c.querySelectorAll('a[href="/cau-chuyen?brand=fuwa3e"]')).toHaveLength(1);
  });

  it('không rõ nơi làm ra, mô tả không có cách dùng hay bảo quản: không có ô Đến từ, Bảo quản, lối bản đồ hay khối Cách dùng', async () => {
    api.product = PRODUCT;
    const c = await mount();
    expect(cellOf(c, 'origin')).toBeNull();
    expect(cellOf(c, 'storage')).toBeNull();
    expect(c.querySelector('[data-testid="pdp-origin-map"]')).toBeNull();
    expect(c.querySelector('[data-testid="pdp-usage"]')).toBeNull();
    expect(c.querySelector('[data-pdp-block="origin"]')).toBeNull();
  });
});

describe('/san-pham/[slug] — "TP.HCM" chỉ nói một lần, ở lịch giao', () => {
  const hcmCount = (c: HTMLElement) => (c.textContent ?? '').match(/TP\.HCM/g)?.length ?? 0;
  const deliveryCell = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="pdp-spec-delivery"]');
  const variation = (sku: string, name: string) => ({ id: `v-${sku}`, sku, name, retailPrice: 90000, salePrice: null, stock: 5 });

  it('Thực phẩm Chợ Deli: lịch giao nói "Chỉ giao TP.HCM", ô Khung giao chỉ nói giờ', async () => {
    api.product = { ...PRODUCT, slug: 'ca-chua-bi', brand: 'Chodeli', name: 'Cà chua bi', fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' }, variations: [variation('CDL-cm1', 'Hộp 500 g')] };
    const c = await mount();
    expect(c.querySelector('[data-testid="zone-delivery-notes"]')?.textContent).toContain('Chỉ giao TP.HCM');
    expect(deliveryCell(c)?.textContent).toContain('Nay đặt trước 21:00, mai giao');
    expect(deliveryCell(c)?.textContent).not.toContain('TP.HCM');
    expect(hcmCount(c)).toBe(1);
  });

  it('Hoa khi cờ khu Hoa TẮT: không có lịch giao, ô Khung giao vẫn nói "TP.HCM" để khách biết phạm vi giao', async () => {
    api.product = { ...PRODUCT, slug: 'lveb-bo-hong-pastel', brand: 'La Vie Est Belle', name: 'Bó hồng pastel', fulfiller: { kind: 'MERCHANT', storefrontId: 'sf-hoa', name: 'La Vie Est Belle' }, variations: [variation('LVEB-1', 'Size M')] };
    const c = await mount();
    expect(c.querySelector('[data-testid="zone-delivery-notes"]')).toBeNull();
    expect(deliveryCell(c)?.textContent).toContain('TP.HCM');
    expect(hcmCount(c)).toBe(1);
  });

  it('Hoa La Vie Est Belle, cờ khu Hoa bật: lịch giao nói "Chỉ giao TP.HCM", ô Khung giao chỉ nói khung hoả tốc', async () => {
    api.config = { freeshipThreshold: 199000, subscribeDiscountPct: 0.12, flowerZoneEnabled: true };
    api.product = { ...PRODUCT, slug: 'lveb-bo-hong-pastel', brand: 'La Vie Est Belle', name: 'Bó hồng pastel', fulfiller: { kind: 'MERCHANT', storefrontId: 'sf-hoa', name: 'La Vie Est Belle' }, variations: [variation('LVEB-1', 'Size M')] };
    const c = await mount();
    expect(c.querySelector('[data-testid="zone-delivery-notes"]')?.textContent).toContain('Chỉ giao TP.HCM');
    expect(deliveryCell(c)?.textContent).toContain('Hoả tốc từ 2 giờ, 08:00–20:00');
    expect(deliveryCell(c)?.textContent).not.toContain('TP.HCM');
    expect(hcmCount(c)).toBe(1);
  });

  it('gian Hoa tạm nghỉ: trang đã báo chưa nhận đơn nên không có lịch giao, không hứa hoả tốc', async () => {
    api.product = { ...PRODUCT, slug: 'lveb-bo-hong-pastel', brand: 'La Vie Est Belle', name: 'Bó hồng pastel', fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', storefrontId: 'sf-hoa', name: 'La Vie Est Belle' }, variations: [variation('LVEB-1', 'Size M')] };
    const c = await mount();
    expect(c.textContent).toContain('tạm nghỉ');
    expect(c.querySelector('[data-testid="zone-delivery-notes"]')).toBeNull();
    expect(c.textContent).not.toMatch(/Hoả tốc/);
  });
});

describe('/san-pham/[slug] — chip xuất xứ cạnh tên nhãn (PO B3)', () => {
  const originOf = (c: HTMLElement) => c.querySelector<HTMLAnchorElement>('[data-testid="pdp-origin-link"]');

  it('Pineboo: chip "Fuwa3e · Thanh Hóa" dẫn bản đồ Fuwa3e, nằm cùng nhóm với nhãn, vùng chạm 44px và có aria-label', async () => {
    api.product = { ...PRODUCT, brand: 'Pineboo', name: 'Xịt tràm cho bé Pineboo 150ml' };
    const c = await mount();
    const chip = originOf(c)!;
    expect(chip.textContent).toBe('Fuwa3e · Thanh Hóa');
    expect(chip.getAttribute('href')).toBe('/cau-chuyen?brand=fuwa3e');
    expect(chip.getAttribute('aria-label')).toBe('Xem xuất xứ Fuwa3e · Thanh Hóa trên bản đồ');
    expect(chip.className).toContain('min-h-11');
    expect(chip.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const brandLink = c.querySelector<HTMLAnchorElement>('a[aria-label="Xem sản phẩm thương hiệu Pineboo"]')!;
    expect(brandLink.parentElement).toBe(chip.parentElement);
    // Nhóm nhãn + chip tự xuống dòng (flex-wrap, min-w-0) nên cụm Tim/Chia sẻ không bị đẩy tràn ở 320px.
    expect(chip.parentElement!.className).toContain('flex-wrap');
    expect(chip.parentElement!.className).toContain('min-w-0');
    expect(chip.parentElement!.nextElementSibling!.className).toContain('flex-none');
  });

  it('nhãn có ghim riêng chỉ hiện tên tỉnh: Sokfarm → "Trà Vinh", Fuwa3e → "Thanh Hóa"', async () => {
    for (const [brand, label, id] of [['Sokfarm', 'Trà Vinh', 'sokfram'], ['Fuwa3e', 'Thanh Hóa', 'fuwa3e']] as const) {
      api.product = { ...PRODUCT, brand };
      const chip = originOf(await mount())!;
      expect(chip.textContent).toBe(label);
      expect(chip.getAttribute('href')).toBe(`/cau-chuyen?brand=${id}`);
    }
  });

  it('nhãn chưa có ghim hoặc vỏ "Tubu Tree" thì không có chip', async () => {
    for (const brand of ['Xanh Việt', 'Tubu Tree']) {
      api.product = { ...PRODUCT, brand };
      expect(originOf(await mount())).toBeNull();
    }
  });
});

describe('/san-pham/[slug] — kiểu Mini App ở điện thoại', () => {
  const PRODUCT_TUBU = { ...PRODUCT, brandSlug: 'xanh-viet', fulfiller: { kind: 'TUBU' }, fulfilment: 'TUBU' };

  it('điện thoại: tồn kho và câu miễn phí giao đứng ngay dưới giá, trên khung "Mua nhiều giảm sâu"; dòng Vận chuyển chỉ còn nơi giao, máy tính giữ như cũ', async () => {
    api.product = { ...PRODUCT_TUBU, quantityTiers: [{ minQty: 2, discountPct: 3 }] };
    api.config = { freeshipThreshold: 199000, subscribeDiscountPct: 0.12, pdpEtaEnabled: true, shippingEta: { minDays: 2, maxDays: 4 } };
    api.clientConfig = api.config;
    const c = await mount();
    await flush();
    const facts = c.querySelector('[data-testid="pdp-first-facts"]')!;
    const tiers = c.querySelector('[data-testid="quantity-tier-strip"]')!;
    expect(c.querySelector('[data-section="pdp-main"]')!.contains(facts)).toBe(true);
    expect(facts.className).toContain('md:hidden');
    // Món đối tác còn hàng không có dòng nào: hàng này phải ẩn, không để dải đệm rỗng trong khối.
    expect([...facts.classList]).toContain('[&:not(:has(p))]:hidden');
    expect(facts.querySelector('[data-testid="pdp-low-stock"]')!.textContent).toBe('Chỉ còn 5 sản phẩm');
    expect(facts.querySelector('[data-testid="pdp-eta"]')!.textContent).toMatch(/^Nhận \d\d\/\d\d/);
    expect(facts.querySelector('[data-testid="pdp-freeship-gap"]')!.textContent).toBe('Món này + 49.000đ là miễn phí giao');
    expect(facts.compareDocumentPosition(tiers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Một khối: giao hàng, mua nhiều và điểm không còn là ba dòng rời.
    const perks = c.querySelector('[data-testid="pdp-perks"]')!;
    for (const id of ['pdp-first-facts', 'quantity-tier-strip', 'pdp-points-earn']) expect(perks.querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    for (const cls of ['text-xs', 'text-[var(--color-text-secondary)]']) expect([...facts.classList]).toContain(cls);
    for (const cls of ['gap-1.5', 'text-left']) expect([...perks.querySelector('[data-testid="pdp-points-earn"]')!.classList]).toContain(cls);
    const desktop = c.querySelector('[data-section="pdp-offers"] [data-testid="pdp-freeship-gap"]')!;
    expect(desktop.closest('.hidden.md\\:contents'), 'mỗi khổ màn chỉ thấy câu này một lần').not.toBeNull();
    expect(c.querySelector('[data-testid="pdp-fulfiller"]')!.closest('.hidden')).toBeNull();
  });

  it('"Chỉ còn N sản phẩm" nằm trong khối thông tin chính (như Mini App), không nằm trong dải Phân loại; gian hàng tạm nghỉ thì không nhắc', async () => {
    api.product = { ...PRODUCT_TUBU, variations: [{ ...PRODUCT.variations[0]!, stock: 3 }] };
    const c = await mount();
    const note = c.querySelector('[data-testid="pdp-low-stock"]')!;
    expect(note.textContent).toBe('Chỉ còn 3 sản phẩm');
    expect(c.querySelector('[data-section="pdp-main"]')!.contains(note)).toBe(true);
    api.product = { ...PRODUCT_TUBU, fulfilment: 'MERCHANT', fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Gốm Minh An', shippingFee: null, freeShipFrom: null }, variations: [{ ...PRODUCT.variations[0]!, stock: 3 }] };
    expect((await mount()).querySelector('[data-testid="pdp-low-stock"]')).toBeNull();
  });

  it('trang hero: ảnh tràn mép, khối thông tin nền trắng có đệm, không đệm trang ở điện thoại', async () => {
    api.product = PRODUCT_TUBU;
    const c = await mount();
    expect(c.querySelector('main')!.className).toContain('max-md:px-0');
    expect(c.querySelector('[aria-roledescription="carousel"]')!.className).toContain('max-md:rounded-none');
    // Mỗi khối là một dải trắng riêng (nền canvas hở 8px giữa hai dải như Mini App), cột thông tin tự nó không tô nền.
    expect(c.querySelector('[data-testid="pdp-info"]')!.className).not.toContain('max-md:bg-');
    expect(c.querySelector('[data-section="pdp-main"]')!.className).toContain('max-md:bg-[var(--color-bg-surface)]');
  });

  it('chống tràn ngang ở điện thoại: lưới một cột minmax(0,1fr), cột thông tin min-w-0 (jsdom không đo layout, e2e 390px kiểm thật)', async () => {
    api.product = PRODUCT_TUBU;
    const c = await mount();
    const info = c.querySelector('[data-testid="pdp-info"]')!;
    expect(info.className.split(' ')).toContain('min-w-0');
    expect(info.parentElement!.className.split(' ')).toContain('grid-cols-1');
    expect(info.parentElement!.className).toContain('md:grid-cols-2');
  });

  it('hàng nhãn: chấm màu + tên + mũi tên, không gạch chân ở điện thoại; chia sẻ chỉ là biểu tượng', async () => {
    api.product = PRODUCT_TUBU;
    const c = await mount();
    const link = c.querySelector<HTMLAnchorElement>('a[aria-label="Xem sản phẩm thương hiệu Xanh Việt"]')!;
    expect(link.className).toContain('max-md:no-underline');
    expect(link.querySelector('[data-testid="brand-dot"]')).not.toBeNull();
    expect(link.querySelector('svg')).not.toBeNull();
    const share = Array.from(c.querySelectorAll('button')).find((b) => b.textContent === 'Chia sẻ')!;
    expect(share.querySelector('span')!.className).toContain('max-md:sr-only');
  });

  it('tên sản phẩm chữ UI 18px ở điện thoại, serif từ md', async () => {
    const c = await mount();
    expect(c.querySelector('h1')!.className).toContain('max-md:text-lg');
  });

  it('thứ tự như Mini App: giao hàng (khối shipping) → MỘT khối Điểm nổi bật gộp mô tả ngắn và chứng nhận (benefits, tối đa 3 dòng)', async () => {
    api.product = PRODUCT_TUBU;
    const c = await mount();
    const q = (t: string) => c.querySelector(`[data-testid="${t}"]`)!;
    const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const benefits = c.querySelector('[data-pdp-block="benefits"]')!;
    expect(benefits.getAttribute('data-testid')).toBe('pdp-highlights');
    expect(benefits.className).toBe('tubu-highlights');
    expect(before(q('pdp-fulfiller'), benefits)).toBe(true);
    expect(Array.from(benefits.querySelectorAll('li')).map((li) => li.getAttribute('data-kind'))).toEqual(['benefit', 'certs']);
    expect(benefits.querySelector('li[data-kind="benefit"]')!.textContent).toBe('Sạch dịu nhẹ');
    expect(benefits.contains(q('pdp-certs'))).toBe(true);
    expect(c.querySelector('[data-section="pdp-main"]')!.contains(benefits)).toBe(false);
    expect(q('pdp-fulfiller').className).toContain('max-md:font-semibold');
    expect(q('pdp-certs').firstElementChild!.className).toBe('tubu-highlights-cert');
  });

  it('mô tả ngắn 4 ý (Điểm nổi bật chỉ 3 dòng): đủ 4 ý ở đầu mục "Mô tả chi tiết"; một ý thì không lặp', async () => {
    const short = 'Sạch dầu mỡ. Không hại da tay. Hương sả chanh. Bọt mịn.';
    api.product = { ...PRODUCT_TUBU, shortDesc: short, certifications: [] };
    const c = await mount();
    expect(c.querySelectorAll('[data-pdp-block="benefits"] li')).toHaveLength(3);
    expect(c.querySelector('[data-testid="pdp-description-body"]')!.querySelector('p')!.textContent).toBe(short);
    api.product = PRODUCT_TUBU;
    const c2 = await mount();
    expect(c2.querySelector('[data-testid="pdp-description-body"]')!.textContent).not.toContain('Sạch dịu nhẹ');
  });

  it('có dòng Điểm Xanh dưới giá như Mini App (nói chung khi chưa biết mốc tích điểm)', async () => {
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-points-earn"]')!.textContent).toBe('Nhận Điểm Xanh khi đơn giao thành công');
  });

  it('"Đã bán" dồn sang phải dòng giá ở điện thoại', async () => {
    api.product = { ...PRODUCT, sold: 12 };
    const c = await mount();
    const sold = Array.from(c.querySelectorAll('span')).find((s) => s.textContent === 'Đã bán 12')!;
    expect(sold.className).toContain('max-md:ml-auto');
  });
});

describe('/san-pham/[slug] — khối "Cẩm nang liên quan"', () => {
  const guide = (n: number) => ({
    slug: `bai-${n}`,
    title: `Bài ${n}: cách dùng dầu gội`,
    description: 'x',
    coverImage: null,
    coverAlt: null,
    publishedAt: '2026-11-30T15:00:00.000Z',
    updatedAt: '2026-11-30T15:00:00.000Z',
  });

  it('có bài gắn sản phẩm: một khối dưới "Chi tiết sản phẩm", trước dải câu chuyện, mỗi bài là link tới /cam-nang/<slug>, không có nút nổi', async () => {
    api.guides = [guide(1), guide(2)];
    api.product = {
      ...PRODUCT,
      ingredients: [{ name: 'Bồ kết', percentage: '12%', benefit: 'Sạch dịu' }],
      storyConfig: { version: 1, enabled: true, scenes: [{ kind: 'hud_callouts', closing: 'An lành', points: [{ id: 'p1', xPct: 40, yPct: 40, label: 'Bồ kết', side: 'left' }] }] },
    };
    const c = await mount();
    const blocks = c.querySelectorAll('[data-pdp-block="guides"]');
    expect(blocks).toHaveLength(1);
    const block = blocks[0]!;
    expect(block.querySelector('h2')!.textContent).toBe('Cẩm nang liên quan');
    expect([...block.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/cam-nang/bai-1', '/cam-nang/bai-2']);
    expect(block.querySelectorAll('button')).toHaveLength(0);
    const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(c.querySelector('[data-pdp-group="details"]')!, block)).toBe(true);
    expect(after(block, c.querySelector('[data-pdp-block="story"]')!)).toBe(true);
    expect(c.querySelector('[data-pdp-group="details"]')!.contains(block)).toBe(false);
  });

  it('không có bài nào (hoặc sản phẩm không công khai nên API trả []): không có khối, ô lưới chứa nó rỗng để tự ẩn', async () => {
    api.guides = [];
    const c = await mount();
    expect(c.querySelector('[data-pdp-block="guides"]')).toBeNull();
    expect(c.textContent).not.toContain('Cẩm nang liên quan');
    const emptyCells = [...c.querySelectorAll('[data-testid="pdp-below-cols"] > div')].filter((el) => el.className.includes('empty:hidden') && el.childElementCount === 0 && el.textContent === '');
    expect(emptyCells.length).toBeGreaterThan(0);
  });

  it('tải bài lỗi (API cũ chưa có endpoint, 404 hay 5xx): trang sản phẩm vẫn dựng đủ, chỉ thiếu khối', async () => {
    api.guides = null;
    const c = await mount();
    expect(c.querySelector('[data-pdp-block="guides"]')).toBeNull();
    expect(c.querySelector('h1')!.textContent).toBe('Dầu gội bồ kết');
  });
});

describe('/san-pham/[slug] — Hỏi đáp (cờ catalog.qa_enabled)', () => {
  const qa = (n: number, over: Record<string, unknown> = {}) => ({
    id: `hd-${n}`,
    title: `Câu hỏi ${n}: dùng cho bé được không?`,
    body: `Nội dung ${n}`,
    createdAt: '2026-11-20T03:00:00.000Z',
    answerCount: 1,
    answer: { body: `Được ạ, trả lời ${n}.`, badge: null, createdAt: '2026-11-20T04:00:00.000Z' },
    ...over,
  });
  const ldBlocks = (c: HTMLElement) => Array.from(c.querySelectorAll('script[type="application/ld+json"]')).map((s) => JSON.parse(s.textContent!));
  const faqPages = (c: HTMLElement) => ldBlocks(c).filter((b) => b['@type'] === 'FAQPage');

  it('cờ tắt (API trả enabled:false): không có khối, không thêm JSON-LD, ô lưới chứa nó rỗng để tự ẩn', async () => {
    const c = await mount();
    expect(api.questionPaths).toEqual(['/products/dau-goi-bo-ket/questions?limit=3']);
    expect(c.querySelector('[data-section="pdp-qa"]')).toBeNull();
    expect(c.textContent).not.toContain('Đặt câu hỏi');
    expect(ldBlocks(c).map((b) => b['@type'])).not.toContain('FAQPage');
    const cell = [...c.querySelectorAll('[data-testid="pdp-below-cols"] > div')].find((el) => el.className.includes('empty:hidden') && el.innerHTML === '');
    expect(cell).toBeDefined();
  });

  it('có câu hỏi đã trả lời: khối "Hỏi đáp" đứng giữa Đánh giá và So sánh như Mini App, trước dải cam kết, không chen vào khối mua', async () => {
    api.compare = COMPARE;
    api.questions = { enabled: true, total: 2, items: [qa(1, { answer: { body: 'Dạ được ạ.', badge: 'EXPERT', createdAt: '2026-11-20T04:00:00.000Z' } }), qa(2, { answerCount: 3 })] };
    const c = await mount();
    await flush(6);
    const block = c.querySelector('[data-pdp-block="qa"]')!;
    expect(block).not.toBeNull();
    expect(c.querySelectorAll('[data-pdp-block="qa"]')).toHaveLength(1);
    expect(block.querySelectorAll('[data-testid="pdp-qa-item"]')).toHaveLength(2);
    expect(block.textContent).toContain('Chuyên gia Tubu');
    expect(block.textContent).toContain('3 câu trả lời');
    const blocks = Array.from(c.querySelectorAll('[data-pdp-block]')).map((el) => el.getAttribute('data-pdp-block'));
    expect(blocks.slice(blocks.indexOf('reviews'), blocks.indexOf('promises') + 1)).toEqual(['reviews', 'qa', 'compare', 'promises']);
    expect(blocks).toEqual(PDP_BLOCK_ORDER.filter((b) => blocks.includes(b)));
    expect(c.querySelector('[data-pdp-block="variations"]')!.contains(block)).toBe(false);
  });

  it('"Đặt câu hỏi" mang slug và tên món sang Cộng đồng; mỗi câu hỏi là link tới bài', async () => {
    api.questions = { enabled: true, total: 1, items: [qa(1)] };
    const c = await mount();
    const links = Array.from(c.querySelectorAll<HTMLAnchorElement>('[data-section="pdp-qa"] a')).map((a) => a.getAttribute('href'));
    expect(links).toHaveLength(2);
    expect(links).toContain('/cong-dong/hd-1');
    expect(links).toContain(`/cong-dong?hoi=dau-goi-bo-ket&hoiTen=${encodeURIComponent('Dầu gội bồ kết')}`);
  });

  it('JSON-LD: một FAQPage duy nhất, thêm vào đó chỉ các câu đang hiện mà nhân viên Tubu đã trả lời (câu trả lời của khách không khai)', async () => {
    api.questions = { enabled: true, total: 2, items: [qa(1, { answer: { body: 'Dạ được ạ.', badge: 'EXPERT', createdAt: '2026-11-20T04:00:00.000Z' } }), qa(2)] };
    api.product = { ...PRODUCT, description: '<h3>Dầu gội bồ kết có thành phần gì?</h3><p>Bồ kết và gừng.</p>' };
    const c = await mount();
    const faqs = faqPages(c);
    expect(faqs).toHaveLength(1);
    const entries = faqs[0].mainEntity as { name: string; acceptedAnswer: { text: string } }[];
    expect(entries.map((q) => q.name)).toEqual(['Dầu gội bồ kết có thành phần gì?', 'Câu hỏi 1: dùng cho bé được không?']);
    expect(entries[1]!.acceptedAnswer.text).toBe('Dạ được ạ.');
    const html = c.querySelector('[data-section="pdp-qa"]')!.textContent!;
    expect(html).toContain('Câu hỏi 1: dùng cho bé được không?');
    expect(html).toContain('Dạ được ạ.');
    expect(JSON.stringify(faqs)).not.toContain('Câu hỏi 2');
  });

  it('tải lỗi (API bản cũ chưa có endpoint, 404 hay 5xx): trang vẫn dựng đủ, chỉ thiếu khối và JSON-LD của nó', async () => {
    api.questions = null;
    const c = await mount();
    expect(c.querySelector('[data-section="pdp-qa"]')).toBeNull();
    expect(c.querySelector('h1')!.textContent).toBe('Dầu gội bồ kết');
    expect(faqPages(c)).toHaveLength(0);
  });
});

describe('/san-pham/[slug] — chia sẻ (D5-04)', () => {
  it('có nút Chia sẻ trỏ về đúng đường dẫn sản phẩm', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    const c = await mount();
    const btn = Array.from(c.querySelectorAll('button')).find((b) => b.textContent === 'Chia sẻ')!;
    click(btn);
    await flush();
    expect(share).toHaveBeenCalledWith({ title: 'Dầu gội bồ kết', text: 'Tubu Tree tặng khách mới mã giảm giá cho đơn đầu. Sạch dịu nhẹ', url: `${window.location.origin}/san-pham/dau-goi-bo-ket` });
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  });
});

describe('/san-pham/[slug] — thư viện ảnh (BUYERWEB-17)', () => {
  it('hiện đủ ảnh sản phẩm: mỗi ảnh một slide, ảnh đầu tải sớm, còn lại tải lười', async () => {
    const c = await mount();
    const imgs = Array.from(c.querySelectorAll<HTMLImageElement>('[aria-roledescription="slide"] img'));
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['https://cdn/a.jpg', 'https://cdn/b.jpg', 'https://cdn/c.jpg']);
    expect(imgs.map((i) => i.getAttribute('loading'))).toEqual(['eager', 'lazy', 'lazy']);
    expect(imgs[0]!.alt).toBe('Dầu gội bồ kết — ảnh 1');
  });

  it('dải ảnh nhỏ chọn ảnh: bấm ảnh 3 thì đánh dấu đang chọn và đếm 3/3; mũi tên sau bị ẩn ở ảnh cuối', async () => {
    const c = await mount();
    expect(c.textContent).toContain('1/3');
    expect(c.querySelector<HTMLButtonElement>('button[aria-label="Ảnh trước"]')!.disabled).toBe(true);
    click(c.querySelector('button[aria-label="Xem ảnh 3"]'));
    expect(c.querySelector('button[aria-label="Xem ảnh 3"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(c.querySelector('button[aria-label="Xem ảnh 1"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(c.textContent).toContain('3/3');
    expect(c.querySelector<HTMLButtonElement>('button[aria-label="Ảnh sau"]')!.disabled).toBe(true);
    click(c.querySelector('button[aria-label="Ảnh trước"]'));
    expect(c.textContent).toContain('2/3');
  });

  it('chỉ có một ảnh: không có mũi tên, dải ảnh nhỏ hay bộ đếm', async () => {
    api.product = { ...PRODUCT, images: [] };
    const c = await mount();
    expect(c.querySelectorAll('[aria-roledescription="slide"] img')).toHaveLength(1);
    expect(c.querySelector('button[aria-label="Ảnh sau"]')).toBeNull();
    expect(c.querySelector('ul[aria-label="Chọn ảnh"]')).toBeNull();
  });

  it('không có ảnh nào: hiện biểu tượng lá thay vì ảnh vỡ', async () => {
    api.product = { ...PRODUCT, images: [], thumbnail: null };
    const c = await mount();
    expect(c.querySelector('img')).toBeNull();
    expect(c.querySelector('svg')).not.toBeNull();
  });

  it('ảnh hỏng (404 từ host đối tác) được thay bằng biểu tượng lá, các ảnh khác vẫn xem được', async () => {
    const c = await mount();
    const first = c.querySelector<HTMLImageElement>('[aria-roledescription="slide"] img')!;
    const { act } = await import('react');
    act(() => {
      first.dispatchEvent(new Event('error'));
    });
    expect(c.querySelectorAll('[aria-roledescription="slide"] img')).toHaveLength(2);
  });

  it('mô tả HTML của đối tác vẽ thành đoạn và danh sách thật, không lộ thẻ thành chữ', async () => {
    const c = await mount();
    const section = c.querySelector('[data-pdp-block="description"]')!;
    // Mục mở sẵn: tiêu đề h3 thay dòng gập; mô tả ngắn không có nút Xem thêm.
    expect(section.querySelector('h3')!.textContent).toBe('Mô tả chi tiết');
    expect(section.querySelector('[data-testid="pdp-description-toggle"]')).toBeNull();
    expect(section.querySelector('[data-testid="pdp-description-body"]')!.hasAttribute('data-folded')).toBe(false);
    expect(section.textContent).toContain('Thành phần');
    expect(Array.from(section.querySelectorAll('ul li')).map((li) => li.textContent)).toEqual(['Bồ kết', 'Gừng']);
    expect(section.textContent).not.toMatch(/<\/?[a-z]+/i);
  });

  it('page renders SSR description text and ingredients even when story present', async () => {
    api.product = {
      ...PRODUCT,
      ingredients: [{ name: 'Bồ kết', percentage: '12%', benefit: 'Sạch dịu' }],
      storyConfig: {
        version: 1,
        enabled: true,
        scenes: [{ kind: 'hud_callouts', closing: 'An lành', points: [{ id: 'p1', xPct: 40, yPct: 40, label: 'Bồ kết', side: 'left' }] }],
      },
    };
    const c = await mount();
    expect(c.querySelector('[data-testid="product-story"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="pdp-story-open"]')).toBeNull();
    const section = c.querySelector('[data-pdp-block="description"]')!;
    expect(section.textContent).toContain('Bồ kết');
    expect(c.textContent).toContain('Sạch dịu');
  });

  it('dải câu chuyện: một bản duy nhất ở phần dưới, ngay sau dải Chi tiết sản phẩm (như Mini App); không nằm ở cột thông tin', async () => {
    api.product = {
      ...PRODUCT,
      ingredients: [{ name: 'Bồ kết', percentage: '12%', benefit: 'Sạch dịu' }],
      storyConfig: {
        version: 1,
        enabled: true,
        scenes: [{ kind: 'hud_callouts', closing: 'An lành', points: [{ id: 'p1', xPct: 40, yPct: 40, label: 'Bồ kết', side: 'left' }] }],
      },
    };
    const c = await mount();
    const all = c.querySelectorAll('[data-pdp-block="story"]');
    expect(all).toHaveLength(1);
    const story = all[0]!;
    expect(c.querySelector('[data-testid="pdp-info"]')!.contains(story)).toBe(false);
    const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(c.querySelector('[data-pdp-block="ingredients"]')!, story)).toBe(true);
    expect(after(c.querySelector('[data-pdp-block="description"]')!, story)).toBe(true);
    expect(c.querySelector('[data-pdp-group="details"]')!.contains(story)).toBe(false);
  });

  it('không có câu chuyện riêng đang bật: không có khối câu chuyện (kịch bản mẫu chỉ lặp Thành phần)', async () => {
    api.product = { ...PRODUCT, ingredients: [{ name: 'Bồ kết', percentage: '12%', benefit: 'Sạch dịu' }] };
    const c = await mount();
    expect(c.querySelector('[data-pdp-block="story"]')).toBeNull();
    expect(c.querySelector('[data-testid="product-story"]')).toBeNull();
  });

  it('truy cập: một h1, nút có tên, vùng chạm đủ 44px', async () => {
    const c = await mount();
    expect(headingProblems(c)).toEqual([]);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });
});

// R8: trang sản phẩm web có khối đánh giá (danh sách công khai và lối viết đánh giá) như Mini App.
describe('/san-pham/[slug] — khối đánh giá (R8)', () => {
  it('hiện số đánh giá, điểm trung bình và 2 đánh giá chọn sẵn; khách chưa đăng nhập không có nút "Viết đánh giá" (chỉ khách có lần mua đánh giá được)', async () => {
    const c = await mount();
    const section = c.querySelector('section#danh-gia')!;
    expect(section.getAttribute('data-pdp-block')).toBe('reviews');
    expect(section.querySelector('h2')?.textContent).toBe('Đánh giá (2)');
    expect(section.textContent).toContain('4,5');
    expect(section.textContent).toContain('Gội êm');
    expect(section.textContent).toContain('Thơm nhẹ');
    expect(section.querySelector('[data-testid="review-write"]')).toBeNull();
    expect(Array.from(section.querySelectorAll('a, button')).some((el) => el.textContent === 'Viết đánh giá')).toBe(false);
  });

  it('chưa có đánh giá nào: khối chỉ còn tiêu đề và một dòng, không hình minh hoạ, không nút', async () => {
    api.reviews = { ...REVIEWS, average: 0, count: 0, distribution: {}, items: [] };
    const c = await mount();
    const section = c.querySelector('[data-pdp-block="reviews"]')!;
    expect(section.querySelector('h2')!.textContent).toBe('Đánh giá');
    expect(section.querySelector('[data-testid="pdp-reviews-empty"]')!.textContent).toBe('Chưa có đánh giá');
    expect(section.querySelectorAll('button, a, img, svg')).toHaveLength(0);
  });

  it('nhiều đánh giá: tóm tắt + chip lọc + 2 đánh giá chọn sẵn + "Xem thêm đánh giá" mở danh sách đầy đủ; không còn khối "Đánh giá nhanh" riêng', async () => {
    api.reviews = { ...REVIEWS, count: 5 };
    const c = await mount();
    await flush();
    expect(c.querySelector('section[aria-label="Đánh giá nhanh"]')).toBeNull();
    expect(c.querySelectorAll('[data-testid="quick-review"]')).toHaveLength(0);
    const section = c.querySelector('[data-pdp-block="reviews"]')!;
    expect(section.querySelectorAll('[data-testid="review-picked"] li')).toHaveLength(2);
    expect(section.querySelector('[role="group"][aria-label="Lọc đánh giá"]')).not.toBeNull();
    click(section.querySelector('[data-testid="reviews-more"]'));
    await flush();
    expect(section.querySelector('[data-testid="reviews-more"]')).toBeNull();
    const chips = section.querySelector('[role="group"][aria-label="Lọc đánh giá"]')!;
    expect(chips).not.toBeNull();
    expect(document.activeElement).toBe(chips);
  });
});

describe('/san-pham/[slug] — SEO (BUYERWEB-16)', () => {
  it('nhúng JSON-LD Product đọc được: tên, giá VND, tồn kho, ảnh, đánh giá', async () => {
    const c = await mount();
    const script = c.querySelector('script[type="application/ld+json"]')!;
    const ld = JSON.parse(script.textContent ?? '');
    expect(ld['@type']).toBe('Product');
    expect(ld.name).toBe('Dầu gội bồ kết');
    expect(ld.url).toBe('https://tubutree.com/san-pham/dau-goi-bo-ket');
    expect(ld.image).toEqual(['https://cdn/a.jpg', 'https://cdn/b.jpg', 'https://cdn/c.jpg']);
    expect(ld.offers).toMatchObject({ priceCurrency: 'VND', price: 150000, availability: 'https://schema.org/InStock' });
    expect(ld.aggregateRating).toEqual({ '@type': 'AggregateRating', ratingValue: 4.5, reviewCount: 8, bestRating: 5, worstRating: 1 });
  });

  it('sản phẩm chỉ có đánh giá nhập từ sàn (appRating trống): trang vẫn có điểm nhưng JSON-LD không khai AggregateRating', async () => {
    api.product = { ...PRODUCT, ratingAvg: 5, reviewCount: 10, appRating: { average: 0, count: 0 } };
    const c = await mount();
    const ld = JSON.parse(c.querySelector('script[type="application/ld+json"]')!.textContent ?? '');
    expect(ld).not.toHaveProperty('aggregateRating');
  });

  it('JSON-LD không thể bị phá bằng tên sản phẩm chứa </script>', async () => {
    api.product = { ...PRODUCT, name: 'X</script><script>alert(1)</script>' };
    const c = await mount();
    expect(c.querySelectorAll('script[type="application/ld+json"]')).toHaveLength(2);
    expect(c.querySelectorAll('script:not([type])')).toHaveLength(0);
    expect(JSON.parse(c.querySelector('script[type="application/ld+json"]')!.textContent ?? '').name).toContain('</script>');
  });

  it('generateMetadata: canonical không kèm tham số, og:image tối đa 4 ảnh, twitter card lớn, mô tả sạch HTML', async () => {
    api.product = { ...PRODUCT, images: Array.from({ length: 6 }, (_, i) => `https://cdn/${i}.jpg`), shortDesc: '<b>Sạch</b> dịu nhẹ' };
    const m = await generateMetadata({ params: Promise.resolve({ slug: 'dau-goi-bo-ket' }) });
    expect(m.alternates?.canonical).toBe('/san-pham/dau-goi-bo-ket');
    expect(m.description).toBe('Sạch dịu nhẹ. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
    const og = m.openGraph as { images: string[]; url: string; siteName: string };
    expect(og.images).toHaveLength(4);
    expect(og.images[0]).toBe('https://cdn/a.jpg');
    expect(m.title).toBe('Dầu gội bồ kết — Xanh Việt chính hãng');
    expect(og.url).toBe('/san-pham/dau-goi-bo-ket');
    expect(og.siteName).toBe('Tubu Tree');
    expect((m.twitter as { card: string }).card).toBe('summary_large_image');
  });

  it('robots: còn phân loại bán được thì lập chỉ mục (không khai robots); hết phân loại thì noindex,follow và canonical vẫn là đường dẫn trơn', async () => {
    api.product = PRODUCT;
    expect((await generateMetadata({ params: Promise.resolve({ slug: 'x' }) })).robots).toBeUndefined();
    api.product = { ...PRODUCT, variations: [] };
    const m = await generateMetadata({ params: Promise.resolve({ slug: 'dau-goi-bo-ket' }) });
    expect(m.robots).toEqual({ index: false, follow: true });
    expect(m.alternates?.canonical).toBe('/san-pham/dau-goi-bo-ket');
  });

  it('không có ảnh: og:image và twitter dùng ảnh mặc định của site (thẻ chia sẻ không trống)', async () => {
    api.product = { ...PRODUCT, images: [], thumbnail: null };
    const m = await generateMetadata({ params: Promise.resolve({ slug: 'x' }) });
    expect((m.openGraph as { images: { url: string }[] }).images).toEqual([expect.objectContaining({ url: '/opengraph-image.png' })]);
    expect((m.twitter as { card: string; images: string[] }).card).toBe('summary_large_image');
    expect((m.twitter as { images: string[] }).images).toEqual(['/opengraph-image.png']);
  });

  it('nhãn Tubu Tree không lặp trong <title>; thiếu mô tả thì dựng từ tên + nhãn (luôn có meta description)', async () => {
    api.product = { ...PRODUCT, brand: 'Tubu Tree', name: 'Xịt tràm cho bé Pineboo 150ml', shortDesc: '', description: '' };
    const m = await generateMetadata({ params: Promise.resolve({ slug: 'x' }) });
    expect(m.title).toBe('Xịt tràm cho bé Pineboo 150ml chính hãng');
    expect((m.openGraph as { title: string }).title).toBe('Xịt tràm cho bé Pineboo 150ml chính hãng — Tubu Tree');
    expect(m.description).toBe('Xịt tràm cho bé Pineboo 150ml — sản phẩm thiên nhiên. Hàng chính hãng tại Tubu Tree, giao nhanh toàn quốc.');
  });

  it('có BreadcrumbList JSON-LD khớp vệt breadcrumb hiển thị (Trang chủ › nhãn › sản phẩm), URL tuyệt đối', async () => {
    api.product = PRODUCT;
    const c = await mount();
    const lds = Array.from(c.querySelectorAll('script[type="application/ld+json"]')).map((s) => JSON.parse(s.textContent!));
    const crumbs = lds.find((d) => d['@type'] === 'BreadcrumbList');
    expect(crumbs.itemListElement.map((i: { name: string }) => i.name)).toEqual(['Trang chủ', PRODUCT.brand, PRODUCT.name]);
    expect(crumbs.itemListElement.every((i: { item: string }) => i.item.startsWith('https://'))).toBe(true);
  });

  it('sản phẩm không tồn tại: tiêu đề "Không tìm thấy", không canonical', async () => {
    api.product = null;
    const m = await generateMetadata({ params: Promise.resolve({ slug: 'x' }) });
    expect(m.title).toContain('Không tìm thấy');
    expect(m.alternates).toBeUndefined();
  });
});

describe('/san-pham/[slug] — ai giao hàng (R2-MERCHANT-7, R2-BUYERWEB-10)', () => {
  it('hàng gian hàng tự giao: tên gian hàng hiện tại, phí giao riêng, ngưỡng miễn phí và giới hạn thanh toán', async () => {
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'MERCHANT', name: 'Gốm Minh An', shippingFee: 30000, freeShipFrom: 500000 } };
    const c = await mount();
    const line = c.querySelector('[data-testid="pdp-fulfiller"]')!;
    expect(line.textContent).toContain('Do Gốm Minh An giao');
    expect(line.textContent).toContain('phí vận chuyển 30.000');
    expect(line.textContent).toContain('miễn phí từ 500.000');
    expect(line.textContent).toContain('COD hoặc Ví Tubu');
    expect(line.textContent).toContain('không nhận chuyển khoản');
  });

  it('API chưa trả fulfiller: vẫn báo hàng đối tác tự giao, phí giao riêng', async () => {
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT' };
    const c = await mount();
    const line = c.querySelector('[data-testid="pdp-fulfiller"]')!;
    expect(line.textContent).toContain('Gian hàng đối tác tự giao');
    expect(line.textContent).toContain('phí vận chuyển riêng');
  });

  it('hàng Tubu giao: ghi Tubu Tree giao, không có giới hạn thanh toán', async () => {
    api.product = { ...PRODUCT, fulfilment: 'TUBU', fulfiller: { kind: 'TUBU', name: 'Tubu Tree', shippingFee: null, freeShipFrom: null } };
    const c = await mount();
    const line = c.querySelector('[data-testid="pdp-fulfiller"]')!;
    expect(line.textContent).toContain('Tubu Tree giao');
    expect(line.textContent).not.toContain('COD');
  });

  it('sản phẩm cũ không có thông tin giao: không hiện dòng', async () => {
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-fulfiller"]')).toBeNull();
  });
});

describe('/san-pham/[slug] — dòng "Vận chuyển ›" ngắn, lưu ý dài nằm ngoài nút', () => {
  const asButton = (el: Element | null) => el?.closest('[role="button"]') ?? null;

  it('hàng Tubu giao hộ đối tác: dòng bấm được chứa ai giao, lời báo giá lẻ là chữ thường dưới dòng', async () => {
    api.product = { ...PRODUCT, fulfilment: 'TUBU', partnerOwned: true, fulfiller: { kind: 'TUBU', name: 'Tubu Tree', shippingFee: null, freeShipFrom: null } };
    const c = await mount();
    const row = asButton(c.querySelector('[data-testid="pdp-fulfiller"]'))!;
    expect(row).not.toBeNull();
    expect(row.textContent).not.toContain('không dùng Điểm Xanh');
    expect(asButton(c.querySelector('[data-testid="pdp-partner-note"]'))).toBeNull();
  });

  it('hàng gian hàng tự giao: dòng chỉ để đọc (không nút, không "›"), không có Cam kết Tubu để cuộn tới', async () => {
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'MERCHANT', name: 'Gốm Minh An', shippingFee: 30000, freeShipFrom: null } };
    const c = await mount();
    expect(asButton(c.querySelector('[data-testid="pdp-fulfiller"]'))).toBeNull();
    expect(asButton(c.querySelector('[data-testid="pdp-partner-note"]'))).toBeNull();
  });

  it('gian hàng tạm nghỉ: thông báo role=status không nằm trong nút nào, và không còn dòng Vận chuyển rỗng', async () => {
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Gốm Minh An', shippingFee: null, freeShipFrom: null } };
    const c = await mount();
    const note = c.querySelector('[data-testid="pdp-unavailable"]')!;
    expect(note.getAttribute('role')).toBe('status');
    expect(asButton(note)).toBeNull();
    expect(Array.from(c.querySelectorAll('[role="button"]')).some((b) => b.textContent?.startsWith('Vận chuyển'))).toBe(false);
  });

  it('ghi chú vận chuyển nằm trong khối shipping ngay dưới dòng Ưu đãi/Vận chuyển, sau khối phân loại; không xếp lại bằng order', async () => {
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Gốm Minh An', shippingFee: null, freeShipFrom: null } };
    const c = await mount();
    const notes = c.querySelector('[data-section="pdp-notes"]')!;
    expect(c.querySelector('[data-pdp-block="shipping"]')!.contains(notes)).toBe(true);
    expect(notes.className).not.toContain('tubu-pdp-order');
    expect(c.querySelector('[data-pdp-block="variations"]')!.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('/san-pham/[slug] — gian hàng tạm nghỉ hoặc đã ngừng bán (R3-MERCHANT-3)', () => {
  it('gian hàng tạm nghỉ: báo rõ chưa nhận đơn, không còn dòng phí giao/thanh toán', async () => {
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Gốm Minh An', shippingFee: null, freeShipFrom: null } };
    const c = await mount();
    const note = c.querySelector('[data-testid="pdp-unavailable"]')!;
    expect(note.textContent).toContain('Gốm Minh An đang tạm nghỉ, chưa nhận đơn');
    expect(c.querySelector('[data-testid="pdp-fulfiller"]')).toBeNull();
  });

  it('gian hàng đã ngừng bán: nói đã ngừng bán', async () => {
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_CLOSED', name: 'Nến Shop B', shippingFee: null, freeShipFrom: null } };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-unavailable"]')!.textContent).toContain('Nến Shop B đã ngừng bán trên Tubu Tree');
  });

  it('gian hàng nhận đơn bình thường: không có thông báo', async () => {
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'MERCHANT', name: 'Gốm Minh An', shippingFee: 30000, freeShipFrom: null } };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-unavailable"]')).toBeNull();
  });
});

describe('/san-pham/[slug] — giá Giờ vàng khớp giỏ và đơn (R4-BUYER-4)', () => {
  const FLASH = {
    itemId: 'f1', variationId: 'v1', productSlug: 'dau-goi-bo-ket', flashPrice: 120000, retailPrice: 200000,
    salePrice: 150000, soldCount: 1, quota: 10, endAt: '2099-10-14T16:00:00.000Z',
  };

  it('không có đợt Giờ vàng: giá đang bán như cũ, không nhãn', async () => {
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-price"]')!.textContent).toBe('150.000đ');
    expect(c.querySelector('[data-testid="pdp-flash-badge"]')).toBeNull();
  });

  it('có đợt Giờ vàng: thanh Giờ vàng dưới ảnh có giá Giờ vàng, giá đang bán gạch ngang và -20%; giá lớn đầu trang không lặp lại', async () => {
    api.flash = [FLASH];
    const c = await mount();
    const bar = c.querySelector('[data-testid="flash-price-bar"]')!;
    expect(bar.textContent).toContain('120.000đ');
    expect(bar.textContent).toContain('150.000đ');
    expect(bar.textContent).toContain('-20%');
    expect(bar.querySelector('[role="timer"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="pdp-price"]')).toBeNull();
    expect(c.querySelector('[data-testid="pdp-flash-badge"]')).toBeNull();
  });
});

describe('/san-pham/[slug] — hàng của gian hàng đối tác không dùng Điểm Xanh (R4-BUYER-3)', () => {
  it('Tubu giao hộ hàng của gian hàng đối tác: vẫn ghi Tubu Tree giao và nói rõ giá lẻ, không dùng Điểm Xanh', async () => {
    api.product = { ...PRODUCT, fulfilment: 'TUBU', partnerOwned: true, fulfiller: { kind: 'TUBU', name: 'Tubu Tree', shippingFee: null, freeShipFrom: null } };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-fulfiller"]')!.textContent).toContain('Tubu Tree giao hàng');
    expect(c.querySelector('[data-testid="pdp-partner-note"]')!.textContent).toBe('Hàng của gian hàng đối tác: chỉ bán theo giá lẻ, không dùng Điểm Xanh.');
  });

  it('hàng của gian hàng tự giao: có lời báo không dùng Điểm Xanh', async () => {
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'MERCHANT', name: 'Gốm Minh An', shippingFee: 30000, freeShipFrom: null } };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-partner-note"]')!.textContent).toContain('không dùng Điểm Xanh');
  });

  it('chương trình Đặt định kỳ của gian khu đang mở: nút Định kỳ hiện nên lời báo không còn nói "chỉ bán theo giá lẻ"', async () => {
    api.config = { freeshipThreshold: 199000, subscribeDiscountPct: 0.12, subscribePrograms: { food: { pct: 0.05, weeks: [1, 2] } } };
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', subscribeProgram: 'food', fulfiller: { kind: 'MERCHANT', name: 'Chợ Deli', shippingFee: 25000, freeShipFrom: null } };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-buy-modes"] [data-mode="subscribe"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="pdp-partner-note"]')!.textContent).toBe('Hàng của gian hàng đối tác không dùng Điểm Xanh.');
  });

  it('chương trình vừa bật hoặc vừa tắt khi HTML còn trong đệm: lời báo theo cùng cấu hình tươi với nút Định kỳ', async () => {
    const off = { freeshipThreshold: 199000, subscribeDiscountPct: 0.12 };
    const on = { ...off, subscribePrograms: { food: { pct: 0.05, weeks: [1, 2] } } };
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', subscribeProgram: 'food', fulfiller: { kind: 'MERCHANT', name: 'Chợ Deli', shippingFee: 25000, freeShipFrom: null } };
    for (const [html, fresh, open] of [[off, on, true], [on, off, false]] as const) {
      api.config = html;
      api.clientConfig = fresh;
      const c = await mount();
      await flush();
      expect(c.querySelector('[data-testid="pdp-buy-modes"] [data-mode="subscribe"]') !== null).toBe(open);
      expect(c.querySelector('[data-testid="pdp-partner-note"]')!.textContent!.includes('chỉ bán theo giá lẻ')).toBe(!open);
    }
  });

  it('hàng Tubu: không có lời báo; gian hàng tạm nghỉ: chỉ có thông báo tạm nghỉ', async () => {
    api.product = { ...PRODUCT, fulfilment: 'TUBU', fulfiller: { kind: 'TUBU', name: 'Tubu Tree', shippingFee: null, freeShipFrom: null } };
    expect((await mount()).querySelector('[data-testid="pdp-partner-note"]')).toBeNull();
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Gốm Minh An', shippingFee: null, freeShipFrom: null } };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-partner-note"]')).toBeNull();
    expect(c.querySelector('[data-testid="pdp-unavailable"]')).not.toBeNull();
  });
});

describe('/san-pham/[slug] — đủ chức năng như Mini App', () => {
  const card = (n: number) => ({ id: `r${n}`, slug: `sp-${n}`, brand: 'Xanh Việt', name: `Gợi ý ${n}`, thumbnail: null, basePrice: 90000, salePrice: null, isFeatured: false, inStock: true });
  const buttons = (c: HTMLElement) => Array.from(c.querySelectorAll('button')).map((b) => b.textContent);

  it('có tim yêu thích cạnh nút chia sẻ, sao đánh giá và số đã bán', async () => {
    api.product = { ...PRODUCT, sold: 1250 };
    const c = await mount();
    expect(c.querySelector('button[aria-label="Thêm yêu thích"]')).not.toBeNull();
    expect(c.querySelector('[data-testid="pdp-rating"]')!.textContent).toContain('4,5 · 8 đánh giá');
    expect(c.textContent).toContain('Đã bán 1,2k+');
  });

  it('hàng Tubu: có nút "Định kỳ" trong dải chọn cách mua (bấm thì có dòng Đặt định kỳ) và Mở nhóm mua chung', async () => {
    api.product = { ...PRODUCT, fulfilment: 'TUBU', fulfiller: { kind: 'TUBU', name: 'Tubu Tree', shippingFee: null, freeShipFrom: null } };
    const c = await mount();
    await flush();
    expect(buttons(c).some((t) => /Mở nhóm mua chung/.test(t ?? ''))).toBe(true);
    expect(buttons(c).some((t) => /Đặt định kỳ/.test(t ?? ''))).toBe(false);
    pickMode(c, 'subscribe');
    expect(buttons(c).some((t) => /Đặt định kỳ/.test(t ?? ''))).toBe(true);
  });

  it('hàng gian hàng tự giao hoặc hàng đối tác: không có freeship, đặt định kỳ, mua chung', async () => {
    for (const over of [
      { fulfilment: 'MERCHANT', fulfiller: { kind: 'MERCHANT', name: 'Gốm', shippingFee: 30000, freeShipFrom: null } },
      { fulfilment: 'TUBU', partnerOwned: true, fulfiller: { kind: 'TUBU', name: 'Tubu Tree', shippingFee: null, freeShipFrom: null } },
    ]) {
      api.product = { ...PRODUCT, ...over };
      const c = await mount();
      await flush();
      expect(buttons(c).some((t) => /Mở nhóm mua chung|Đặt định kỳ/.test(t ?? ''))).toBe(false);
      expect(c.querySelector('button[data-mode="subscribe"]')).toBeNull();
      if (over.fulfilment === 'MERCHANT') expect(c.querySelector('[data-testid="pdp-freeship"]')).toBeNull();
    }
  });

  it('có mô tả mở sẵn, mục Thành phần gập ở cuối thẻ Chi tiết và dải cam kết; không còn danh sách "Cam kết Tubu" lặp dải cam kết; không có thành phần thì không có mục Thành phần', async () => {
    api.product = { ...PRODUCT, ingredients: [{ name: 'Bồ kết', percentage: '30%' }] };
    const c = await mount();
    const h2 = Array.from(c.querySelectorAll('h2')).map((h) => h.textContent);
    expect(h2).toContain('Chi tiết sản phẩm');
    expect(h2).not.toContain('Cam kết Tubu');
    const details = c.querySelector('[data-pdp-group="details"]')!;
    // Chỉ Thành phần còn là dòng gập; Mô tả mở sẵn (mô tả ngắn nên không có nút Xem thêm).
    expect(Array.from(details.querySelectorAll('[aria-expanded]')).map((b) => b.querySelector('.tubu-pdp-detail-title')!.textContent)).toEqual(['Thành phần']);
    const description = details.querySelector('[data-pdp-block="description"]')!;
    expect(description.querySelector('h3')!.textContent).toBe('Mô tả chi tiết');
    expect(details.querySelector('[data-pdp-block="ingredients"]')!.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    const promises = c.querySelector('[data-pdp-block="promises"]')!;
    expect(promises.querySelector('[data-testid="product-trust-strip"]')).not.toBeNull();
    // Khối cam kết không thêm lối chính sách vận chuyển riêng (w47-01): lối đó ở dòng "Vận chuyển ›".
    expect(promises.querySelectorAll('a[href="/chinh-sach/van-chuyen"]')).toHaveLength(0);
    api.product = PRODUCT;
    const c2 = await mount();
    expect(c2.querySelector('[data-pdp-block="ingredients"]')).toBeNull();
  });

  it('dải Khách thường mua cùng (ở khối mua kèm) và Cùng thương hiệu (cuối trang) lấy từ server (ISR), trỏ tới trang sản phẩm', async () => {
    api.related = [card(1)];
    api.together = [card(2), card(3), card(4)];
    const c = await mount();
    await flush();
    const h2 = Array.from(c.querySelectorAll('h2')).map((h) => h.textContent);
    expect(h2).toEqual(expect.arrayContaining(['Cùng thương hiệu']));
    const addons = c.querySelector('[data-pdp-block="addons"]')!;
    expect(addons.textContent).toMatch(/Khách thường mua cùng|Thường được mua cùng/);
    expect(c.querySelector('[data-pdp-block="suggestions"]')!.textContent).not.toContain('Khách thường mua cùng');
    expect(h2).not.toContain('Cùng nhà Xanh Việt');
    expect(c.querySelector('[aria-label="Cùng thương hiệu Xanh Việt"]')).not.toBeNull();
    expect(Array.from(c.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual(expect.arrayContaining(['/san-pham/sp-1', '/san-pham/sp-2']));
  });

  it('server lỗi lấy gợi ý: trang vẫn dựng đủ nội dung chính, dải gợi ý ẩn', async () => {
    api.serverFails = true;
    const c = await mount();
    await flush();
    expect(c.querySelector('h1')!.textContent).toBe('Dầu gội bồ kết');
    expect(Array.from(c.querySelectorAll('h2')).map((h) => h.textContent)).not.toContain('Khách thường mua cùng');
  });
});

describe('/san-pham/[slug] — bố cục máy tính và khối mới (P8)', () => {
  const FLASH = { itemId: 'f1', variationId: 'v1', productSlug: 'dau-goi-bo-ket', flashPrice: 120000, retailPrice: 200000, salePrice: 150000, soldCount: 1, quota: 10, endAt: '2099-10-14T16:00:00.000Z' };

  it('ảnh và thông tin nằm trong một thẻ (PdpLayout): ô ảnh (cả ảnh lẫn thanh Giờ vàng) dính từ lg, cột thông tin không dính và không tự cuộn riêng', async () => {
    const c = await mount();
    const card = c.querySelector('[data-testid="pdp-card"]')!;
    const info = card.querySelector('[data-testid="pdp-info"]')!;
    expect(info).not.toBeNull();
    expect(card.querySelector('[aria-roledescription="carousel"]')).not.toBeNull();
    expect(card.className).toContain('lg:grid-cols-[440px_minmax(0,1fr)]');
    const cell = card.querySelector('[data-testid="pdp-gallery-cell"]')!;
    expect(cell.contains(card.querySelector('[aria-roledescription="carousel"]'))).toBe(true);
    expect(cell.contains(info)).toBe(false);
    expect(cell.className).toContain('lg:[@media(min-height:48rem)]:sticky');
    expect(cell.className).toContain('lg:self-start');
    const stickyTokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/).filter((t) => /(^|:)sticky$/.test(t));
    expect(Array.from(info.querySelectorAll('*')).flatMap(stickyTokens)).toEqual([]);
    expect(stickyTokens(info)).toEqual([]);
    expect(c.innerHTML).not.toMatch(/overflow-y-auto/);
  });

  it('từ lg phần dưới là lưới hai cột xếp dày: Đánh giá | So sánh; dải Chi tiết sản phẩm, câu chuyện, mua kèm, cam kết và dải gợi ý chiếm cả hàng', async () => {
    api.product = { ...PRODUCT, ingredients: [{ name: 'Bồ kết', percentage: null, benefit: null }] };
    api.compare = COMPARE;
    api.related = [{ id: 'r1', slug: 'sp-1', brand: 'Xanh Việt', name: 'Gợi ý 1', thumbnail: null, basePrice: 90000, salePrice: null, isFeatured: false, inStock: true }];
    const c = await mount();
    await flush();
    const grid = c.querySelector('[data-testid="pdp-below-cols"]')!;
    expect(grid.className).toContain('lg:grid-cols-2');
    expect(grid.className).toContain('lg:grid-flow-row-dense');
    const cell = (block: string) => c.querySelector(`[data-pdp-block="${block}"]`)!.closest('[data-testid="pdp-below-cols"] > *')!;
    const spans = (block: string) => cell(block).className.split(' ').includes('lg:col-span-2');
    // Thành phần và Mô tả là dòng gập trong cùng một dải Chi tiết sản phẩm (một ô cả hàng).
    expect(cell('ingredients')).toBe(cell('description'));
    expect(spans('ingredients')).toBe(true);
    expect(spans('reviews')).toBe(false);
    expect(spans('compare')).toBe(false);
    expect(spans('promises')).toBe(true);
    expect(spans('suggestions')).toBe(true);
    // Mọi ô lưới là con trực tiếp của lưới (không có cột bọc), nên thứ tự HTML vẫn là PDP_BLOCK_ORDER.
    expect(Array.from(grid.children).every((el) => el.className.includes('min-w-0'))).toBe(true);
    expect(c.innerHTML).not.toMatch(/overflow-y-auto/);
  });

  it('lg: thiếu một trong hai ô của cặp thì ô còn lại chiếm cả hàng (không để nửa hàng trống)', async () => {
    const c = await mount();
    await flush();
    const cell = (block: string) => c.querySelector(`[data-pdp-block="${block}"]`)!.closest('[data-testid="pdp-below-cols"] > *')!;
    expect(c.querySelector('[data-pdp-block="ingredients"]')).toBeNull();
    expect(c.querySelector('[data-pdp-block="compare"]')).toBeNull();
    expect(cell('description').className).toContain('lg:col-span-2');
    expect(cell('reviews').className).toContain('lg:col-span-2');
  });

  it('thanh Giờ vàng nằm ngay dưới ảnh, trước khối thông tin', async () => {
    api.flash = [FLASH];
    const c = await mount();
    const bar = c.querySelector('[data-testid="flash-price-bar"]')!;
    const gallery = c.querySelector('[aria-roledescription="carousel"]')!;
    const info = c.querySelector('[data-testid="pdp-info"]')!;
    expect(gallery.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar.compareDocumentPosition(info) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('một dòng "Vận chuyển ›" gom giao hàng và freeship; hàng Tubu ghi Tubu Tree giao hàng', async () => {
    api.product = { ...PRODUCT, fulfiller: { kind: 'TUBU' }, fulfilment: 'TUBU' };
    const c = await mount();
    const row = Array.from(c.querySelectorAll<HTMLElement>('[role="button"]')).find((b) => b.textContent?.startsWith('Vận chuyển'))!;
    expect(row).toBeDefined();
    expect(row.querySelector('[data-testid="pdp-fulfiller"]')!.textContent).toContain('Tubu Tree giao hàng');
    expect(row.querySelector('svg')).not.toBeNull();
  });

  it('thứ tự khối theo PDP_BLOCK_ORDER (chung với Mini App; Mô tả trước Thành phần trong thẻ Chi tiết), mỗi gốc khối có data-pdp-block, đủ mọi khối khi có dữ liệu', async () => {
    api.auth = { status: 'authenticated', initialized: true, sessionUnavailable: false, user: { id: 'u1', fullName: 'Lan An' } };
    api.purchased = [PURCHASED];
    api.product = {
      ...PRODUCT,
      fulfiller: { kind: 'TUBU' },
      fulfilment: 'TUBU',
      ingredients: [{ name: 'Bồ kết', percentage: null, benefit: null }],
      description: `${PRODUCT.description}<p>Bảo quản: nơi khô ráo, thoáng mát.</p>`,
      storyConfig: { version: 1, enabled: true, scenes: [{ kind: 'hud_callouts', closing: 'An lành', points: [{ id: 'p1', xPct: 40, yPct: 40, label: 'Bồ kết', side: 'left' }] }] },
    };
    api.bundles = BUNDLES_FOR_ORDER;
    api.compare = COMPARE;
    api.questions = {
      enabled: true,
      total: 1,
      items: [{ id: 'hd-1', title: 'Dùng cho bé được không?', body: 'Nội dung', createdAt: '2026-11-20T03:00:00.000Z', answerCount: 1, answer: { body: 'Được ạ.', badge: null, createdAt: '2026-11-20T04:00:00.000Z' } }],
    };
    api.related = [{ id: 'r1', slug: 'sp-1', brand: 'Xanh Việt', name: 'Gợi ý 1', thumbnail: null, basePrice: 90000, salePrice: null, isFeatured: false, inStock: true }];
    api.refillPairs = { p1: REFILL_PAIR };
    const c = await mount();
    await flush(8);
    const blocks = Array.from(c.querySelectorAll('[data-pdp-block]')).map((el) => el.getAttribute('data-pdp-block'));
    expect(blocks).toEqual([...PDP_BLOCK_ORDER]);
    expect(blocks).not.toContain('origin');
  });

  it('chai đã ghép gói Refill: link sang trang mọi gói Refill có ngay khi dựng (chưa chọn chế độ, cho SEO), chỉ hiện từ md; chọn "Túi Refill" thì thẻ nằm trước link; chai chưa ghép thì không có', async () => {
    api.refillPairs = { p1: REFILL_PAIR };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-refill"]')).toBeNull();
    expect(c.querySelector('a[data-testid="pdp-refill-landing"]')?.getAttribute('href')).toBe('/tiet-kiem-refill');
    pickMode(c, 'refill');
    const card = c.querySelector('[data-testid="pdp-refill"]');
    const a = c.querySelector<HTMLAnchorElement>('a[data-testid="pdp-refill-landing"]');
    expect(card).not.toBeNull();
    expect(c.querySelectorAll('a[data-testid="pdp-refill-landing"]')).toHaveLength(1);
    expect(a?.getAttribute('href')).toBe('/tiet-kiem-refill');
    expect(a?.textContent).toBe('Tiết kiệm với Refill · Túi, can Refill rẻ hơn mua chai mới');
    expect(a!.className.split(/\s+/)).toEqual(expect.arrayContaining(['hidden', 'md:inline-flex', 'min-h-11']));
    expect(card!.compareDocumentPosition(a!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    mounted.forEach((m) => m.unmount());
    mounted = [];
    api.refillPairs = {};
    const c2 = await mount();
    expect(c2.querySelector('button[data-mode="refill"]')).toBeNull();
    expect(c2.querySelector('[data-testid="pdp-refill-landing"]')).toBeNull();
  });

  it('khối không có dữ liệu thì không có phần tử (không dải trống): vẫn đúng thứ tự cho các khối còn lại', async () => {
    const c = await mount();
    await flush();
    const blocks = Array.from(c.querySelectorAll('[data-pdp-block]')).map((el) => el.getAttribute('data-pdp-block'));
    expect(blocks).toEqual(PDP_BLOCK_ORDER.filter((b) => blocks.includes(b)));
    for (const absent of ['rebuy', 'ingredients', 'story', 'addons', 'compare'] as const) expect(blocks).not.toContain(absent);
  });

  it('Giờ vàng: "Đã bán" dời lên dòng đánh giá (dòng giá trống); hết Giờ vàng thì về dòng giá', async () => {
    api.product = { ...PRODUCT, sold: 12 };
    api.flash = [FLASH];
    const c = await mount();
    const sold = () => Array.from(c.querySelectorAll('span')).filter((s) => s.textContent === 'Đã bán 12');
    expect(sold()).toHaveLength(1);
    expect(sold()[0]!.parentElement).toBe(c.querySelector('[data-testid="pdp-rating"]')!.parentElement);
    mounted.forEach((m) => m.unmount());
    mounted = [];
    api.flash = [];
    const c2 = await mount();
    const sold2 = Array.from(c2.querySelectorAll('span')).filter((s) => s.textContent === 'Đã bán 12');
    expect(sold2).toHaveLength(1);
    expect(sold2[0]!.parentElement).not.toBe(c2.querySelector('[data-testid="pdp-rating"]')!.parentElement);
  });

  it('khối mua đứng ngay sau thông tin chính, dải chọn cách mua nằm trong khối mua ngay dưới hai nút mua của máy tính, rồi Vận chuyển và chứng nhận (nút mua nằm trong 1280×800); cột thông tin không xếp lại bằng order', async () => {
    api.product = { ...PRODUCT, fulfiller: { kind: 'TUBU' }, fulfilment: 'TUBU' };
    const c = await mount();
    const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const add = c.querySelector('[data-testid="add-to-cart"]')!;
    const certs = c.querySelector('[data-testid="pdp-certs"]')!;
    const subscribe = c.querySelector('[data-testid="pdp-buy-modes"]')!;
    expect(subscribe).not.toBeNull();
    expect(after(c.querySelector('[data-pdp-block="main"]')!, add)).toBe(true);
    expect(add.contains(subscribe)).toBe(true);
    expect(after(add.querySelector('[data-testid="add-to-cart-actions"]')!, subscribe)).toBe(true);
    expect(after(subscribe, c.querySelector('[data-pdp-block="shipping"]')!)).toBe(true);
    expect(after(add, certs)).toBe(true);
    // Khung khối phân loại là khối thường (không `contents`): chip và Số lượng ở đúng chỗ HTML, lớp order bên trong AddToCart hết tác dụng.
    expect(add.parentElement!.getAttribute('data-pdp-block')).toBe('variations');
    expect(add.parentElement!.className).not.toContain('contents');
    const info = c.querySelector('[data-testid="pdp-info"]')!;
    expect(info.querySelector('[class*="tubu-pdp-order-"]')).toBeNull();
  });

  it('"Định kỳ" và "Đặt định kỳ" nêu đúng số % máy chủ cấu hình (0.12 → 12%)', async () => {
    api.product = { ...PRODUCT, fulfiller: { kind: 'TUBU' }, fulfilment: 'TUBU' };
    const c = await mount();
    expect(c.querySelector('button[data-mode="subscribe"]')!.getAttribute('aria-label')).toBe('Định kỳ, Tiết kiệm 12%');
    pickMode(c, 'subscribe');
    const subscribe = Array.from(c.querySelectorAll('button')).find((b) => b.textContent?.includes('Đặt định kỳ'))!;
    expect(subscribe.textContent).toBe('Đặt định kỳ — tiết kiệm 12%');
  });

  it('khách đã mua món này: dòng "Mua lại" nằm trên hai nút mua của máy tính, dải chọn cách mua nằm dưới; giữa hai khối không có gì khác', async () => {
    api.auth = { status: 'authenticated', initialized: true, sessionUnavailable: false, user: { id: 'u1', fullName: 'Lan An' } };
    api.purchased = [PURCHASED];
    api.product = { ...PRODUCT, fulfiller: { kind: 'TUBU' }, fulfilment: 'TUBU' };
    const c = await mount();
    await flush(6);
    const rebuy = c.querySelector('[data-pdp-block="rebuy"]')!;
    const subscribe = c.querySelector('[data-pdp-block="modes"]')!;
    expect(rebuy.textContent).toContain('Bạn đã mua ngày 05/10');
    const actions = c.querySelector('[data-testid="add-to-cart-actions"]')!;
    expect(rebuy.parentElement!.nextElementSibling).toBe(actions);
    expect(actions.nextElementSibling).toBe(subscribe.parentElement);
  });

  describe('Combo ưu đãi và Mua kèm giá tốt (P15)', () => {
    const FUTURE = new Date(Date.now() + 86_400_000).toISOString();
    const cardOf = (id: string) => ({ id, slug: `sp-${id}`, brand: 'Tubu', name: `Sản phẩm ${id}`, thumbnail: null, basePrice: 100_000, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}` });
    const itemOf = (id: string, addonPrice: number | null = null) => ({ productId: id, variationId: `v-${id}`, maxQty: 1, addonPrice, inStock: true, product: cardOf(id) });
    const BUNDLES = {
      combos: [{ id: 'c1', kind: 'BUNDLE_PCT', title: 'Combo gội xả', pct: 10, endAt: FUTURE, anchorProductId: null, items: [itemOf('a'), itemOf('b')] }],
      addons: [{ id: 'a1', kind: 'ADDON', title: 'Kèm', pct: null, endAt: FUTURE, anchorProductId: 'p1', items: [itemOf('x', 60_000)] }],
    };

    it('chưa có bộ nào: không có khối giữ chỗ', async () => {
      const c = await mount();
      expect(c.querySelector('[data-testid="pdp-bundle-slots"]')).toBeNull();
    });

    it('có bộ từ máy chủ: khối nằm ngay trong HTML dựng sẵn (không chờ trình duyệt tải thêm, nên không xê dịch trang)', async () => {
      api.bundles = BUNDLES;
      const html = await import('react-dom/server').then(async ({ renderToString }) => {
        const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
        const ui = await ProductPage({ params: Promise.resolve({ slug: 'dau-goi-bo-ket' }) });
        return renderToString(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
      });
      expect(html).toContain('data-testid="pdp-combos"');
      expect(html).toContain('Combo gội xả');
      expect(html).toContain('data-testid="pdp-addons"');
      expect(html).toContain('Chỉ khi mua cùng Dầu gội bồ kết');
    });

    it('có combo thật: là khối mua kèm duy nhất, ở phần dưới sau Mô tả và trước Đánh giá; không có thêm bộ gợi ý hay dải mua cùng', async () => {
      api.bundles = BUNDLES;
      api.together = [1, 2, 3, 4].map((n) => ({ id: `t${n}`, slug: `sp-t${n}`, brand: 'Tubu', name: `Mua cùng ${n}`, thumbnail: null, basePrice: 50_000, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-t${n}` }));
      api.product = { ...PRODUCT, fulfiller: { kind: 'TUBU' }, fulfilment: 'TUBU' };
      const c = await mount();
      await flush();
      const addons = c.querySelectorAll('[data-pdp-block="addons"]');
      expect(addons).toHaveLength(1);
      expect(addons[0]!.querySelector('[data-testid="pdp-bundle-slots"]')).not.toBeNull();
      expect(c.querySelector('[data-testid="pdp-info"]')!.contains(addons[0]!)).toBe(false);
      expect(c.querySelector('[data-testid="fbt"]')).toBeNull();
      expect(c.textContent).not.toContain('Khách thường mua cùng');
      const after = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(after(c.querySelector('[data-pdp-block="description"]')!, addons[0]!)).toBe(true);
      expect(after(addons[0]!, c.querySelector('[data-pdp-block="reviews"]')!)).toBe(true);
    });

    it('không có bộ và không có dải mua cùng: không có khối mua kèm (không dải rỗng)', async () => {
      const c = await mount();
      await flush();
      expect(c.querySelector('[data-pdp-block="addons"]')).toBeNull();
      expect(c.querySelector('[data-testid="pdp-bundle-slots"]')).toBeNull();
    });

    it('máy chủ lỗi: trang vẫn dựng, trình duyệt thử tải rồi ẩn khối khi cũng lỗi', async () => {
      api.serverFails = true;
      const c = await mount();
      expect(c.querySelector('[data-testid="add-to-cart"]')).not.toBeNull();
      expect(c.querySelector('[data-testid="pdp-bundle-slots"]')).toBeNull();
    });
  });
});

// Dây `divider` của PdpCoupons ở page.tsx: đường kẻ dưới hàng "Ưu đãi" chỉ có khi sau nó còn hàng "Vận chuyển" (Mini kẻ giữa các hàng, hàng cuối không kẻ).
// pdp-extras.spec chỉ kiểm prop; spec cấp trang này kiểm điều kiện thật với khách đã đăng nhập (khách chưa đăng nhập không có ví mã nên PdpCoupons trả null).
describe('/san-pham/[slug] — đường kẻ dưới hàng Ưu đãi (divider) ở cấp trang', () => {
  const COUPON = { code: 'ALL', type: 'AMOUNT', value: 20000, minOrder: null, maxDiscount: null, endAt: '2026-12-01' };
  const offersRows = (c: HTMLElement) => {
    const section = c.querySelector<HTMLElement>('[data-section="pdp-offers"]')!;
    const rowOf = (label: string) =>
      Array.from(section.querySelectorAll<HTMLElement>('div')).find((d) => d.style.display === 'flex' && d.style.minHeight === '44px' && d.textContent?.startsWith(label)) ?? null;
    return { offers: rowOf('Ưu đãi'), shipping: rowOf('Vận chuyển') };
  };
  const hasLine = (el: HTMLElement) => el.style.boxShadow.includes('inset 0 -1px 0');
  const signIn = () => {
    api.auth = { status: 'authenticated', initialized: true, sessionUnavailable: false, user: { id: 'u1', fullName: 'Lan An' } };
    api.coupons = [COUPON];
  };

  it('chỉ có "Ưu đãi" (gian hàng tạm nghỉ, không có hàng Vận chuyển): hàng Ưu đãi là hàng cuối nên không có đường kẻ dưới', async () => {
    signIn();
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Gốm Minh An', shippingFee: null, freeShipFrom: null } };
    const { offers, shipping } = offersRows(await mount());
    expect(offers, 'khách đã đăng nhập có mã dùng được thì phải có hàng Ưu đãi').not.toBeNull();
    expect(shipping).toBeNull();
    expect(hasLine(offers!)).toBe(false);
  });

  it('Tubu giao hàng: có cả Ưu đãi và Vận chuyển; Ưu đãi có đường kẻ dưới, Vận chuyển (hàng cuối) không', async () => {
    signIn();
    api.product = { ...PRODUCT, fulfiller: { kind: 'TUBU' }, fulfilment: 'TUBU' };
    const { offers, shipping } = offersRows(await mount());
    expect(offers).not.toBeNull();
    expect(shipping).not.toBeNull();
    expect(hasLine(offers!)).toBe(true);
    expect(hasLine(shipping!)).toBe(false);
  });

  it('gian hàng đối tác tự giao (MERCHANT): hàng Vận chuyển vẫn vẽ nên Ưu đãi có đường kẻ dưới', async () => {
    signIn();
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller: { kind: 'MERCHANT', name: 'Gốm Minh An', shippingFee: 30000, freeShipFrom: null } };
    const { offers, shipping } = offersRows(await mount());
    expect(offers).not.toBeNull();
    expect(shipping).not.toBeNull();
    expect(hasLine(offers!)).toBe(true);
  });
});

describe('/san-pham/[slug] — dải cam kết (W45A) trong khối Cam kết cuối trang', () => {
  it('hàng Tubu giao: dải ba trụ cột nằm trong khối promises (sau Đánh giá), kèm Mở nhóm mua chung; chính sách vận chuyển chỉ ở dòng "Vận chuyển ›"', async () => {
    api.product = { ...PRODUCT, fulfiller: { kind: 'TUBU' }, fulfilment: 'TUBU' };
    api.config = { freeshipThreshold: 199000, subscribeDiscountPct: 0.12, returnWindowDays: 7 };
    const c = await mount();
    await flush();
    const promises = c.querySelector('[data-pdp-block="promises"]')!;
    const strip = promises.querySelector('[data-testid="product-trust-strip"]')!;
    expect(strip.querySelectorAll('li')).toHaveLength(3);
    expect(c.querySelectorAll('[data-testid="product-trust-strip"]')).toHaveLength(1);
    expect(c.querySelector('[data-pdp-block="reviews"]')!.compareDocumentPosition(promises) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(Array.from(promises.querySelectorAll('button')).some((b) => /Mở nhóm mua chung/.test(b.textContent ?? ''))).toBe(true);
    // Đổi trả có số ngày: dải trỏ chính sách đổi trả; chính sách vận chuyển chỉ còn ở dòng "Vận chuyển ›" (w47-01), khối cam kết không lặp lại.
    expect(promises.querySelectorAll('a[href="/chinh-sach/van-chuyen"]')).toHaveLength(0);
    expect(Array.from(c.querySelectorAll('[role="button"]')).some((b) => b.textContent?.startsWith('Vận chuyển'))).toBe(true);
  });

  it.each([
    ['gian hàng tự giao', { kind: 'MERCHANT', name: 'Gốm Minh An', shippingFee: 30000, freeShipFrom: null }],
    ['gian hàng tạm nghỉ', { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Gốm Minh An', shippingFee: null, freeShipFrom: null }],
  ])('%s: không có dải cam kết của Tubu; khối cam kết giữ link chính sách vận chuyển (lối duy nhất)', async (_n, fulfiller) => {
    api.product = { ...PRODUCT, fulfilment: 'MERCHANT', fulfiller };
    const c = await mount();
    expect(c.querySelector('[data-testid="product-trust-strip"]')).toBeNull();
    const promises = c.querySelector('[data-pdp-block="promises"]')!;
    expect(promises).not.toBeNull();
    expect(promises.querySelectorAll('a[href="/chinh-sach/van-chuyen"]')).toHaveLength(1);
  });
});

describe('/san-pham/[slug] — So với món tương tự', () => {
  it('cờ tắt hoặc máy chủ lỗi (404): không có khối, không báo lỗi', async () => {
    const c = await mount();
    expect(c.querySelector('[data-pdp-block="compare"]')).toBeNull();
    expect(c.textContent).not.toContain('So với món tương tự');
  });

  it('máy chủ trả món đang xem nhưng không có món so: không có khối', async () => {
    api.compare = { ...COMPARE, others: [] };
    const c = await mount();
    expect(c.querySelector('[data-pdp-block="compare"]')).toBeNull();
  });

  it('có dữ liệu: bảng ba cột (Món này + 2 món), đủ hàng Giá, Giá/100ml, Dung tích, Thành phần chính; ô thiếu ghi "—"; lối Xem có tên đọc và vùng chạm 44px', async () => {
    api.compare = COMPARE;
    const c = await mount();
    const block = c.querySelector<HTMLElement>('[data-pdp-block="compare"]')!;
    expect(block.querySelector('h2')!.textContent).toBe('So với món tương tự');
    const table = block.querySelector('table')!;
    expect(table.className).toContain('table-fixed');
    expect(Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent)).toEqual(['Món này', 'Dầu gội bưởi', 'Dầu gội sả']);
    const rowHeads = Array.from(table.querySelectorAll('tbody th[scope="row"]')).map((th) => th.textContent);
    expect(rowHeads).toEqual(['Giá', 'Giá/100ml', 'Dung tích', 'Thành phần chính']);
    const rowOf = (label: string) => Array.from(table.querySelectorAll('tbody tr')).find((tr) => tr.querySelector('th')?.textContent === label)!;
    expect(Array.from(rowOf('Dung tích').querySelectorAll('td')).map((td) => td.textContent)).toEqual(['250ml', '—', '300ml']);
    expect(Array.from(rowOf('Giá/100ml').querySelectorAll('td')).map((td) => td.textContent)).toEqual(['Giá 60.000đ', '—', 'Giá 50.000đ']);
    const links = Array.from(table.querySelectorAll('a'));
    expect(links.map((a) => [a.getAttribute('href'), a.getAttribute('aria-label')])).toEqual([
      ['/san-pham/dau-goi-buoi', 'Xem Dầu gội bưởi'],
      ['/san-pham/dau-goi-sa', 'Xem Dầu gội sả'],
    ]);
    expect(smallTouchTargets(block)).toEqual([]);
    expect(unnamedControls(block)).toEqual([]);
  });
});

describe('/san-pham/[slug] — khối Hỏi nhanh · Cùng danh mục · Bản Refill tiết kiệm (w30-04)', () => {
  const card = (id: string, name: string) => ({ id, slug: `sp-${id}`, brand: 'Khác', name, thumbnail: null, basePrice: 90000, salePrice: null, isFeatured: false, inStock: true });
  // Đúng khuôn `categoryTrail` của GET /products/:slug (product-category-trail.race-spec.ts ở apps/api giữ khuôn này trên API thật).
  const TRAIL = [{ id: 'c-nha', slug: 'nha-cua', name: 'Nhà cửa' }, { id: 'c-goi', slug: 'goi-xa', name: 'Gội & xả' }];
  const lds = (c: Element) => Array.from(c.querySelectorAll('script[type="application/ld+json"]')).map((el) => JSON.parse(el.textContent!));

  it('đủ dữ liệu: hỏi–đáp gập sẵn, vệt danh mục và món cùng danh mục, gói Refill — tất cả là liên kết thật trong HTML máy chủ, chỉ hiện từ md', async () => {
    api.product = {
      ...PRODUCT,
      categoryTrail: TRAIL,
      ingredients: [{ name: 'Bồ kết', percentage: '5%' }, { name: 'Gừng' }],
      description: `${PRODUCT.description}<p>Hướng dẫn sử dụng: thoa lên tóc ướt, xả sạch.</p>`,
    };
    api.refillPairs = { p1: REFILL_PAIR };
    api.related = [card('r1', 'Cùng nhãn 1')];
    api.categoryProducts = [card('p1', 'Chính nó'), card('r1', 'Cùng nhãn 1'), card('k1', 'Dầu xả bưởi'), card('k2', 'Sữa tắm sả')];
    const c = await mount();
    const hub = c.querySelector('[data-testid="pdp-link-hub"]')!;
    expect(hub.className.split(/\s+/)).toEqual(expect.arrayContaining(['hidden', 'md:block']));
    expect(hub.closest('[data-testid="pdp-below-cols"] > *')!.className).toContain('min-w-0');
    expect(hub.querySelector('[data-pdp-block]')).toBeNull();
    // Hỏi–đáp: <details> gập sẵn, câu hỏi nêu tên sản phẩm, câu trả lời là chữ đang có trên trang.
    const qs = Array.from(hub.querySelectorAll('[data-testid="pdp-faq"] details'));
    expect(qs.every((d) => !d.hasAttribute('open'))).toBe(true);
    expect(qs.map((d) => d.querySelector('summary')!.textContent)).toEqual([
      'Dầu gội bồ kết có thành phần gì?',
      'Dùng Dầu gội bồ kết thế nào?',
      'Dầu gội bồ kết có bản Refill không?',
    ]);
    expect(hub.querySelector('[data-testid="pdp-faq-ingredients"] p')!.textContent).toBe('Thành phần: Bồ kết (5%), Gừng.');
    // Câu trả lời Cách dùng là đúng chữ mục Cách dùng của thẻ Chi tiết sản phẩm.
    expect(hub.querySelector('[data-testid="pdp-faq-usage"] p')!.textContent).toBe('Thoa lên tóc ướt, xả sạch.');
    expect(c.querySelector('[data-testid="pdp-usage"] p')!.textContent).toBe('Thoa lên tóc ướt, xả sạch.');
    // Cùng danh mục: danh mục sâu nhất, mỗi mục của vệt một liên kết; bỏ món đang xem và món đã ở dải Cùng thương hiệu.
    const trail = Array.from(hub.querySelectorAll<HTMLAnchorElement>('[data-testid="pdp-category-trail"] a')).map((a) => [a.textContent, a.getAttribute('href')]);
    expect(trail).toEqual([['Nhà cửa', '/danh-muc/nha-cua'], ['Gội & xả', '/danh-muc/goi-xa']]);
    expect(api.catalogCalls).toEqual([expect.objectContaining({ category: 'c-goi', sort: 'best_seller', page: 1 })]);
    const same = Array.from(hub.querySelectorAll<HTMLAnchorElement>('[data-testid="pdp-same-category"] ul a')).map((a) => [a.textContent, a.getAttribute('href')]);
    expect(same).toEqual([['Dầu xả bưởi', '/san-pham/sp-k1'], ['Sữa tắm sả', '/san-pham/sp-k2']]);
    const refill = hub.querySelector<HTMLAnchorElement>('[data-testid="pdp-refill-link"] a')!;
    expect(refill.getAttribute('href')).toBe('/san-pham/refill-dau-goi-bo-ket-5l');
    expect(refill.textContent).toContain('Túi Refill dầu gội bồ kết 5L');
    expect(hub.querySelector('nav')!.getAttribute('aria-label')).toBe('Sản phẩm liên quan');
    expect(smallTouchTargets(hub)).toEqual([]);
    expect(headingProblems(c)).toEqual([]);
    // JSON-LD: MỘT FAQPage đúng các câu đang vẽ, thêm vệt danh mục thứ hai sau vệt theo nhãn.
    const ld = lds(c);
    const faq = ld.filter((d) => d['@type'] === 'FAQPage');
    expect(faq).toHaveLength(1);
    expect(faq[0].mainEntity.map((q: { name: string }) => q.name)).toEqual(qs.map((d) => d.querySelector('summary')!.textContent));
    const crumbs = ld.filter((d) => d['@type'] === 'BreadcrumbList');
    expect(crumbs.map((b) => b.itemListElement.map((i: { name: string }) => i.name))).toEqual([
      ['Trang chủ', 'Xanh Việt', 'Dầu gội bồ kết'],
      ['Trang chủ', 'Danh mục', 'Nhà cửa', 'Gội & xả', 'Dầu gội bồ kết'],
    ]);
  });

  it('không danh mục, không thành phần, không cách dùng, chưa ghép Refill: không có khối, không FAQPage, một BreadcrumbList', async () => {
    api.product = { ...PRODUCT };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-link-hub"]')).toBeNull();
    expect(api.catalogCalls).toEqual([]);
    const types = lds(c).map((d) => d['@type']);
    expect(types).toEqual(['Product', 'BreadcrumbList']);
  });

  it('có danh mục mà chưa có món nào khác: vẫn có vệt danh mục (liên kết sang trang danh mục), không có danh sách món', async () => {
    api.product = { ...PRODUCT, categoryTrail: TRAIL.slice(0, 1) };
    api.categoryProducts = [card('p1', 'Chính nó')];
    const c = await mount();
    const hub = c.querySelector('[data-testid="pdp-link-hub"]')!;
    expect(hub.querySelector('[data-testid="pdp-faq"]')).toBeNull();
    expect(Array.from(hub.querySelectorAll('[data-testid="pdp-category-trail"] a')).map((a) => a.textContent)).toEqual(['Nhà cửa']);
    expect(hub.querySelector('[data-testid="pdp-same-category"] ul')).toBeNull();
    expect(hub.querySelector('[data-testid="pdp-refill-link"]')).toBeNull();
  });

  // Chai 500ml 150.000đ, gói 5L 1.000.000đ: mua 10 chai tốn 1.500.000đ, nên thẻ gói Refill nói "tiết kiệm 500.000đ".
  const BOTTLE = { ...PRODUCT, name: 'Dầu gội bồ kết 500ml' };
  const CHEAP_PACK = { ...REFILL_PAIR, price: 1_000_000 };
  const refillTexts = (c: Element) => {
    const hub = c.querySelector('[data-testid="pdp-link-hub"]');
    const faq = lds(c).find((d) => d['@type'] === 'FAQPage');
    return {
      heading: hub?.querySelector('[data-testid="pdp-refill-link"] h2')?.textContent ?? null,
      link: hub?.querySelector('[data-testid="pdp-refill-link"] a')?.textContent ?? null,
      faq: (faq?.mainEntity ?? []).find((q: { name: string }) => /bản Refill/.test(q.name))?.acceptedAnswer.text ?? null,
    };
  };

  it('so được với chai: tiêu đề "Bản Refill tiết kiệm" và số tiền khớp thẻ gói Refill', async () => {
    api.product = BOTTLE;
    api.refillPairs = { p1: CHEAP_PACK };
    const c = await mount();
    pickMode(c, 'refill');
    expect(c.querySelector('[data-testid="pdp-refill"]')!.textContent).toContain('tiết kiệm 500.000đ');
    expect(refillTexts(c)).toEqual({
      heading: 'Bản Refill tiết kiệm',
      link: 'Túi Refill dầu gội bồ kết 5L · tiết kiệm 500.000đ',
      faq: 'Có: Túi Refill dầu gội bồ kết 5L, tiết kiệm 500.000đ so với mua chai cùng lượng.',
    });
  });

  describe('cờ catalog.refill_variant_ui_enabled (W301b)', () => {
    const FLAGS_ON = { freeshipThreshold: 199000, subscribeDiscountPct: 0.12, refillFirstEnabled: true, refillVariantUiEnabled: true };
    const pairOf = (c: Element) => c.querySelector('[data-testid="add-to-cart"]')?.getAttribute('data-refill-pair') ?? null;

    it('cờ TẮT: không chip (AddToCart không nhận cặp), thẻ/FAQ/liên kết nêu số tiết kiệm như trước', async () => {
      api.product = BOTTLE;
      api.refillPairs = { p1: CHEAP_PACK };
      const c = await mount();
      expect(pairOf(c)).toBeNull();
      expect(c.querySelector('button[data-mode="refill"]')).not.toBeNull();
      expect(refillTexts(c).link).toContain('tiết kiệm 500.000đ');
      expect(refillTexts(c).faq).toContain('tiết kiệm 500.000đ');
    });

    it('chỉ bật một trong hai cờ: vẫn không chip', async () => {
      api.product = BOTTLE;
      api.refillPairs = { p1: CHEAP_PACK };
      api.config = { ...FLAGS_ON, refillFirstEnabled: false };
      expect(pairOf(await mount())).toBeNull();
      api.config = { ...FLAGS_ON, refillVariantUiEnabled: false };
      expect(pairOf(await mount())).toBeNull();
    });

    it('cờ BẬT + có cặp còn hàng: AddToCart nhận cặp; dải bỏ nút "Túi Refill" nhưng link trang gói vẫn trong HTML; FAQ, liên kết, JSON-LD KHÔNG nêu số tiết kiệm', async () => {
      api.product = BOTTLE;
      api.refillPairs = { p1: CHEAP_PACK };
      api.config = FLAGS_ON;
      const c = await mount();
      expect(pairOf(c)).toBe('v-refill');
      expect(c.querySelector('button[data-mode="refill"]')).toBeNull();
      expect(c.querySelector('a[data-testid="pdp-refill-landing"]')?.getAttribute('href')).toBe('/tiet-kiem-refill');
      expect(refillTexts(c)).toEqual({ heading: 'Bản Refill', link: 'Túi Refill dầu gội bồ kết 5L', faq: 'Có: Túi Refill dầu gội bồ kết 5L.' });
      expect(JSON.stringify(lds(c))).not.toMatch(/tiết kiệm/);
    });

    it('chip được chọn: dải cách mua bỏ mục "Định kỳ" (của chai); bỏ chọn chip thì mục hiện lại', async () => {
      api.product = BOTTLE;
      api.refillPairs = { p1: CHEAP_PACK };
      api.config = FLAGS_ON;
      const c = await mount();
      expect(c.querySelector('button[data-mode="subscribe"]')).not.toBeNull();
      click(c.querySelector('[data-testid="mock-pick-refill"]'));
      await flush();
      expect(c.querySelector('button[data-mode="subscribe"]')).toBeNull();
      click(c.querySelector('[data-testid="mock-pick-refill"]'));
      await flush();
      expect(c.querySelector('button[data-mode="subscribe"]')).not.toBeNull();
    });

    it('cờ BẬT nhưng gói hết hàng: không chip', async () => {
      api.product = BOTTLE;
      api.refillPairs = { p1: { ...CHEAP_PACK, inStock: false } };
      api.config = FLAGS_ON;
      expect(pairOf(await mount())).toBeNull();
    });

    it('cờ BẬT nhưng gian hàng tạm nghỉ: không chip', async () => {
      api.product = {
        ...BOTTLE,
        fulfilment: 'MERCHANT',
        fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Gốm Minh An', shippingFee: null, freeShipFrom: null },
      };
      api.refillPairs = { p1: CHEAP_PACK };
      api.config = FLAGS_ON;
      expect(pairOf(await mount())).toBeNull();
    });
  });

  it('chai đang Giờ vàng: thẻ gói Refill không nêu số tiết kiệm, nên khối và FAQPage cũng không (tiêu đề "Bản Refill")', async () => {
    api.product = BOTTLE;
    api.refillPairs = { p1: CHEAP_PACK };
    api.flash = [{ itemId: 'f1', variationId: 'v1', productSlug: 'dau-goi-bo-ket', flashPrice: 120000, retailPrice: 200000, salePrice: 150000, soldCount: 1, quota: 10, endAt: '2099-10-14T16:00:00.000Z' }];
    const c = await mount();
    pickMode(c, 'refill');
    expect(c.querySelector('[data-testid="pdp-refill"]')!.textContent).not.toMatch(/tiết kiệm/);
    expect(refillTexts(c)).toEqual({ heading: 'Bản Refill', link: 'Túi Refill dầu gội bồ kết 5L', faq: 'Có: Túi Refill dầu gội bồ kết 5L.' });
  });

  it('gian hàng tạm nghỉ: thẻ gói Refill không vẽ, nên không có câu hỏi Refill, liên kết Refill hay số tiết kiệm trong JSON-LD', async () => {
    api.product = {
      ...BOTTLE,
      ingredients: [{ name: 'Bồ kết' }],
      fulfilment: 'MERCHANT',
      fulfiller: { kind: 'UNAVAILABLE', reason: 'STORE_PAUSED', name: 'Gốm Minh An', shippingFee: null, freeShipFrom: null },
    };
    api.refillPairs = { p1: CHEAP_PACK };
    const c = await mount();
    expect(c.querySelector('[data-testid="pdp-refill"]')).toBeNull();
    expect(c.querySelector('[data-testid="pdp-faq-refill"]')).toBeNull();
    expect(refillTexts(c)).toEqual({ heading: null, link: null, faq: null });
    expect(JSON.stringify(lds(c))).not.toMatch(/tiết kiệm/);
    expect(c.querySelector('[data-testid="pdp-faq-ingredients"]')).not.toBeNull();
  });

  it('danh sách món của nhóm lỗi: trang vẫn dựng, khối còn vệt danh mục', async () => {
    api.product = { ...PRODUCT, categoryTrail: TRAIL };
    api.categoryProductsError = true;
    const c = await mount();
    expect(c.querySelector('h1')!.textContent).toBe('Dầu gội bồ kết');
    const same = c.querySelector('[data-testid="pdp-same-category"]')!;
    expect(Array.from(same.querySelectorAll('[data-testid="pdp-category-trail"] a')).map((a) => a.textContent)).toEqual(['Nhà cửa', 'Gội & xả']);
    expect(same.querySelector('ul')).toBeNull();
  });
});
