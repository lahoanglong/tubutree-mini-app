import type { Page } from '@playwright/test';
import { expect, makeOrder, makeUser, mockSession, reply, test, type MockApi } from './support/mock-api';
import { checkInStatus, mockHomeEngagement } from './support/discovery-mocks';
import { hubTab } from './support/offers-mocks';
import { mockCollectable } from './support/voucher-mocks';
import { assertSeededOnCi, firstPublicBrandSlug, seedShopScreens } from './support/a11y-db';
import { homeHierarchyProblems } from './support/home-hierarchy';
import { shortcutLabelProblems } from './support/shortcut-labels';
import { HOME_SUGGEST } from './support/home-brands';

/**
 * Web khách, cửa hàng: Trang chủ "/" như Mini App (dòng 1) và danh mục + tìm kiếm ở /san-pham (chuyển từ "/", 00-ma-tran dòng 2). Mọi lời gọi /api/** từ trình
 * duyệt đi qua mock (fixture `api`); phần Next gọi API phía server (danh sách đầu, chân trang) không mock được và trả dữ liệu
 * thật của DB e2e đã seed, React Query coi dữ liệu đó còn tươi (staleTime 60s) nên không tải lại. `refetchStale` đẩy đồng hồ
 * trình duyệt đi xa rồi giả lập mất/có mạng để các truy vấn đó tải lại qua mock. Host phải là localhost.
 */

const product = (n: number, over: Record<string, unknown> = {}) => ({
  id: `p${n}`, slug: `sp-${n}`, brand: 'Tubu', name: `Sản phẩm ${n}`, thumbnail: null, basePrice: 100000 + n,
  salePrice: null, isFeatured: false, inStock: true, ...over,
});
const pageOf = (data: unknown[], total: number, page = 1, limit = 20) => ({ data, meta: { page, limit, total } });

/** Làm dữ liệu SSR hết tươi rồi kích tải lại khi có mạng trở lại; lặp tới khi mock nhận được lời gọi. Giữ 15 giây làm đệm cho máy CI chậm; chưa đo lại trên GitHub Actions sau khi web chạy bằng bản build, hạ về 5 giây khi CI ổn định. */
async function refetchStale(page: Page, api: MockApi, method: string, pattern: string, minCalls = 1) {
  // Chờ React hydrate tới phần tử cuối của <main>: query dựng sau lần đẩy đồng hồ lấy giờ đã đẩy làm mốc cho dữ liệu SSR nên vẫn tươi, không
  // bao giờ tải lại (máy chậm: lưới gợi ý cuối Trang chủ giữ hàng thật của DB).
  await page.waitForFunction(() => {
    const all = document.querySelectorAll('main *');
    const last = all[all.length - 1];
    return !!last && Object.keys(last).some((k) => k.startsWith('__reactFiber$'));
  }, undefined, { timeout: 15_000 });
  // Mỗi lần gọi đẩy đồng hồ thêm 10 phút: dữ liệu vừa dựng sau lần đẩy trước (đổi URL) cũng hết tươi.
  await page.evaluate(() => {
    const w = window as unknown as { __tubuClockOffset?: number };
    if (w.__tubuClockOffset === undefined) {
      w.__tubuClockOffset = 0;
      const real = Date.now.bind(Date);
      Date.now = () => real() + (w.__tubuClockOffset ?? 0);
    }
    w.__tubuClockOffset += 10 * 60_000;
  });
  await expect
    .poll(async () => {
      await page.evaluate(() => {
        window.dispatchEvent(new Event('offline'));
        window.dispatchEvent(new Event('online'));
      });
      return api.callsTo(method, pattern).length;
    }, { timeout: 15_000 })
    .toBeGreaterThanOrEqual(minCalls);
}

function mockCatalog(api: MockApi) {
  api.get('/categories', [
    // id và slug có thật trong prisma/seed.ts: trang /danh-muc/<slug> dựng ở máy chủ bằng DB e2e, slug bịa là 404.
    { id: 'cat-personal', parentId: null, name: 'Dầu gội', slug: 'cham-soc-ca-nhan', image: null, sortOrder: 1, productCount: 4 },
    { id: 'c-xa', parentId: null, name: 'Xà phòng', slug: 'xa-phong', image: null, sortOrder: 2, productCount: 2 },
  ]);
  api.get('/brands', [{ brand: 'Tubu', count: 3 }, { brand: 'Mộc An', count: 2 }]);
  api.get('/flash-sales/active', []);
  api.get('/search/suggest', [{ slug: 'nuoc-rua-chen', name: 'Nước rửa chén', thumbnail: null, basePrice: 65000 }]);
}

/** Gian seed của merchant-portal-real-api (Q-T15): công khai, mới cập nhật nhất, nhưng chưa có sản phẩm nên trang không có tab Shop. */
const MERCHANT_SEED_PREFIX = 'e2e-t15-';

test.describe('Web khách: danh mục /san-pham', () => {
  test('link cũ /?q= chuyển 307 sang /san-pham giữ nguyên query', async ({ page, api }) => {
    mockCatalog(api);
    api.get('/products', pageOf([product(1)], 1));
    await page.goto('/?q=dau+goi&utm_source=zalo');
    await refetchStale(page, api, 'GET', '/products');
    await expect(page).toHaveURL(/\/san-pham\?q=dau(\+|%20)goi&utm_source=zalo/);
    await expect(page.getByRole('heading', { level: 1, name: 'Kết quả cho "dau goi"' })).toBeAttached();
    const call = api.callsTo('GET', '/products').at(-1)!.query;
    expect(call.get('q')).toBe('dau goi');
  });

  test('hub: ô danh mục, sắp xếp (SortBar) và bộ lọc ghi vào URL và gọi API đúng tham số', async ({ page, api }, testInfo) => {
    mockCatalog(api);
    api.get('/products', ({ call }) => {
      if (call.query.get('limit') === '1') return pageOf([product(1)], 5, 1, 1);
      return pageOf([product(1), product(2)], 2);
    });
    // Từ md không còn hub (gốc /san-pham là danh sách "tất cả" kèm cột lọc) và từ lg bộ lọc nằm ở cột bên trái nên không có nút mở sheet; project desktop
    // hạ xuống khổ điện thoại lớn (dưới md) để kiểm luồng hub và sheet, project Mobile giữ nguyên khổ điện thoại.
    if (testInfo.project.name === 'Web Customer') await page.setViewportSize({ width: 700, height: 900 });
    // Gốc /san-pham là hub (không tải danh sách): chỉ có ô danh mục, thương hiệu và kệ Bán chạy nhất.
    await page.goto('/san-pham');
    await refetchStale(page, api, 'GET', '/categories');
    await expect(page.getByRole('button', { name: 'Dầu gội' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Sắp xếp' })).toHaveCount(0);

    // Đổi URL làm Next dựng lại trang ở máy chủ với dữ liệu thật của DB e2e (khác tên và món trong mock), nên mỗi lần đổi đều kích tải lại qua mock.
    const productCalls = () => api.callsTo('GET', '/products').length;
    await page.getByRole('button', { name: 'Dầu gội' }).click();
    await expect(page).toHaveURL(/\/danh-muc\/cham-soc-ca-nhan$/);
    await refetchStale(page, api, 'GET', '/products', productCalls() + 1);
    await expect(page.getByRole('region', { name: 'Danh mục' })).toHaveCount(0);
    await expect(page.getByText('Sản phẩm 1')).toBeVisible();

    await page.getByRole('group', { name: 'Sắp xếp' }).getByRole('button', { name: /^Giá/ }).click();
    await expect(page).toHaveURL(/category=cat-personal&sort=price_asc/);
    // Lọc trong cùng danh mục đổi URL tại chỗ, không dựng lại ở máy chủ: trình duyệt tự gọi API ngay, không cần kích tải lại.
    const lastQuery = () => api.callsTo('GET', '/products').filter((c) => c.query.get('limit') !== '1').at(-1)!.query;
    await expect.poll(() => lastQuery().get('sort')).toBe('price_asc');

    await page.getByRole('button', { name: 'Lọc', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Bộ lọc' });
    await dialog.getByRole('button', { name: 'Chỉ hiện còn hàng' }).click();
    await dialog.getByRole('button', { name: 'Từ 4★ trở lên' }).click();
    await dialog.getByRole('button', { name: 'Xem 5 sản phẩm' }).click();
    await expect(page).toHaveURL(/inStock=1&rating=4&sort=price_asc/);
    await expect.poll(() => lastQuery().get('minRating')).toBe('4');

    const last = lastQuery();
    expect(last.get('category')).toBe('cat-personal');
    expect(last.get('inStock')).toBe('true');
    expect(last.get('minRating')).toBe('4');
    expect(last.get('sort')).toBe('price_asc');
    await expect(page.getByRole('button', { name: 'Lọc, 2 bộ lọc đang bật' })).toBeVisible();
  });

  test('từ lg bộ lọc là cột bên trái: không có nút Bộ lọc, chọn danh mục và còn hàng ghi vào URL', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer', 'Cột lọc chỉ có ở máy tính');
    mockCatalog(api);
    api.get('/products', pageOf([product(1), product(2)], 2));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/san-pham?all=1');
    await refetchStale(page, api, 'GET', '/categories');
    const side = page.getByRole('complementary', { name: 'Bộ lọc' });
    await expect(side).toBeVisible();
    await expect(page.getByRole('button', { name: 'Lọc', exact: true })).toHaveCount(0);
    await side.getByRole('button', { name: /Dầu gội/ }).click();
    await expect(page).toHaveURL(/\/danh-muc\/cham-soc-ca-nhan$/);
    await side.getByRole('checkbox', { name: 'Chỉ hiện còn hàng' }).click();
    await expect(page).toHaveURL(/inStock=1/);
  });

  test('gõ hiện gợi ý sản phẩm; Enter ghi từ khoá vào URL; tìm không ra thì nói rõ', async ({ page, api }, testInfo) => {
    mockCatalog(api);
    // Gợi ý nằm ở ô tìm riêng của trang Danh mục, chỉ dựng dưới md (từ md thanh đầu website có ô tìm không gợi ý).
    if (testInfo.project.name === 'Web Customer') await page.setViewportSize({ width: 700, height: 900 });
    api.get('/products', ({ call }) => (call.query.get('q') === 'xyz' ? pageOf([], 0) : pageOf([product(1)], 1)));
    await page.goto('/san-pham');
    const input = page.getByRole('searchbox', { name: 'Tìm sản phẩm', exact: true });
    await input.fill('nước');
    await expect(page.getByRole('button', { name: /Nước rửa chén/ })).toBeVisible();
    await expect(page).toHaveURL(/\/san-pham$/);

    await input.fill('xyz');
    await input.press('Enter');
    await expect(page).toHaveURL(/\/san-pham\?q=xyz$/);
    await expect(page.getByText('Không tìm thấy "xyz"')).toBeVisible();
    // Điện thoại có thêm nút ✕ trong ô tìm cùng tên: bấm đúng nút của màn không khớp.
    await page.getByLabel('Danh sách sản phẩm').getByRole('button', { name: 'Xoá từ khoá' }).click();
    await expect(page).toHaveURL(/\/san-pham\?all=1$/);
  });

  test('"Xem thêm" tải trang kế và nối vào danh sách; từ lg là dãy số trang thay cho "Xem thêm"', async ({ page, api }, testInfo) => {
    mockCatalog(api);
    api.get('/products', ({ call }) =>
      call.query.get('page') === '2' ? pageOf([product(3)], 3, 2, 2) : pageOf([product(1), product(2)], 3, 1, 2),
    );
    await page.goto('/san-pham?all=1');
    await refetchStale(page, api, 'GET', '/products');
    await expect(page.getByText('Sản phẩm 2')).toBeVisible();
    if (testInfo.project.name === 'Web Customer') {
      await expect(page.getByRole('navigation', { name: 'Phân trang' }).getByRole('link', { name: '2' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Xem thêm' })).toBeHidden();
      await page.setViewportSize({ width: 900, height: 900 }); // dưới lg: luồng "Xem thêm" như điện thoại
    }
    await page.getByRole('button', { name: 'Xem thêm' }).click();
    await expect(page.getByText('Sản phẩm 3')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Xem thêm' })).toHaveCount(0);
  });

  test('điện thoại 320px: không cuộn ngang kể cả khi đang mở gợi ý', async ({ page, api }) => {
    mockCatalog(api);
    api.get('/products', pageOf([product(1)], 1));
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/san-pham');
    await refetchStale(page, api, 'GET', '/categories');
    await expect(page.getByRole('button', { name: 'Xem tất cả sản phẩm' })).toBeVisible();
    const hubOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(hubOverflow).toBeLessThanOrEqual(0);
    await page.goto('/san-pham?all=1');
    await refetchStale(page, api, 'GET', '/products');
    await expect(page.getByText('Sản phẩm 1')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.getByRole('searchbox', { name: 'Tìm sản phẩm', exact: true }).fill('nước');
    await expect(page.getByRole('button', { name: /Nước rửa chén/ })).toBeVisible();
    const withSuggest = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(withSuggest).toBeLessThanOrEqual(0);
  });
});

const PURCHASED = {
  variationId: 'v1', productId: 'p1', slug: 'nuoc-rua-chen', productName: 'Nước rửa chén', variationName: 'Chanh', brand: 'Tubu',
  thumbnail: null, price: 65000, salePrice: null, stock: 8, inStock: true, timesBought: 2, retailOnly: false, lastPurchasedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
};

const BEST_SELLERS = [
  product(11, { name: 'Sữa rửa mặt bán chạy' }),
  product(12, { name: 'Kem dưỡng bán chạy' }),
  product(13, { name: 'Tinh dầu bán chạy' }),
];

function mockHome(api: MockApi) {
  mockCatalog(api);
  api.get('/products', ({ call }) => {
    // Kệ Bán chạy nhất xếp theo lượt bán 30 ngày và chỉ hiện khi có từ 3 món; lưới Gợi ý cho bạn là mọi lời gọi còn lại.
    if (call.query.get('sort') === 'best_seller_30d') return pageOf(BEST_SELLERS, BEST_SELLERS.length, 1, 12);
    return pageOf([product(3, { name: 'Sản phẩm nổi bật' })], 1, 1, 20);
  });
  api.get('/config/public', { freeshipThreshold: 350000, subscribeDiscountPct: 0.12, loyalty: { vndPerPoint: 50, vndPerPointRedeem: 1000 } });
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
}

function mockCustomer(api: MockApi) {
  const user = {
    id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
    pointsBalance: 60, pointsConvertedBalance: 0, walletBalance: 0,
  };
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user }));
  api.get('/me/notifications/unread-count', { count: 2 });
  api.get('/me/purchased-items', { items: [PURCHASED], nextCursor: null });
  api.get('/products/for-you', [product(9, { name: 'Gợi ý riêng' })]);
  api.get('/orders/active-count', { count: 0 });
  api.get('/me/subscriptions', []);
  api.get('/me/new-customer-offer', { isNewCustomer: false, welcomeVoucher: null });
  api.get('/flash-sales/upcoming', []);
}

/** Mép trên của kệ Bán chạy, khối liền dưới dải ngữ cảnh: dải đổi chiều cao thì kệ xê dịch, còn Danh mục đứng trên dải nên không cho biết. */
const shelfTop = (page: Page) => page.locator('[data-home-block="bestSellers"]').evaluate((el) => el.getBoundingClientRect().top + window.scrollY);

test.describe('Web khách: Trang chủ /', () => {
  test('khách vãng lai: kệ Bán chạy và lưới Gợi ý cho bạn (không chip Thương hiệu), ô tìm sang /san-pham?focus=search, danh mục sang /danh-muc/<slug>', async ({ page, api }) => {
    mockHome(api);
    await page.goto('/');
    await refetchStale(page, api, 'GET', '/products');
    // Một danh sách cho mọi khổ: kệ vuốt ngang dưới lg, cùng danh sách thành lưới 5×2 từ lg (lớp CSS, không có bản thẻ thứ hai).
    const best = page.getByRole('region', { name: 'Bán chạy nhất', exact: true }).getByTestId('best-seller-rail');
    await expect(page.getByTestId('best-seller-grid')).toHaveCount(0);
    await expect(best.getByText('Sữa rửa mặt bán chạy')).toBeVisible();
    for (const rank of ['#1', '#2', '#3']) await expect(best.getByText(rank, { exact: true })).toBeVisible();
    // Trang chủ không còn lối duyệt theo thương hiệu (không thanh chip dưới Danh mục, không khối "Khám phá theo Thương hiệu"); cuối trang MỘT lưới Gợi ý cho bạn,
    // không có chip lọc gợi ý theo danh mục.
    await expect(page.getByTestId('home-brand-bar')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Thương hiệu', exact: true })).toHaveCount(0);
    const suggest = page.getByRole('region', { name: HOME_SUGGEST });
    await suggest.scrollIntoViewIfNeeded();
    await expect(suggest.getByText('Sản phẩm nổi bật').first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'Khám phá theo Thương hiệu' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Lọc gợi ý theo danh mục' })).toHaveCount(0);
    // Điện thoại: chuông hiện cả với khách như Mini App (trang Thông báo tự đòi đăng nhập); máy tính không có chuông cho khách.
    const phone = (page.viewportSize()?.width ?? 1280) < 768;
    await expect(page.getByRole('link', { name: /^Thông báo/ })).toHaveCount(phone ? 1 : 0);
    expect(api.callsTo('GET', '/me/purchased-items')).toHaveLength(0);

    await page.getByRole('region', { name: 'Danh mục', exact: true }).getByRole('button', { name: 'Dầu gội' }).click();
    await expect(page).toHaveURL(/\/danh-muc\/cham-soc-ca-nhan$/);
    await page.goBack();
    if (phone) {
      await page.getByRole('link', { name: 'Tìm sản phẩm', exact: true }).click();
      await expect(page).toHaveURL(/\/san-pham(\?focus=search)?$/);
    } else {
      // Máy tính chỉ giữ ô tìm của thanh đầu website; ô vỏ ở trang chủ chỉ có ở điện thoại.
      await expect(page.getByRole('link', { name: 'Tìm sản phẩm', exact: true })).toHaveCount(0);
    }
  });

  test('khách cũ đã đăng nhập: chuông có số chưa đọc, Mua lại gửi POST /cart/items addSource repurchase rồi sang giỏ', async ({ page, api }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec vẫn chạy, chỉ không có phiên khôi phục
      }
    });
    mockHome(api);
    mockCustomer(api);
    api.get('/me/wishlist/ids', []);
    api.post('/cart/items', { items: [], couponCode: null, subtotal: 65000, discount: 0, freeship: false, freeshipThreshold: 350000, itemCount: 1 });
    api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 350000, itemCount: 0 });

    await page.goto('/');
    await refetchStale(page, api, 'GET', '/products');
    await expect(page.getByRole('link', { name: 'Thông báo, 2 chưa đọc' })).toBeVisible();
    // Lưới Gợi ý chỉ tải khi gần khung nhìn; gợi ý cá nhân của khách đã đăng nhập đứng đầu lưới.
    await page.getByRole('region', { name: HOME_SUGGEST }).scrollIntoViewIfNeeded();
    await expect(page.getByRole('region', { name: HOME_SUGGEST }).getByText('Gợi ý riêng')).toBeVisible();
    const rail = page.getByRole('region', { name: 'Mua lại' });
    await expect(rail.getByText('Nước rửa chén')).toBeVisible();

    await rail.getByRole('button', { name: 'Mua lại' }).click();
    const addedCall = api.waitForCall('POST', '/cart/items');
    await page.getByRole('dialog', { name: 'Mua lại' }).getByRole('button', { name: 'Thêm vào giỏ (1)' }).click();
    const added = (await addedCall).body;
    expect(added).toEqual({ variationId: 'v1', quantity: 1, addSource: 'repurchase' });
    await expect(page).toHaveURL(/\/gio-hang/);
  });

  test('khách vãng lai không cookie, JS bị giữ: HTML đầu đã có khối Quà khách mới; Danh mục không xê dịch từ HTML đầu tới sau hydrate (≤ 2px)', async ({ page, api, request }) => {
    mockHome(api);
    // HTML đầu dựng từ cấu hình của DB e2e; trình duyệt phải nhận đúng cấu hình đó, nếu không chữ Quà khách mới đổi số dòng
    // (vd "đơn đầu tiên từ 199.000đ" so với "đơn từ 350.000đ") và Danh mục lệch vì dữ liệu mock chứ không vì bố cục.
    // Lấy theo URL trình duyệt gọi, không theo cổng mặc định.
    api.get('/config/public', async ({ request: browserRequest }) => (await request.get(browserRequest.url())).json());
    let openJs!: () => void;
    const jsHeld = new Promise<void>((resolve) => { openJs = resolve; });
    await page.route(/\/_next\/static\/.*\.js/, async (route) => {
      await jsHeld;
      await route.continue();
    });
    await page.goto('/', { waitUntil: 'commit' });
    const gift = page.getByRole('region', { name: 'Quà khách mới' });
    await expect(gift).toBeVisible();
    const giftHtml = await gift.innerText();
    const categories = page.getByRole('region', { name: 'Danh mục', exact: true });
    await expect(categories).toBeVisible();
    const firstHtml = (await categories.boundingBox())!.y;
    const shelfHtml = await shelfTop(page);
    openJs();
    await page.waitForLoadState('networkidle');
    await refetchStale(page, api, 'GET', '/products');
    await expect(gift).toBeVisible();
    expect(await gift.innerText()).toBe(giftHtml);
    const hydrated = (await categories.boundingBox())!.y;
    expect(Math.abs(hydrated - firstHtml), `Danh mục ${firstHtml}px (HTML đầu) → ${hydrated}px (sau hydrate)`).toBeLessThanOrEqual(2);
    expect(Math.abs((await shelfTop(page)) - shelfHtml), 'kệ Bán chạy xê dịch sau hydrate').toBeLessThanOrEqual(2);
  });

  test('API sản phẩm sập sau khi server đã có dữ liệu: lưới giữ nguyên, không hiện dải lỗi cấp trang', async ({ page, api }) => {
    // Dải lỗi cấp trang chỉ hiện khi Bán chạy chưa từng có dữ liệu (home-view pageDown); trang SSR luôn mang sẵn dữ liệu thật của DB e2e nên
    // trường hợp "sập hẳn từ đầu" chỉ kiểm được ở vitest (home-parts.spec), không dựng lại được qua mock phía trình duyệt.
    mockCatalog(api);
    api.get('/config/public', { freeshipThreshold: 350000, subscribeDiscountPct: 0.12 });
    api.get('/flash-sales/upcoming', []);
    api.get('/products', () => reply(503, { message: 'Máy chủ đang bận' }));
    await page.goto('/');
    // Kệ chỉ có trong HTML đầu khi DB e2e có từ 3 món bán chạy; không có thì kiểm phần còn lại (Danh mục luôn có ô "Tất cả").
    const best = page.getByRole('region', { name: 'Bán chạy nhất', exact: true });
    const categories = page.getByRole('region', { name: 'Danh mục', exact: true });
    await expect(categories).toBeVisible();
    const hadShelf = (await best.count()) > 0;
    await refetchStale(page, api, 'GET', '/products');
    await expect.poll(() => api.callsTo('GET', '/products').length).toBeGreaterThanOrEqual(2);
    await expect(page.getByRole('region', { name: 'Chưa tải được Trang chủ' })).toHaveCount(0);
    await expect(categories).toBeVisible();
    if (hadShelf) await expect(best).toBeVisible();
  });

  test('điện thoại 320px: không cuộn ngang', async ({ page, api }) => {
    mockHome(api);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    await refetchStale(page, api, 'GET', '/products');
    await expect(page.getByRole('region', { name: 'Bán chạy nhất', exact: true })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  for (const width of [375, 320]) {
    test(`điện thoại ${width}px: dòng "Đổi rác lấy quà" + lưới 8 icon dịch vụ 2×4 (Thực phẩm, Hoa tươi, Enzyme, Cẩm nang, Vườn Xanh, Đổi vỏ, Combo, Mã giảm giá), không tràn chữ, vùng chạm ≥44px`, async ({ page, api }) => {
      mockHome(api);
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/');
      const grid = page.getByTestId('shortcut-grid');
      await expect(grid.locator('.tubu-shortcut-cell')).toHaveCount(8);
      await expect(grid.getByTestId('home-recycle-row')).toContainText('Đổi rác lấy quà');
      // Mã giảm giá là một ô của lưới; không còn hộp "Thêm lối tắt".
      await expect(grid.getByRole('link', { name: /^Mã giảm giá/ })).toHaveCount(1);
      await expect(grid.getByRole('button', { name: 'Thêm lối tắt', exact: true })).toHaveCount(0);
      expect(await shortcutLabelProblems(page)).toEqual([]);
      expect(await homeHierarchyProblems(page, { retail: false })).toEqual([]);
      const heights = await grid.locator('.tubu-shortcut-cell').evaluateAll((els) =>
        els.map((el) => Math.round(el.getBoundingClientRect().height)),
      );
      expect(heights.length).toBe(8);
      for (const h of heights) expect(h).toBeGreaterThanOrEqual(44);
    });
  }
});

/**
 * Trang sản phẩm /san-pham/[slug] (00-ma-tran dòng 3). Phần server của Next (getProduct, gợi ý) gọi API thật nên không mock được:
 * spec lấy một sản phẩm có sẵn trong DB e2e và tự bỏ qua khi DB không có sản phẩm nào; mọi lời gọi từ trình duyệt đi qua mock.
 */
test.describe('Web khách: trang sản phẩm', () => {
  const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;

  async function firstProduct(request: import('@playwright/test').APIRequestContext) {
    const res = await request.get(`${API_ORIGIN}/api/products?limit=1`).catch(() => null);
    if (!res?.ok()) return null;
    const first = ((await res.json()) as { data?: { slug: string }[] }).data?.[0];
    if (!first) return null;
    const detail = await request.get(`${API_ORIGIN}/api/products/${encodeURIComponent(first.slug)}`);
    return detail.ok() ? ((await detail.json()) as { id: string; slug: string; variations: { id: string; stock: number }[] }) : null;
  }

  function mockPdp(api: MockApi, p: { slug: string; variations: { id: string; stock: number }[] }, over: { affiliate?: boolean; coupons?: unknown[] } = {}) {
    api.get('/flash-sales/active', []);
    api.get('/config/public', { freeshipThreshold: 350000, subscribeDiscountPct: 0.12 });
    api.get(`/products/${p.slug}/reviews/can-review`, { canReview: false });
    api.get(`/products/${p.slug}`, { variations: p.variations });
    api.get(`/products/${p.slug}/related`, []);
    api.get(`/products/${p.slug}/bought-together`, []);
    api.get('/products/for-you', []);
    api.get('/products', { data: [], meta: { page: 1, limit: 12, total: 0 } }); // "Có thể bạn cũng thích" của khách vãng lai: bán chạy công khai
    api.get(`/products/${p.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
    api.get('/me/wishlist/ids', []);
    api.get('/me/coupons', over.coupons ?? [
      { code: 'GIAM20', type: 'AMOUNT', value: 20000, minOrder: 100000, maxDiscount: null, endAt: '2027-01-01T00:00:00.000Z' },
    ]);
    api.get('/affiliate/me', { isAffiliate: over.affiliate === true });
    api.get('/me/addresses', [
      { id: 'a1', recipient: 'Nguyễn Văn An', phone: '0912345678', province: 'Hà Nội', district: '', ward: 'Phường Ba Đình', street: '12 Phố Huế', provinceCode: '84_VN01', districtCode: '', wardCode: '84_VN01_00004', isDefault: true },
    ]);
    api.get('/me/wallet', { walletBalance: 300000, cashbackPending: 0, commissionApproved: 0, commissionPending: 0 });
  }

  const signIn = (page: import('@playwright/test').Page) =>
    page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec vẫn chạy, chỉ không có phiên khôi phục
      }
    });

  test('khách chưa đăng nhập bấm Mở nhóm mua chung: sang đăng nhập kèm returnTo về đúng sản phẩm, không tạo nhóm', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockPdp(api, p!);
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    await page.goto(`/san-pham/${p!.slug}`);
    await page.getByRole('button', { name: /Mở nhóm mua chung/ }).click();
    await page.waitForURL(/\/dang-nhap/);
    expect(new URL(page.url()).searchParams.get('returnTo')).toBe(`/san-pham/${p!.slug}`);
    expect(api.callsTo('POST', '/group-buy')).toHaveLength(0);
  });

  test('đăng nhập: chép mã giảm giá, mở nhóm mua chung gửi {productId} rồi sang /mua-chung/:id', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    await signIn(page);
    mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123' }));
    mockPdp(api, p!);
    api.post('/group-buy', { id: 'g1' });
    api.get('/group-buy', [group('g1')]);
    api.get('/group-buy/g1', group('g1', { isOwner: true, joined: true }));
    await page.goto(`/san-pham/${p!.slug}`);
    await expect(page.getByRole('button', { name: /Ưu đãi/ })).toBeVisible();
    const call = async () => {
      const created = api.waitForCall('POST', '/group-buy');
      await page.getByRole('button', { name: /Mở nhóm mua chung/ }).click();
      return (await created).body;
    };
    expect(await call()).toEqual({ productId: p!.id });
    await expect(page).toHaveURL(/\/mua-chung\/g1(\?moi=1)?$/);
  });

  test('đặt định kỳ: sheet gửi đúng body tạo subscription và báo đơn đầu', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    const inStock = p?.variations.find((v) => v.stock > 0);
    test.skip(!p || !inStock, 'DB e2e chưa có sản phẩm còn hàng');
    await signIn(page);
    mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123' }));
    mockPdp(api, p!);
    api.post('/me/subscriptions', {
      id: 's1', quantity: 1, intervalWeeks: 4, status: 'ACTIVE', nextRunAt: '2026-11-07T00:00:00.000Z', productName: 'x',
      firstOrder: { id: 'o1', code: 'TB-1', status: 'CONFIRMED', paymentMethod: 'COD', total: 100000 },
    });
    await page.goto(`/san-pham/${p!.slug}`);
    // tubu-w47-01: lối Đặt định kỳ nằm trong chế độ "Định kỳ" của dải cách mua.
    await page.getByTestId('pdp-buy-modes').locator('[data-mode="subscribe"]').click();
    await page.getByTestId('pdp-subscribe-open').click();
    const dialog = page.getByRole('dialog', { name: /Đặt định kỳ/ });
    await dialog.getByRole('button', { name: '6 tuần' }).click();
    const created = api.waitForCall('POST', '/me/subscriptions');
    await dialog.getByRole('button', { name: 'Bắt đầu đặt định kỳ' }).click();
    const body = (await created).body as Record<string, unknown>;
    expect(body).toMatchObject({ quantity: 1, intervalWeeks: 6, addressId: 'a1', paymentMethod: 'COD' });
    expect(body).not.toHaveProperty('startDate');
    await expect(page.getByText(/Đã tạo lịch định kỳ và đơn đầu TB-1/)).toBeVisible();
  });

  test('điện thoại 320px: không cuộn ngang', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockPdp(api, p!);
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`/san-pham/${p!.slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('điện thoại 390px, khách đăng nhập có nhiều mã giảm giá: không cuộn ngang, nút chia sẻ trong màn', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    await signIn(page);
    mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123' }));
    const endAt = '2027-01-01T00:00:00.000Z';
    mockPdp(api, p!, {
      coupons: [
        { code: 'CHAOBANMOI15', type: 'PERCENT', value: 15, minOrder: 0, maxDiscount: 50000, endAt },
        { code: 'FREESHIPTUBU', type: 'FREESHIP', value: 0, minOrder: 199000, maxDiscount: null, endAt },
        { code: 'GIAM20', type: 'AMOUNT', value: 20000, minOrder: 100000, maxDiscount: null, endAt },
        { code: 'SINHNHATXANH', type: 'AMOUNT', value: 100000, minOrder: 1000000, maxDiscount: null, endAt },
      ],
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/san-pham/${p!.slug}`);
    // Mã gom về dòng "Ưu đãi ›"; mở hộp thoại thì mã dài nhất vẫn nằm gọn trong khung 390.
    await page.getByRole('button', { name: /Ưu đãi/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Mã giảm giá' });
    await expect(sheet.getByText('SINHNHATXANH')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const box = await page.getByRole('button', { name: 'Chia sẻ', exact: true }).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  });
});

const signedIn = (page: import('@playwright/test').Page) =>
  page.addInitScript(() => {
    try {
      localStorage.setItem('tubu_web_session', '1');
    } catch {
      // không có localStorage: spec vẫn chạy, chỉ không có phiên khôi phục
    }
  });

const group = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  product: { name: `Sản phẩm ${id}`, slug: `sp-${id}`, thumbnail: null },
  targetSize: 5, currentSize: 2, unitPrice: 80000, basePrice: 100000, discountPct: 20, status: 'OPEN',
  expiresAt: new Date(Date.now() + 3 * 3600_000).toISOString(), joined: false, isOwner: false, ...over,
});

const noHorizontalScroll = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('Web: yêu thích', () => {
  test('khách chưa đăng nhập: mời đăng nhập và không gọi /me/wishlist', async ({ page, api }) => {
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    await page.goto('/tai-khoan/yeu-thich');
    await expect(page.locator('#main-content').getByRole('link', { name: 'Đăng nhập', exact: true })).toHaveAttribute('href', '/dang-nhap?returnTo=%2Ftai-khoan%2Fyeu-thich');
    expect(api.callsTo('GET', '/me/wishlist')).toHaveLength(0);
  });

  test('đã đăng nhập: hiện lưới sản phẩm yêu thích; danh sách rỗng thì có lối khám phá', async ({ page, api }) => {
    await signedIn(page);
    mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' }));
    api.get('/flash-sales/active', []);
    api.get('/me/wishlist', [product(1), product(2)]);
    api.get('/me/wishlist/ids', [product(1).id, product(2).id]);
    await page.goto('/tai-khoan/yeu-thich');
    await expect(page.getByRole('heading', { level: 1, name: 'Sản phẩm yêu thích' })).toBeVisible();
    await expect(page.getByText('Sản phẩm 1')).toBeVisible();
    await expect(page.getByText('Sản phẩm 2')).toBeVisible();
  });

  test('danh sách rỗng: trạng thái trống dẫn sang /san-pham', async ({ page, api }) => {
    await signedIn(page);
    mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' }));
    api.get('/me/wishlist', []);
    await page.goto('/tai-khoan/yeu-thich');
    await expect(page.getByText('Chưa có sản phẩm yêu thích')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Khám phá sản phẩm' })).toHaveAttribute('href', '/san-pham');
  });
});

test.describe('Web: mua chung', () => {
  // Thẻ nhóm đọc Giờ vàng đang chạy để ghi giá "Mua một mình" hiện nay.
  test.beforeEach(({ api }) => {
    api.get('/flash-sales/active', []);
  });

  test('khách chưa đăng nhập: xem được danh sách, bấm Tham gia mua chung sang đăng nhập kèm returnTo, không gửi tham gia', async ({ page, api }) => {
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    api.get('/group-buy', [group('g1')]);
    // /dang-nhap lấy hotline từ cấu hình công khai; lời gọi này đôi khi xong trước khi ca kết thúc.
    api.get('/config/public', {});
    await page.goto('/mua-chung');
    await expect(page.getByRole('heading', { level: 1, name: 'Mua chung giá tốt' })).toBeVisible();
    await expect(page.getByText('2/5 người')).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: 'Đăng nhập', exact: true })).toHaveCount(1);
    await page.getByRole('button', { name: /Tham gia mua chung/ }).click();
    await page.waitForURL(/\/dang-nhap/);
    expect(new URL(page.url()).searchParams.get('returnTo')).toBe('/mua-chung');
    expect(api.callsTo('POST', '/group-buy/:id/join')).toHaveLength(0);
  });

  test('đã đăng nhập: tham gia gửi POST /group-buy/:id/join rồi báo đã tham gia', async ({ page, api }) => {
    await signedIn(page);
    mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123' }));
    api.get('/group-buy', [group('g1')]);
    api.post('/group-buy/g1/join', { joined: true, currentSize: 3, status: 'OPEN' });
    await page.goto('/mua-chung');
    const joined = api.waitForCall('POST', '/group-buy/g1/join');
    await page.getByRole('button', { name: /Tham gia mua chung/ }).click();
    await joined;
    await expect(page.getByText('Đã tham gia nhóm')).toBeVisible();
  });

  test('link mời /mua-chung/:id: nhóm được mời hiện đầu danh sách kèm biểu ngữ', async ({ page, api }) => {
    await signedIn(page);
    mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' }));
    api.get('/group-buy', [group('g1')]);
    api.get('/group-buy/g2', group('g2'));
    await page.goto('/mua-chung/g2');
    await expect(page.getByText('Bạn được mời vào nhóm này')).toBeVisible();
    // exact: khung "Tin mời sẽ gửi" của nhóm được mời (w24-03) cũng chứa tên sản phẩm ("Mua chung Sản phẩm g2 giảm 20%").
    await expect(page.getByText('Sản phẩm g2', { exact: true })).toBeVisible();
    await expect(page.getByText('Sản phẩm g1', { exact: true })).toBeVisible();
  });

  test('điện thoại 320px: không cuộn ngang', async ({ page, api }) => {
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    api.get('/group-buy', [group('g1', { product: { name: 'Một sản phẩm có tên rất dài để thử tràn ngang trên màn hình hẹp', slug: 'sp', thumbnail: null } })]);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/mua-chung');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('Web: nhãn hàng', () => {
  const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
  // Seed riêng (idempotent), không dựa vào a11y-shop.web.spec.ts chạy trước: chạy lẻ file này hay đổi thứ tự project vẫn có nhãn công khai.
  test.beforeAll(async () => assertSeededOnCi(await seedShopScreens()));

  const firstBrandSlug = (request: import('@playwright/test').APIRequestContext) => firstPublicBrandSlug(request, API_ORIGIN);

  test('đăng nhập: Theo dõi gửi POST rồi đổi thành Đang theo dõi; bấm lại gửi DELETE', async ({ page, api, request }) => {
    const slug = await firstBrandSlug(request);
    test.skip(!slug, 'DB e2e chưa có nhãn công khai nào');
    await signedIn(page);
    mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' }));
    // Phiên trả chậm như CI đang nghẽn: nút Theo dõi đã vẽ sẵn mà phiên còn 'loading' (bấm lúc này là noop). Không có khe này thì máy nhanh
    // không bao giờ tái hiện được lỗi, và bỏ bước chờ ở dưới thì ca vẫn xanh.
    await page.route('**/auth/refresh', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.fallback();
    });
    api.get('/me/wishlist/ids', []);
    api.get(`/brand/${slug}/follow-state`, { following: false, followerCount: 37 });
    api.get(`/brand/${slug}/share-to-earn`, { eligible: false });
    api.post(`/brand/${slug}/follow`, { following: true, followerCount: 38 });
    api.delete(`/brand/${slug}/follow`, { following: false, followerCount: 37 });
    await page.goto(`/brand/${slug}`);
    // Nút Theo dõi có sẵn trong HTML từ server (không aria-pressed) và vẫn không aria-pressed lúc phiên còn đang tải: bấm lúc đó thì click mất,
    // không có lời gọi POST (CI #113). Chỉ khi client đã hydrate, phiên đăng nhập xong và follow-state về thì mới có `aria-pressed="false"`
    // và số người theo dõi 37 (số từ mock, không phải số của máy chủ), nên chờ cả hai trước khi bấm. Playwright coi nút không có
    // aria-pressed là pressed=false, nên phải kiểm thuộc tính thật chứ không dùng bộ lọc `pressed`.
    await expect(page.getByText('37 người theo dõi', { exact: true })).toBeVisible();
    const follow = page.getByRole('button', { name: 'Theo dõi', exact: true });
    await expect(follow).toHaveAttribute('aria-pressed', 'false');
    // waitForCall chỉ tính lời gọi mới: đăng ký trước khi bấm, không thì mock trả ngay và lời gọi đã qua.
    const followed = api.waitForCall('POST', `/brand/${slug}/follow`);
    await follow.click();
    await followed;
    const following = page.getByRole('button', { name: 'Đang theo dõi', exact: true });
    await expect(following).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('38 người theo dõi', { exact: true })).toBeVisible();
    const unfollowed = api.waitForCall('DELETE', `/brand/${slug}/follow`);
    await following.click();
    await unfollowed;
    await expect(page.getByRole('button', { name: 'Theo dõi', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('37 người theo dõi', { exact: true })).toBeVisible();
  });

  test('khách chưa đăng nhập bấm Theo dõi: sang đăng nhập kèm returnTo về đúng trang nhãn', async ({ page, api, request }) => {
    const slug = await firstBrandSlug(request);
    test.skip(!slug, 'DB e2e chưa có nhãn công khai nào');
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    api.get('/config/public', {});
    await page.goto(`/brand/${slug}`);
    await page.getByRole('button', { name: 'Theo dõi' }).click();
    await page.waitForURL(/\/dang-nhap/);
    expect(new URL(page.url()).searchParams.get('returnTo')).toBe(`/brand/${slug}`);
    expect(api.callsTo('POST', `/brand/${slug}/follow`)).toHaveLength(0);
  });

  test('CTV đủ điều kiện: dải kiếm tiền mở sheet chia sẻ với link mang mã giới thiệu', async ({ page, api, request }) => {
    const slug = await firstBrandSlug(request);
    test.skip(!slug, 'DB e2e chưa có nhãn công khai nào');
    await signedIn(page);
    mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' }));
    api.get('/me/wishlist/ids', []);
    api.get(`/brand/${slug}/follow-state`, { following: false, followerCount: 3 });
    api.get(`/brand/${slug}/share-to-earn`, { eligible: true, maxAffiliateRate: 15, referralCode: 'AFF1', brandSlug: slug });
    await page.goto(`/brand/${slug}`);
    await page.getByRole('button', { name: /nhận tới 15% hoa hồng/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Chia sẻ thương hiệu' });
    await expect(dialog.getByText(new RegExp(`/brand/${slug}\\?ref=AFF1`)).first()).toBeVisible();
  });
});

// Điện thoại (< md): chạm thẻ nhãn mở tấm câu chuyện. Từ md: Master–Detail, bảng chi tiết nằm cạnh bản đồ nên không có tấm.
// File này chạy ở cả project Desktop Chrome và Pixel 7, nên mỗi ca tự đặt khổ màn.
test.describe('Web khách: Hành trình nguyên liệu /cau-chuyen', () => {
  // Nút nhãn trên bản đồ và thẻ nhãn trong lưới cùng mang tên "Le Plateau" + tỉnh nên tìm theo tên truy cập sẽ trúng hai nút (strict mode): chọn bằng data-testid.
  const MAP_LABEL = 'brand-map-label-leplateau';
  const CARD = 'brand-card-leplateau';
  const CTA_HREF = '/san-pham?q=Le+Plateau';
  // Chưa thương hiệu nào có trang riêng: nút trong tấm vẫn dẫn về danh sách lọc.
  test.beforeEach(({ api }) => { api.get('/brands', []); });

  test('điện thoại: chạm nhãn trên bản đồ mở tấm câu chuyện, nút dẫn tới /san-pham?q= theo từ khoá nhãn; bảng chi tiết cạnh bản đồ không hiện', async ({ page, api }) => {
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/cau-chuyen');
    await expect(page.getByRole('heading', { level: 1, name: 'Hành trình nguyên liệu' })).toBeVisible();
    await expect(page.getByTestId('brand-detail')).toBeHidden();
    await page.getByTestId(MAP_LABEL).click();
    const dialog = page.getByRole('dialog', { name: 'Le Plateau' });
    await expect(dialog.getByText(/Arabica Cầu Đất/)).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Khám phá sản phẩm Le Plateau' })).toHaveAttribute('href', CTA_HREF);
  });

  test('điện thoại: chạm thẻ nhãn trong lưới cũng mở tấm câu chuyện của nhãn đó', async ({ page, api }) => {
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/cau-chuyen');
    await page.getByTestId('brand-list').locator('summary').click();
    await page.getByTestId(CARD).click();
    const dialog = page.getByRole('dialog', { name: 'Le Plateau' });
    await expect(dialog.getByText(/Arabica Cầu Đất/)).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Khám phá sản phẩm Le Plateau' })).toHaveAttribute('href', CTA_HREF);
  });

  test('từ md: Master–Detail, bảng chi tiết nằm cạnh bản đồ ngay khi vào (nhãn đầu), chạm thẻ nhãn đổi bảng mà không mở hộp thoại', async ({ page, api }) => {
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/cau-chuyen');
    const detail = page.getByTestId('brand-detail');
    await expect(detail).toBeVisible();
    await expect(page.locator('[data-testid^="brand-card-"][data-active="true"]')).toHaveCount(1);
    await expect(detail.getByText(/Arabica Cầu Đất/)).toHaveCount(0);
    await page.getByTestId('brand-list').locator('summary').click();
    await page.getByTestId(CARD).click();
    await expect(page.getByTestId(CARD)).toHaveAttribute('data-active', 'true');
    await expect(detail.getByRole('heading', { name: 'Le Plateau' })).toBeVisible();
    await expect(detail.getByText(/Arabica Cầu Đất/)).toBeVisible();
    await expect(page.getByTestId('brand-detail-cta')).toHaveAttribute('href', CTA_HREF);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('từ md: chạm nhãn trên bản đồ chọn cùng nhãn với thẻ, không mở hộp thoại', async ({ page, api }) => {
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/cau-chuyen');
    await page.getByTestId(MAP_LABEL).click();
    await expect(page.getByTestId(MAP_LABEL)).toHaveAttribute('data-active', '');
    await expect(page.getByTestId(CARD)).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('brand-detail').getByRole('heading', { name: 'Le Plateau' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('từ md: ?brand=<id> mở sẵn bảng chi tiết của nhãn đó', async ({ page, api }) => {
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/cau-chuyen?brand=leplateau');
    await expect(page.getByTestId(CARD)).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('brand-detail').getByRole('heading', { name: 'Le Plateau' })).toBeVisible();
    await expect(page.getByTestId('brand-detail-cta')).toHaveAttribute('href', CTA_HREF);
  });

  test('điện thoại 320px: không cuộn ngang', async ({ page, api }) => {
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/cau-chuyen');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('Web khách: Trang chủ — chấm đỏ Ưu đãi, Cộng đồng, vùng chạm chip (điện thoại)', () => {
  const login = async (page: Page, api: MockApi) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec vẫn chạy
      }
    });
    await page.setViewportSize({ width: 375, height: 812 });
    mockHome(api);
    mockCustomer(api);
    api.get('/me/wishlist/ids', []);
    api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 350000, itemCount: 0 });
  };

  test('chưa điểm danh + mã sắp hết hạn: có chấm đỏ và đúng thẻ chen của ngày (lẻ khối Cộng đồng, chẵn Chẩn đoán tổ ấm); mở Ưu đãi rồi tab Mã của tôi thì còn chấm vì chưa điểm danh', async ({ page, api }) => {
    await login(page, api);
    mockHomeEngagement(api, { checkedIn: false, expiringInDays: 2 });
    // Lưới Gợi ý chỉ chen thẻ khi có từ HOME_INTERLEAVE_AFTER (4) thẻ: mock mặc định của mockHome chỉ có một món nên không thẻ chen nào hiện.
    api.get('/products', ({ call }) => {
      if (call.query.get('sort') === 'best_seller_30d') return pageOf(BEST_SELLERS, BEST_SELLERS.length, 1, 12);
      const grid = Array.from({ length: 10 }, (_, i) => product(31 + i, { name: `Gợi ý lưới ${i + 1}` }));
      return pageOf(grid, grid.length, 1, 20);
    });
    // Đợi lưới Gợi ý gửi hạt giống lên /products (có yêu cầu thật) trước khi đo thẻ chen.
    const seeds: string[] = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      const seed = url.searchParams.get('seed');
      if (seed && url.pathname.endsWith('/products')) seeds.push(seed);
    });
    await page.goto('/');
    const suggest = page.getByRole('region', { name: HOME_SUGGEST });
    await suggest.scrollIntoViewIfNeeded();
    await expect.poll(() => seeds.length).toBeGreaterThan(0);
    const community = page.getByRole('region', { name: 'Cộng đồng' });
    const quiz = page.getByTestId('home-quiz-card');
    await expect(suggest.getByTestId('suggest-interleave')).toHaveCount(1);
    // Thẻ chen của lưới Gợi ý luôn là Cộng đồng; thẻ Quiz là một phần của khối Game riêng (đứng trên lưới Gợi ý), chỉ MỘT thẻ ở cả trang.
    await expect(community).toBeVisible();
    // Cụm Game đứng dưới lưới Gợi ý và dựng khi neo của nó gần tới khung nhìn.
    await page.getByTestId('home-more-shelves').scrollIntoViewIfNeeded();
    await expect(quiz).toHaveCount(1);
    await expect(suggest.getByTestId('home-quiz-card')).toHaveCount(0);
    await expect(page.getByTestId('home-game-block').getByTestId('home-quiz-card')).toHaveCount(1);
    await expect(page.getByTestId('offers-dot')).toBeVisible();
    await page.getByRole('link', { name: /^Ưu đãi/ }).click();
    // Mã của tôi là một tab của Ưu đãi (mặc định mở Săn mã): phiếu sắp hết hạn chỉ hiện sau khi mở tab này.
    await hubTab(page, 'Mã của tôi').click();
    await expect(page.getByTestId('voucher-expiry').filter({ hasText: 'Còn 2 ngày' })).toBeVisible();
    await expect(page.getByTestId('offers-dot')).toBeVisible();
  });

  for (const checkedIn of [false, true]) {
    test(`Ưu đãi ${checkedIn ? 'đã' : 'chưa'} điểm danh: dải điểm danh mỏng về muộn không vẽ khung chờ, Nhận mã và Điểm Xanh không bị đẩy khi dải về`, async ({ page, api }) => {
      await login(page, api);
      let release!: () => void;
      let asked = false;
      const hold = new Promise<void>((resolve) => { release = resolve; });
      mockHomeEngagement(api, { checkedIn, expiringInDays: 2 });
      mockCollectable(api);
      api.get('/me/daily-check-in', async () => {
        asked = true;
        await hold;
        return checkInStatus(checkedIn);
      });
      await page.goto('/uu-dai');
      await expect(page.getByRole('region', { name: 'Nhận mã', exact: true })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Điểm Xanh của bạn', exact: true })).toBeVisible();
      await expect(page.getByTestId('offers-collect-loading')).toHaveCount(0);
      // Lời gọi đã tới máy chủ mock nhưng đang bị giữ (mock chỉ ghi cờ khi hàm chạy).
      await expect.poll(() => asked, { timeout: 10_000 }).toBe(true);
      // Dải chưa có dữ liệu thì không vẽ gì: không khung chờ, không thẻ điểm danh đầy đủ.
      const strip = page.getByRole('region', { name: checkedIn ? 'Hôm nay bạn đã điểm danh' : 'Hôm nay bạn chưa điểm danh', exact: true });
      await expect(page.getByRole('region', { name: /^Hôm nay bạn (chưa|đã) điểm danh$/ })).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'Điểm danh mỗi ngày', exact: true })).toHaveCount(0);
      await expect(page.getByTestId('daily-check-in')).toHaveCount(0);
      const top = async (name: string) => (await page.getByRole('region', { name, exact: true }).boundingBox())!.y;
      const collectY = await top('Nhận mã');
      const pointsY = await top('Điểm Xanh của bạn');
      release();
      await expect(strip).toBeVisible();
      await expect(strip.getByText('Mở Vườn Xanh')).toBeVisible();
      expect(await top('Nhận mã'), 'Nhận mã bị đẩy khi dải về').toBeCloseTo(collectY, 0);
      expect(await top('Điểm Xanh của bạn'), 'Điểm Xanh bị đẩy khi dải về').toBeCloseTo(pointsY, 0);
    });
  }

  test('đã điểm danh + mã sắp hết hạn: chấm đỏ chỉ tắt khi mở tab Mã của tôi, mở tab Săn mã (mặc định) thì còn', async ({ page, api }) => {
    await login(page, api);
    mockHomeEngagement(api, { checkedIn: true, expiringInDays: 2 });
    await page.goto('/');
    await expect(page.getByTestId('offers-dot')).toBeVisible();
    await page.getByRole('link', { name: /^Ưu đãi/ }).click();
    // Tab Săn mã không cho khách thấy ví nên chưa tính là "đã xem" mã sắp hết hạn: chờ trang Ưu đãi dựng xong rồi chấm vẫn còn.
    await expect(page.getByRole('region', { name: 'Điểm Xanh của bạn', exact: true })).toBeVisible();
    await expect(page.getByTestId('offers-dot')).toBeVisible();
    await hubTab(page, 'Mã của tôi').click();
    await expect(page.getByTestId('voucher-expiry').filter({ hasText: 'Còn 2 ngày' })).toBeVisible();
    await expect(page.getByTestId('offers-dot')).toHaveCount(0);
  });

  test('đã đăng nhập: khi biết có phiên, dòng Đổi rác lấy quà và hàng 4 ô lối tắt vẫn đủ (không bị gỡ giữa chừng), không có chip Thương hiệu', async ({ page, api }) => {
    await login(page, api);
    mockHomeEngagement(api, { checkedIn: true, expiringInDays: null });
    await page.goto('/');
    // login() chỉ đặt cờ phiên trong localStorage (không có cookie) nên HTML đầu là bản khách vãng lai; khi biết có phiên, các khối dưới
    // thẻ thành viên đổi sang khung chờ rồi dựng lại. Đo lối tắt trước lúc đó thì đo vào khối sắp bị gỡ.
    await expect(page.getByText('Chào An')).toBeVisible();
    await expect(page.getByTestId('home-settling')).toHaveCount(0);
    const grid = page.getByTestId('shortcut-grid');
    await expect(grid.getByTestId('home-recycle-row')).toBeVisible();
    // Ô Giờ vàng theo suất Giờ vàng mà máy chủ dựng sẵn từ DB e2e: ca này đo hình học, không đo luật có/không ô Giờ vàng.
    const retail = (await grid.locator('[data-pillar="retail"]').count()) > 0;
    expect(await homeHierarchyProblems(page, { retail })).toEqual([]);
    await expect(page.getByTestId('home-brand-bar')).toHaveCount(0);
  });

  test('khách cũ đã nhớ "returning", /auth/refresh chậm 3s: Danh mục không xê dịch từ lúc đầu tới sau đăng nhập (≤ 2px)', async ({ page, api }) => {
    await login(page, api);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_home_kind', JSON.stringify({ userId: 'u1', kind: 'returning' }));
        localStorage.setItem('tubu_home_todo_rows', JSON.stringify({ userId: 'u1', rows: 1 }));
      } catch {
        // không có localStorage: spec vẫn chạy
      }
    });
    api.get('/orders/active-count', { count: 1 });
    api.get('/orders/home-todo', {
      pending: null,
      shipping: { order: makeOrder({ code: 'TUBU-SHIP-W', status: 'SHIPPING', paymentStatus: 'PAID' }), total: 1 },
      processing: null,
    });
    const user = {
      id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
      pointsBalance: 60, pointsConvertedBalance: 0, walletBalance: 0,
    };
    api.post('/auth/refresh', async () => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return { accessToken: 'e2e-token', user };
    });
    await page.goto('/');
    const categories = page.getByRole('region', { name: 'Danh mục', exact: true });
    await expect(categories).toBeVisible();
    await expect(page.getByTestId('member-card-loading')).toBeVisible();
    const before = (await categories.boundingBox())!.y;
    const shelfBefore = await shelfTop(page);
    // Có đơn đang giao: dải ngữ cảnh 64px đổi từ khung chờ sang Việc cần làm (không phải thẻ thành viên), cùng chiều cao.
    await expect(page.getByRole('region', { name: 'Việc cần làm' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('region', { name: 'Mua lại' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('member-card-loading')).toHaveCount(0);
    const after = (await categories.boundingBox())!.y;
    expect(Math.abs(after - before), `Danh mục ${before}px → ${after}px`).toBeLessThanOrEqual(2);
    expect(Math.abs((await shelfTop(page)) - shelfBefore), 'kệ Bán chạy xê dịch sau đăng nhập').toBeLessThanOrEqual(2);
  });

  test('Đổi rác tạm dừng nhưng còn yêu cầu mở: Trang chủ giữ lối vào "Yêu cầu của tôi" qua /waste/me/open-count, không gọi /waste/me', async ({ page, api }) => {
    await login(page, api);
    mockHomeEngagement(api, { checkedIn: true, expiringInDays: null });
    api.get('/waste/me/open-count', { count: 1 });
    // Cấu hình Đổi rác do test đặt, không phụ thuộc giá trị trong DB gate lúc chạy.
    api.get('/config/public', { freeshipThreshold: 350000, subscribeDiscountPct: 0.12, waste: { enabled: false, dropoff: false, mailin: false, pickup: false } });
    await page.goto('/');
    // Dòng Đổi rác phía trên lưới lối tắt đổi sang theo dõi yêu cầu đang mở (không còn ô Đổi rác trong hàng).
    const recycleRow = page.getByTestId('home-recycle-row');
    await expect(recycleRow).toHaveAttribute('href', '/doi-rac/yeu-cau', { timeout: 15_000 });
    await expect(recycleRow).toContainText('Yêu cầu của tôi');
    expect(api.callsTo('GET', '/waste/me')).toHaveLength(0);
  });

  for (const width of [375, 320]) {
    test(`kệ Mua lại 1 món ${width}px: một dòng cao 88px cho tên ngắn lẫn dài, nút "Mua lại" nằm trong dòng, trang không tràn ngang`, async ({ page, api }) => {
      await login(page, api);
      await page.setViewportSize({ width, height: 812 });
      const heights: number[] = [];
      for (const name of ['An', 'Nước Rửa Chén Sinh Học Tubu Hương Chanh Gừng Loại Đậm Đặc 500ml Chai Lớn']) {
        api.get('/me/purchased-items', { items: [{ ...PURCHASED, productName: name }], nextCursor: null });
        await page.goto('/');
        const line = page.getByTestId('rebuy-line');
        await expect(line).toBeVisible({ timeout: 15_000 });
        const lineBox = (await line.boundingBox())!;
        const button = (await line.getByRole('button', { name: 'Mua lại' }).boundingBox())!;
        expect(button.y, 'nút lệch khỏi dòng').toBeGreaterThanOrEqual(lineBox.y);
        expect(button.y + button.height, 'nút lệch khỏi dòng').toBeLessThanOrEqual(lineBox.y + lineBox.height);
        expect(button.x + button.width, `nút tràn phải ở ${width}px`).toBeLessThanOrEqual(width);
        expect(await noHorizontalScroll(page)).toBeLessThanOrEqual(0);
        heights.push(lineBox.height);
      }
      expect(heights, 'dòng Mua lại luôn cao 88px dù tên dài').toEqual([88, 88]);
    });
  }

  test('dải Mua lại món quen 3 món 375px: thẻ đầu lề trái 12px, rộng 128px, cao 232px như Mini App', async ({ page, api }) => {
    await login(page, api);
    mockHomeEngagement(api);
    api.get('/me/purchased-items', {
      items: [1, 2, 3].map((n) => ({ ...PURCHASED, variationId: `v${n}`, productId: `p${n}` })),
      nextCursor: null,
    });
    await page.goto('/');
    const strip = page.getByTestId('quick-reorder');
    await expect(strip).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('quick-reorder-card')).toHaveCount(3);
    const section = (await strip.boundingBox())!;
    const card = (await page.getByTestId('quick-reorder-card').first().boundingBox())!;
    expect({ left: card.x, width: card.width, height: card.height }).toEqual({ left: 12, width: 128, height: 232 });
    // Thẻ nằm dưới tiêu đề khối, trong khung của dải.
    expect(card.y).toBeGreaterThan(section.y);
    expect(card.y + card.height).toBeLessThanOrEqual(section.y + section.height);
    expect(await noHorizontalScroll(page)).toBeLessThanOrEqual(0);
  });

  for (const withCookie of [true, false]) {
    test(`${withCookie ? 'có' : 'không có'} cookie phiên: HTML server đã có thanh đáy, hydrate không lỗi (không pageerror, không "hydrat")`, async ({ page, api, request, baseURL }) => {
      await login(page, api);
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (/hydrat|Minified React error/i.test(m.text())) problems.push(`console ${m.type()}: ${m.text()}`);
      });
      const cookie = withCookie ? 'tubu_web_session=1; tubu_home_hint=returning-1' : '';
      const html = await (await request.get('/', { headers: cookie ? { cookie } : {} })).text();
      expect(html, 'HTML server thiếu thanh đáy').toContain('aria-label="Thanh điều hướng dưới"');
      if (withCookie) {
        await page.context().addCookies([
          { name: 'tubu_web_session', value: '1', url: baseURL! },
          { name: 'tubu_home_hint', value: 'returning-1', url: baseURL! },
        ]);
      }
      await page.goto('/');
      await expect(page.getByRole('navigation', { name: 'Thanh điều hướng dưới' })).toBeVisible({ timeout: 15_000 });
      await page.waitForLoadState('networkidle');
      expect(problems).toEqual([]);
    });
  }

  test('HTML server theo cookie: có cookie phiên thì khối đầu là khung chờ khách cũ (không Bán chạy); không cookie thì bản khách mới', async ({ request }) => {
    const order = async (cookie?: string) => {
      const html = await (await request.get('/', { headers: cookie ? { cookie } : {} })).text();
      return { html, blocks: Array.from(html.matchAll(/data-home-block="(\w+)"/g)).map((m) => m[1]!) };
    };
    const returning = await order('tubu_web_session=1; tubu_home_hint=returning-1');
    // Danh mục, dải ngữ cảnh (khung chờ "member") rồi Bán chạy: Danh mục và Bán chạy giống nhau ở khách mới lẫn khách cũ nên HTML đầu dựng thật.
    expect(returning.blocks.slice(0, 4)).toEqual(['search', 'categories', 'member', 'bestSellers']);
    expect(returning.blocks).toContain('purchased');
    expect(returning.blocks.indexOf('bestSellers')).toBeLessThan(returning.blocks.indexOf('purchased'));
    expect(returning.blocks.indexOf('purchased')).toBeLessThan(returning.blocks.indexOf('shortcuts'));
    expect(returning.html).toContain('data-testid="member-card-loading"');
    const fresh = await order();
    expect(fresh.blocks).toContain('bestSellers');
    expect(fresh.blocks).not.toContain('purchased');
    expect(fresh.html).not.toContain('data-testid="member-card-loading"');
    // Có phiên mà máy chưa nhớ loại khách: chưa biết có kệ Mua lại hay không, nên dưới dải ngữ cảnh là một khung chờ chung thay vì dựng Bán chạy rồi bị chen.
    const unknown = await order('tubu_web_session=1');
    expect(unknown.html).toContain('data-testid="member-card-loading"');
    expect(unknown.blocks).toContain('settling');
    expect(unknown.blocks).not.toContain('bestSellers');
    expect(unknown.blocks).not.toContain('purchased');
  });

  test('có cookie phiên, JS bị giữ, /auth/refresh chậm 3s: Danh mục không xê dịch từ HTML đầu tiên (trước hydrate) tới sau đăng nhập (≤ 2px)', async ({ page, api, baseURL }) => {
    await login(page, api);
    await page.context().addCookies([
      { name: 'tubu_web_session', value: '1', url: baseURL! },
      { name: 'tubu_home_hint', value: 'returning-1', url: baseURL! },
    ]);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_home_kind', JSON.stringify({ userId: 'u1', kind: 'returning' }));
        localStorage.setItem('tubu_home_todo_rows', JSON.stringify({ userId: 'u1', rows: 1 }));
      } catch {
        // không có localStorage: spec vẫn chạy
      }
    });
    api.get('/orders/active-count', { count: 1 });
    api.get('/orders/home-todo', {
      pending: null,
      shipping: { order: makeOrder({ code: 'TUBU-SHIP-W', status: 'SHIPPING', paymentStatus: 'PAID' }), total: 1 },
      processing: null,
    });
    const user = {
      id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
      pointsBalance: 60, pointsConvertedBalance: 0, walletBalance: 0,
    };
    api.post('/auth/refresh', async () => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return { accessToken: 'e2e-token', user };
    });
    let openJs!: () => void;
    const jsHeld = new Promise<void>((resolve) => { openJs = resolve; });
    await page.route(/\/_next\/static\/.*\.js/, async (route) => {
      await jsHeld;
      await route.continue();
    });
    await page.goto('/', { waitUntil: 'commit' });
    const categories = page.getByRole('region', { name: 'Danh mục', exact: true });
    await expect(categories).toBeVisible();
    await expect(page.getByTestId('member-card-loading')).toBeVisible();
    const firstHtml = (await categories.boundingBox())!.y;
    const shelfHtml = await shelfTop(page);
    openJs();
    await expect(page.getByRole('region', { name: 'Việc cần làm' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('region', { name: 'Mua lại' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('member-card-loading')).toHaveCount(0);
    const settled = (await categories.boundingBox())!.y;
    expect(Math.abs(settled - firstHtml), `Danh mục ${firstHtml}px (HTML đầu) → ${settled}px (sau đăng nhập)`).toBeLessThanOrEqual(2);
    expect(Math.abs((await shelfTop(page)) - shelfHtml), 'kệ Bán chạy xê dịch sau đăng nhập').toBeLessThanOrEqual(2);
  });

  test('thẻ thành viên: lời chào dùng tên gọi (từ cuối); tên gọi một từ rất dài cắt "…" trên một dòng, thẻ cao bằng thẻ tên ngắn (≤ 2px), không tràn ngang', async ({ page, api }) => {
    await login(page, api);
    api.get('/me/loyalty', {
      tier: { id: 't1', name: 'Hạt Giống', multiplier: 1, perks: null }, pointsBalance: 1800, pointsConvertedBalance: 0, tierPoints: 1800,
      tiers: [{ id: 't1', name: 'Hạt Giống', minPoints: 0, multiplier: 1 }, { id: 't2', name: 'Mầm Xanh', minPoints: 3000, multiplier: 1.2 }],
      nextTier: { id: 't2', name: 'Mầm Xanh', minPoints: 3000, pointsToGo: 1200 },
    });
    const heights: number[] = [];
    const names = ['An', 'Nguyễn Thị Phương Thảo Nguyên Vũ Khánh Linh Trần Gia Bảo', `Trần ${'Anh'.repeat(20)}`];
    for (const name of names) {
      api.post('/auth/refresh', {
        accessToken: 'e2e-token',
        user: { id: 'u1', fullName: name, referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER', pointsBalance: 60, pointsConvertedBalance: 0, walletBalance: 0 },
      });
      await page.goto('/');
      const card = page.getByRole('region', { name: 'Thẻ thành viên' });
      await expect(card).toContainText('1.800', { timeout: 15_000 });
      const given = name.split(' ').pop()!;
      await expect(card).toContainText(`Chào ${given}`);
      if (name.includes(' ')) await expect(card).not.toContainText('Trần');
      heights.push((await card.boundingBox())!.height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    }
    for (const [i, h] of heights.entries()) expect(Math.abs(h - heights[0]!), `thẻ tên ngắn ${heights[0]}px vs tên ${names[i]} ${h}px`).toBeLessThanOrEqual(2);
  });
});

test.describe('Web khách: trang thương hiệu và gian hàng theo khung shop', () => {
  const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
  test.beforeAll(async () => assertSeededOnCi(await seedShopScreens()));
  const phone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

  /** Thương hiệu công khai đầu tiên và tổng sản phẩm của nó (phân trang thật, 20 mỗi trang). */
  async function brandWithTotal(request: import('@playwright/test').APIRequestContext) {
    const slug = await firstPublicBrandSlug(request, API_ORIGIN);
    if (!slug) return null;
    const res = await request.get(`${API_ORIGIN}/api/brand/public/${slug}/products?page=1&limit=20`).catch(() => null);
    if (!res?.ok()) return null;
    return { slug, total: ((await res.json()) as { meta: { total: number } }).meta.total };
  }

  test('thương hiệu: tab Sản phẩm là lưới có sắp xếp; điện thoại "Xem thêm", từ lg phân trang số (khi hơn 20 món)', async ({ page, api, request }) => {
    const brand = await brandWithTotal(request);
    test.skip(!brand || brand.total === 0, 'DB e2e chưa có thương hiệu công khai nào có sản phẩm');
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    api.get('/config/public', {});
    // Tab Sản phẩm tải trang từ trình duyệt: chuyển sang API thật để ca vẫn rẽ nhánh theo tổng sản phẩm thật (brandWithTotal).
    api.get(`/brand/public/${brand!.slug}/products`, async ({ call }) => {
      const res = await request.get(`${API_ORIGIN}/api/brand/public/${brand!.slug}/products?${call.query.toString()}`);
      return reply(res.status(), await res.json());
    });
    await page.goto(`/brand/${brand!.slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('tab', { name: /^Sản phẩm/ }).click();
    await expect(page.getByRole('group', { name: 'Sắp xếp' })).toBeVisible();
    const more = page.getByRole('button', { name: 'Xem thêm', exact: true });
    const pager = page.getByRole('navigation', { name: 'Phân trang' });
    if (brand!.total <= 20) {
      await expect(more).toHaveCount(0);
      await expect(pager).toHaveCount(0);
    } else if (phone(page)) {
      await expect(more).toBeVisible();
      await expect(pager).toHaveCount(0);
    } else {
      await expect(pager).toBeVisible();
      await expect(more).toHaveCount(0);
      await expect(pager.getByRole('button', { name: 'Trang 1' })).toHaveAttribute('aria-current', 'page');
    }
  });

  test('thương hiệu: tên shop trên thanh đầu chỉ ở điện thoại; không còn bìa gradient', async ({ page, api, request }) => {
    const brand = await brandWithTotal(request);
    test.skip(!brand, 'DB e2e chưa có thương hiệu công khai nào');
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    api.get('/config/public', {});
    await page.goto(`/brand/${brand!.slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    const bar = page.getByTestId('shop-top-bar');
    if (phone(page)) await expect(bar).toBeAttached();
    else await expect(bar).toBeHidden();
    expect(await page.locator('main [style*="linear-gradient"]').count()).toBe(0);
  });

  test('đầu shop gọn: avatar cạnh tên, bìa (nếu có) nằm trên, tab ngay dưới, dải cam kết sau món đầu', async ({ page, api, request }) => {
    const res = await request.get(`${API_ORIGIN}/api/storefront/public-list`).catch(() => null);
    const slug = res?.ok() ? ((await res.json()) as { slug: string }[]).find((s) => !s.slug.startsWith(MERCHANT_SEED_PREFIX))?.slug : undefined;
    test.skip(!slug, 'DB e2e chưa có gian hàng công khai nào');
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    api.get('/config/public', {});
    await page.goto(`/s/${slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
    const avatar = await box('[data-testid="shop-avatar"]');
    const name = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
    expect(name.x, 'tên nằm bên phải avatar').toBeGreaterThanOrEqual(avatar.x + avatar.width);
    expect(Math.abs(name.y - avatar.y), 'tên cùng hàng với avatar').toBeLessThan(40);
    if (await page.getByTestId('shop-cover').count()) {
      const cover = await box('[data-testid="shop-cover"]');
      expect(avatar.y, 'avatar không đè bìa').toBeGreaterThanOrEqual(cover.y + cover.height);
    }
    const tabs = (await page.getByRole('tablist').boundingBox())!;
    expect(tabs.y).toBeGreaterThanOrEqual(avatar.y + avatar.height);
    const trust = (await page.getByRole('region', { name: 'Cam kết của gian hàng' }).boundingBox())!;
    // Kệ ít món vẽ hai bản (kệ và lưới từ lg), bản đang ẩn không có khung.
    const tile = (await page.locator('main [data-ds="product-tile"], main [data-ds="product-line"]').filter({ visible: true }).first().boundingBox())!;
    expect(tile.y, 'món nằm trên dải cam kết').toBeLessThan(trust.y);
  });

  test('gian hàng công khai: h1 tên shop, tab Shop và Sản phẩm, không bậc thấp nhất, không bìa gradient', async ({ page, api, request }) => {
    const res = await request.get(`${API_ORIGIN}/api/storefront/public-list`).catch(() => null);
    const slug = res?.ok() ? ((await res.json()) as { slug: string }[]).find((s) => !s.slug.startsWith(MERCHANT_SEED_PREFIX))?.slug : undefined;
    test.skip(!slug, 'DB e2e chưa có gian hàng công khai nào');
    api.post('/auth/refresh', reply(401, { message: 'Chưa đăng nhập' }));
    api.get('/config/public', {});
    await page.goto(`/s/${slug}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('tab', { name: 'Shop', selected: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Sản phẩm/ })).toBeVisible();
    await expect(page.getByTestId('shop-avatar')).toBeVisible();
    expect(await page.locator('main [style*="linear-gradient"]').count()).toBe(0);
  });
});
