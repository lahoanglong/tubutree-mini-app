import type { Page } from '@playwright/test';
import type { MockApi } from './mock-api';
import { tourEntries } from './tour';
import { mockTourWorld, tourUser } from './tour-world';
import { solidPng } from './noise-png';

const FUTURE = new Date(Date.now() + 7 * 86_400_000).toISOString();
const item = (pid: string, name: string, price: number) => ({
  productId: pid,
  variationId: `v-${pid}`,
  maxQty: 1,
  addonPrice: null,
  inStock: true,
  product: { id: pid, slug: `sp-${pid}`, brand: 'Tubu', name, thumbnail: null, basePrice: price, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${pid}` },
});
const LANDING = {
  combos: [
    { id: 'c1', kind: 'BUNDLE_PCT', title: 'Combo khởi đầu bếp xanh', pct: 10, endAt: FUTURE, anchorProductId: null, items: [item('a', 'Nước rửa chén bồ hòn 500ml', 120_000), item('b', 'Miếng rửa xơ mướp', 85_000)] },
    { id: 'c2', kind: 'BUNDLE_PCT', title: 'Bộ quà tắm thuần khiết', pct: 15, endAt: FUTURE, anchorProductId: null, items: [item('c', 'Sữa tắm thảo mộc 1 lít bản dài để thử xuống dòng', 300_000), item('d', 'Bông tắm sợi tre', 100_000)] },
  ],
  freeshipThreshold: 199_000,
  giftTrialMinOrder: 299_000,
};

const KEYS = ['/best-sellers', '/gift-combos', '/flash-sale', '/group-buy/:id', '/campaign/:slug'];
export const SHOTS = tourEntries()
  .filter((e) => KEYS.includes(e.key))
  .flatMap((e) => [
    { ...e, file: e.key.split('/')[1]!, expired: false },
    ...(e.key === '/group-buy/:id' ? [{ ...e, file: 'group-buy-het-han', expired: true }] : []),
  ]);
export type Shot = (typeof SHOTS)[number];

const IMAGE_PNG = solidPng(150, 60, [47, 107, 79]);

export async function shoot(page: Page, api: MockApi, shot: Shot, app: 'web' | 'miniapp'): Promise<void> {
  mockTourWorld(api, tourUser(shot.role));
  shot.setup?.(api);
  if (shot.key === '/gift-combos') api.get('/bundles/gift-landing', LANDING);
  await page.route(
    (url) => url.pathname === '/api/img' || url.pathname.startsWith('/api/public-image/'),
    (route) => route.fulfill({ contentType: 'image/png', body: IMAGE_PNG }),
  );
  // Web dựng sẵn từ DB: đẩy giờ trình duyệt để trang tải lại qua mock. Nhóm hết hạn: đẩy quá hạn nhóm.
  await page.clock.install({ time: Date.now() + (shot.expired ? 40 * 86_400_000 : 5 * 60_000) });
  await page.goto(app === 'web' ? shot.web : shot.miniapp);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.clock.runFor(3000);
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `anh-man-con/${app}-${shot.file}-${width}.png` });
  }
}
