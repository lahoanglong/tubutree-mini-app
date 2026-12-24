import { mkdirSync } from 'node:fs';
import { expect, test, type MockContext } from './support/mock-api';
import { mockPilotCart, PILOT_CART } from './support/pilot-mocks';
import type { CartSummary } from '../../miniapp/src/services/shop-api';

/** Khách bấm "Mở trong Zalo" trên web: Mini App mở đúng màn, nhận giỏ của khách vãng lai và ghi cách mở. Đặt WEB_HANDOFF_SHOTS_DIR để chụp ảnh. */
const SHOTS = process.env.WEB_HANDOFF_SHOTS_DIR;
test.use({ viewport: { width: 360, height: 800 } });

test('360px: giỏ từ web vào giỏ tài khoản một lần, giữ nguồn và mã giới thiệu; bấm lại từ cùng giỏ web không thêm lần nữa', async ({ page, api }) => {
  mockPilotCart(api);
  let quantity = 1;
  const cart = (): CartSummary => {
    const line = { ...PILOT_CART.items[0]!, quantity, total: 65_000 * quantity };
    return { ...PILOT_CART, items: [line], subtotal: line.total, itemCount: quantity };
  };
  api.get('/cart', () => cart());
  api.post('/cart/items', ({ call }: MockContext) => {
    quantity += (call.body as { quantity: number }).quantity;
    return cart();
  });
  const events: { eventName: string; entrySource?: string; props?: Record<string, unknown> }[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/events')) events.push(...((r.postDataJSON() as { events?: typeof events } | null)?.events ?? []));
  });

  const addedAt = Math.floor(Date.now() / 1000).toString(36);
  const linkMadeAt = (ms: number) => `/cart?src=facebook&via=button&cart=${ms.toString(36)}*var-1.3.${addedAt}`;
  await page.goto(linkMadeAt(Date.now()));
  await expect(page.locator('.zaui-snackbar-desc', { hasText: 'Đã chuyển 1 món từ giỏ trên web.' })).toBeVisible({ timeout: 15_000 });
  expect(api.callsTo('POST', '/cart/items').map((c) => c.body)).toEqual([{ variationId: 'var-1', quantity: 2, addSource: 'web_cart' }]);
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await expect(page.getByTestId('cart-line')).toContainText('3');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/mini360-web-cart.png` });
  }
  await expect.poll(() => events.find((e) => e.eventName === 'app_opened') ?? null, { timeout: 15_000 }).toMatchObject({ entrySource: 'facebook', props: { via: 'button' } });

  // Khách đã bớt món trong app rồi bấm lại trên web: link mới, cùng giỏ web cũ.
  quantity = 1;
  await page.goto(linkMadeAt(Date.now() + 1000));
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await page.waitForTimeout(1500);
  expect(api.callsTo('POST', '/cart/items')).toHaveLength(1);
});
