import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect, type MockApi } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';
import { blockingViolations, runAxe } from './support/axe';
import { mockBuyer, seedSession } from './support/a11y-buyer';
import { assertSeededOnCi, seedShopScreens } from './support/a11y-db';
import { sweepPage } from './support/flow-sweep';
import { mockWorld } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { mockWheel } from './support/event-wheel-mocks';

/**
 * Bản web của mobile-flow-audit-360-393.miniapp.spec.ts: cùng luồng Trang chủ → Khu Thực phẩm → Chi tiết → Giỏ → Thanh toán → Vòng quay ở 360px và 393px,
 * cùng các phép đo (tràn ngang, thanh đáy, vùng chạm 44px, điều khiển có tên, chữ bị cắt, axe serious/critical). Chỉ chạy ở project "Web Customer Mobile"
 * (playwright.config.ts loại tệp khỏi project máy tính).
 * Trang chủ và chi tiết sản phẩm do máy chủ web dựng từ API thật (DB tạm của web-gate/CI); giỏ, thanh toán, vòng quay mock ở trình duyệt.
 * Khu Thực phẩm chỉ có khi cờ zones.food_enabled bật: lượt web thường trang 404 và ca bỏ qua; lượt cờ bật của scripts/web-env-gate.sh (E2E_ZONES_ON=1) đo khu.
 */
const WIDTHS = [360, 393] as const;
const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;

async function firstProductSlug(request: APIRequestContext): Promise<string | null> {
  const res = await request.get(`${API_ORIGIN}/api/products?limit=1`).catch(() => null);
  if (!res?.ok()) return null;
  return ((await res.json()) as { data?: { slug: string }[] }).data?.[0]?.slug ?? null;
}

interface Screen {
  name: string;
  path(request: APIRequestContext): Promise<string | null>;
  ready: string;
  /** Trang do máy chủ dựng từ API thật: 404/5xx khi DB không có dữ liệu thì bỏ qua kèm lý do. */
  serverData?: boolean;
  setup(api: MockApi, page: Page): Promise<void> | void;
}

const fixed = (p: string) => async () => p;

const SCREENS: Screen[] = [
  { name: 'Trang chủ', path: fixed('/'), ready: '[data-ds="product-tile"]', serverData: true, setup: (api) => { mockDiscovery(api, { returning: true }); api.get('/flash-sales/active', []); } },
  { name: 'Khu Thực phẩm', path: fixed('/thuc-pham'), ready: '[data-zone-market]', serverData: true,
    // Ảnh món là ảnh của ERP Chợ Deli đi qua /img: bài đo khung và vùng chạm, không cần tệp ảnh.
    setup: (api) => { api.get('/flash-sales/active', []); api.allowUnmocked('GET /img', 'GET /products/image/images/:dir/:file'); } },
  {
    name: 'Chi tiết sản phẩm', ready: 'button:enabled:visible:has-text("Mua ngay")', serverData: true, setup: (api) => mockDiscovery(api),
    path: async (request) => { const slug = await firstProductSlug(request); return slug ? `/san-pham/${slug}` : null; },
  },
  { name: 'Giỏ', path: fixed('/gio-hang'), ready: '[data-testid="cart-line"]', setup: async (api, page) => { await seedSession(page); mockBuyer(api, { lines: 3 }); } },
  { name: 'Thanh toán', path: fixed('/thanh-toan'), ready: 'button:visible:has-text("Đặt hàng")', setup: async (api, page) => { await mockWorld(api, page, 'web', FLOW_PLAIN, Promise.resolve()); } },
  { name: 'Vòng quay', path: fixed('/quay-qua'), ready: 'text=Vòng quay Giáng Sinh 2026', setup: async (api, page) => { await seedSession(page); mockBuyer(api); mockWheel(api); api.allowUnmocked(); } },
];

let seeded = false;
test.beforeAll(async ({}, testInfo) => {
  if (testInfo.project.name !== 'Web Customer Mobile') return;
  seeded = await seedShopScreens();
  assertSeededOnCi(seeded);
});

for (const width of WIDTHS) {
  test.describe(`web ${width}px: luồng Trang chủ → Khu → Chi tiết → Giỏ → Thanh toán → Vòng quay`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
    });

    for (const screen of SCREENS) {
      test(screen.name, async ({ page, api, request }) => {
        await screen.setup(api, page);
        const path = await screen.path(request);
        test.skip(path === null && !seeded, `${screen.name}: DB không phải DB tạm và chưa có sản phẩm nào`);
        expect(path, `${screen.name}: DB tạm đã seed mà API không trả sản phẩm`).not.toBeNull();
        const status = (await page.goto(path!))?.status() ?? 0;
        if (screen.serverData && (status === 404 || status >= 500)) {
          test.skip(screen.name === 'Khu Thực phẩm' && status === 404, 'Khu Thực phẩm: cờ zones.food_enabled tắt ở DB này (chỉ bật khi E2E_ZONES_ON=1)');
          test.skip(!seeded, `${screen.name}: trang ${status}, DB không phải DB tạm`);
        }
        expect(status, `${screen.name}: ${path}`).toBe(200);
        await expect(page.locator(screen.ready).first()).toBeVisible({ timeout: 30_000 });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);

        const sweep = await sweepPage(page);
        const axe = blockingViolations('web', `${screen.name} ${width}`, await runAxe(page));
        expect({ ...sweep, axe }).toEqual({ overflow: [], stickyBar: [], taps: [], unnamed: [], textClip: [], axe: [] });
      });
    }
  });
}
