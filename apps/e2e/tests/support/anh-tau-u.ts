import { mkdirSync } from 'fs';
import type { Page } from '@playwright/test';
import { mockSession, type MockApi } from './mock-api';
import { mockTourWorld, ORDER_DELIVERED, seedCatalog, TOUR_PRODUCT_SLUG, tourOrder, tourUser } from './tour-world';
import { installVisualMode, settle } from './visual';

/** Nhánh nháp chỉ để chụp trước/sau chuyến 29-12-u, không gộp. */
const dir = `anh-tau-u/${process.env.ANH_NHAN ?? 'sau'}`;

export const MAN = [
  { ten: 'trang-chu', web: '/', miniapp: '/' },
  { ten: 'danh-muc', web: '/san-pham', miniapp: '/browse' },
  { ten: 'trang-mon', web: `/san-pham/${TOUR_PRODUCT_SLUG}`, miniapp: `/product/${TOUR_PRODUCT_SLUG}` },
  { ten: 'gio-vang', web: '/gio-vang', miniapp: '/flash-sale' },
  { ten: 'gio-hang', web: '/gio-hang', miniapp: '/cart' },
  { ten: 'chi-tiet-don', web: `/tai-khoan/don-hang/${ORDER_DELIVERED}`, miniapp: `/order/${ORDER_DELIVERED}` },
] as const;

function duLieu(api: MockApi): void {
  const cat = seedCatalog();
  const dai = [...cat].sort((a, b) => b.name.length - a.name.length).slice(0, 6);
  api.get('/flash-sales/active', () => {
    const now = Date.now();
    return dai.map((p, i) => ({
      itemId: `fi-${p.id}`, variationId: `var-${p.id}`, productSlug: p.slug, productName: p.name, variationName: null, thumbnail: null,
      flashPrice: 19_000 + i * 1_000, retailPrice: p.basePrice, salePrice: p.salePrice, soldCount: 10 + i, quota: 50,
      endAt: new Date(now + 3 * 3_600_000).toISOString(), serverNow: new Date(now).toISOString(),
    }));
  });
  api.get('/products/:slug/bought-together', dai.slice(0, 4).map((p) => ({ id: p.id, slug: p.slug, brand: p.brand, name: p.name, thumbnail: null, basePrice: p.basePrice, salePrice: p.salePrice, isFeatured: false, inStock: true, repVariationId: `var-${p.id}` })));
  const cot = (p: (typeof cat)[number]) => ({ productId: p.id, slug: p.slug, name: p.name, brand: p.brand, thumbnail: null, price: p.salePrice ?? p.basePrice, variationName: p.variationName, size: p.variationName, unitPrice: null, keyIngredients: [] });
  api.get('/products/:slug/compare', { current: cot(cat.find((p) => p.slug === TOUR_PRODUCT_SLUG)!), others: dai.slice(0, 2).map(cot) });
  // Mã rất dài và phí giao 0đ: đúng hai chỗ góp ý đợt 2 sửa ở chi tiết đơn.
  api.get('/orders/:code', ({ params }) => {
    const o = tourOrder(params.code!, 'DELIVERED') as unknown as Record<string, number>;
    return { ...o, couponCode: 'CAMONBANDAMUAHANGTHANG12NAM2026XANH', discount: 38_000, couponDiscount: 38_000, shippingFee: 0, total: o.subtotal! - 38_000 };
  });
}

export async function moMan(page: Page, api: MockApi, app: 'web' | 'miniapp'): Promise<void> {
  await installVisualMode(page);
  const user = tourUser();
  if (app === 'web') await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  else mockSession(api, user);
  mockTourWorld(api, user);
  duLieu(api);
}

export async function chup(page: Page, ten: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
  // Cuộn hết trang để kệ dựng muộn hiện ra, rồi về đầu.
  await page.evaluate(async () => {
    for (let y = 0; y < document.documentElement.scrollHeight; y += 500) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo(0, 0);
  });
  await settle(page);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${dir}/${ten}.jpg`, type: 'jpeg', quality: 70, scale: 'css', fullPage: true, animations: 'disabled' });
}
