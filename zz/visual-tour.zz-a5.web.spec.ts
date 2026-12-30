import { test } from './support/mock-api';
import { mockTourWorld, tourUser } from './support/tour-world';
import { tourEntries } from './support/tour';
import { captureVisual } from './support/visual';

const product = tourEntries().find((e) => e.key === '/product/:slug')!.web;

// Khách chưa đăng nhập: không đặt tubu_web_session.
for (const [name, url] of [['khach-san-pham', product], ['khach-gio', '/gio-hang']] as const) {
  test(`a5 ${name}`, async ({ page, api }) => {
    mockTourWorld(api, tourUser('CUSTOMER'));
    await page.goto(url);
    await captureVisual(page, 'web', name);
  });
}

test('a5 quan-tri-don-hang', async ({ page, api }) => {
  await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  mockTourWorld(api, tourUser('ADMIN'));
  await page.goto('/admin?tab=orders');
  await captureVisual(page, 'web', 'quan-tri-don-hang');
});
