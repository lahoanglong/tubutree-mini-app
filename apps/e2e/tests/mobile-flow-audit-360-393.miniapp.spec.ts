import type { Page } from '@playwright/test';
import { test, expect, makeUser, mockSession, publicConfig, type MockApi } from './support/mock-api';
import { CATALOG, mockDiscovery, toCard } from './support/discovery-mocks';
import { blockingViolations, runAxe } from './support/axe';
import { sweepPage } from './support/flow-sweep';
import { mockFooterCart } from './support/cart-footer-mocks';
import { mockWorld } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { mockWheel } from './support/event-wheel-mocks';
import { miniPath } from './support/pre-submit';

/**
 * Luồng mua chính của Mini App ở hai khổ điện thoại phổ biến nhất (360px Android nhỏ, 393px iPhone 15/Pixel): Trang chủ, gian khu Thực phẩm, chi tiết sản phẩm,
 * Giỏ, Thanh toán, Vòng quay. Mỗi màn: không phần tử nào tràn ngang khỏi khung, mọi điều khiển đạt vùng chạm 44×44px, không điều khiển nào thiếu tên đọc được,
 * axe WCAG AA không còn lỗi serious/critical. API mock toàn bộ nên chạy được không cần DB.
 */
const WIDTHS = [360, 393] as const;
const ZONE_SLUG = 'an-ngon';

interface Screen {
  name: string;
  path: string;
  ready: string;
  setup(api: MockApi, page: Page): Promise<void> | void;
}

const zoneStorefront = {
  id: 'sf-zone', slug: ZONE_SLUG, type: 'MERCHANT', isPartner: true, title: 'Thực phẩm tươi Chợ Deli giao trong ngày', headerNote: null, ownerTier: null,
  avatarUrl: null, coverUrl: null, theme: 'default', referralCode: null,
  collections: [{
    id: 'c-rau', title: 'Rau củ quả tươi sạch theo mùa', kind: 'NORMAL', layout: 'GRID', comboDiscountPct: null,
    items: CATALOG.slice(0, 6).map((p, i) => ({
      id: `z-${p.id}`, note: null, variationId: null,
      product: { ...p, name: i === 0 ? 'Rau muống hữu cơ Đà Lạt tươi sạch giao trong ngày bó lớn 500g' : p.name, isFeatured: false, inStock: true },
    })),
  }],
};

const SCREENS: Screen[] = [
  { name: 'Trang chủ', path: '/', ready: '[data-ds="product-tile"]', setup: (api) => { mockDiscovery(api, { returning: true }); api.get('/flash-sales/active', []); } },
  {
    name: 'Gian khu Thực phẩm', path: `/s/${ZONE_SLUG}`, ready: '[data-zone-market]',
    setup: (api) => {
      mockSession(api, makeUser({ id: 'u-zone', fullName: 'Khách khu' }));
      api.get('/config/public', publicConfig({ zoneCards: [{ key: 'food', slug: ZONE_SLUG }], zoneCutoff: '10:00', foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' } }));
      api.get('/storefront/public/:slug', zoneStorefront);
      // Lưới khu đọc GET /products?storefront=<slug>&inStock=true (useZoneCatalog), không đọc collections của gian.
      const zoneCards = zoneStorefront.collections[0]!.items.map((it, i) => ({ ...toCard(CATALOG[i]!), name: it.product.name, inStock: true }));
      api.get('/products', ({ call }) =>
        call.query.get('storefront') === ZONE_SLUG ? { data: zoneCards, meta: { page: 1, limit: zoneCards.length, total: zoneCards.length } } : { data: [], meta: { page: 1, limit: 20, total: 0 } },
      );
      api.get('/flash-sales/active', []);
      api.get('/me/wishlist/ids', []);
      api.allowUnmocked('POST /events', 'POST /affiliate/touch', 'GET /me/coupons', 'GET /affiliate/me', 'GET /cart');
    },
  },
  { name: 'Chi tiết sản phẩm', path: `/product/${CATALOG[0]!.slug}`, ready: 'button:enabled:visible:has-text("Mua ngay")', setup: (api) => mockDiscovery(api) },
  {
    name: 'Giỏ', path: '/cart', ready: '[data-testid="sticky-bar"]',
    setup: (api) => { mockSession(api, makeUser({ id: 'u-cart', fullName: 'Khách giỏ' })); mockFooterCart(api, { lines: 3, deals: true, unit: 1_234_000 }); api.allowUnmocked(); },
  },
  {
    name: 'Thanh toán', path: '/checkout', ready: 'button:has-text("Đặt hàng")',
    setup: async (api, page) => { await mockWorld(api, page, 'miniapp', FLOW_PLAIN, Promise.resolve()); },
  },
  {
    name: 'Vòng quay', path: '/quay-qua', ready: 'text=Vòng quay Giáng Sinh 2026',
    setup: (api) => { mockSession(api, makeUser({ id: 'u-wheel' })); mockWheel(api); api.allowUnmocked(); },
  },
];

test.describe('bộ quét cả trang: bài tự kiểm', () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test('nút 30px và chữ bị cắt nằm dưới đáy trang (ngoài khung đầu) thì bị bắt', async ({ page, api }) => {
    const home = SCREENS[0]!;
    await home.setup(api, page);
    await page.goto(miniPath(home.path));
    await expect(page.locator(home.ready).first()).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => {
      const host = document.querySelector('.zaui-page') ?? document.body;
      host.insertAdjacentHTML('beforeend', '<button id="sweep-probe-tap" style="width:30px;height:30px;margin:24px">x</button><p id="sweep-probe-clip" style="width:80px;white-space:nowrap;overflow:hidden">Chữ rất dài bị cắt mất phần sau không có dấu ba chấm</p>');
    });
    const sweep = await sweepPage(page);
    expect(sweep.taps.some((t) => t.includes('"x"'))).toBe(true);
    expect(sweep.textClip.some((t) => t.includes('Chữ rất dài bị cắt'))).toBe(true);
  });

  test('chữ bị cắt ở đầu và giữa trang, chữ trong span, hộp con tràn hộp cha: đều bị bắt dù có nút ở đáy', async ({ page, api }) => {
    const home = SCREENS[0]!;
    await home.setup(api, page);
    await page.goto(miniPath(home.path));
    await expect(page.locator(home.ready).first()).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => {
      const host = document.querySelector('.zaui-page') ?? document.body;
      const clip = (id: string, text: string) => `<p id="${id}" style="width:80px;white-space:nowrap;overflow:hidden">${text}</p>`;
      host.insertAdjacentHTML('afterbegin', clip('c-top', 'Đầu trang chữ dài bị cắt mất phần sau'));
      const kids = Array.from(host.children);
      kids[Math.floor(kids.length / 2)]!.insertAdjacentHTML(
        'afterend',
        clip('c-mid', 'Giữa trang chữ dài bị cắt mất phần sau') +
          '<div style="width:80px;overflow:hidden"><span style="white-space:nowrap">Trong span chữ dài bị cắt mất phần sau</span></div>' +
          '<div style="width:80px;overflow:hidden"><div style="width:240px">Hộp con rộng hơn hộp cha bị cắt mất</div></div>',
      );
      host.insertAdjacentHTML('beforeend', '<button style="width:30px;height:30px;margin:24px">y</button>');
    });
    const clips = (await sweepPage(page)).textClip.join('\n');
    for (const t of ['Đầu trang chữ dài', 'Giữa trang chữ dài', 'Trong span chữ dài', 'Hộp con rộng hơn']) expect(clips).toContain(t);
  });
});

for (const width of WIDTHS) {
  test.describe(`Mini App ${width}px: luồng Trang chủ → Khu → Chi tiết → Giỏ → Thanh toán → Vòng quay`, () => {
    test.use({ viewport: { width, height: 800 } });

    for (const screen of SCREENS) {
      test(screen.name, async ({ page, api }) => {
        await screen.setup(api, page);
        await page.goto(miniPath(screen.path));
        await expect(page.locator(screen.ready).first()).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);

        const sweep = await sweepPage(page);
        const axe = blockingViolations('miniapp', `${screen.name} ${width}`, await runAxe(page));
        expect({ ...sweep, axe }).toEqual({ overflow: [], stickyBar: [], taps: [], unnamed: [], textClip: [], axe: [] });
      });
    }
  });
}
