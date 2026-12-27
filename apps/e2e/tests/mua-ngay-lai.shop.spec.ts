import type { APIRequestContext, Page } from '@playwright/test';
import { E2E_TOKENS, expect, makeUser, mockSession, publicConfig, reply, test, type MockApi } from './support/mock-api';
import { mockWebCheckoutExtras } from './support/checkout-mocks';
import { NRC } from './support/discovery-mocks';
import { liveItem, mockFlashSlots, mockNoSession } from './support/flash-slot-mocks';
import { assertProductOnCi, singleVariationProduct } from './support/pdp-product';
import { World, install } from './support/w148-world';

/**
 * "Mua ngay", Back từ thanh toán, "Mua ngay" lại: khách chỉ được có đúng số vừa chọn, không cộng đôi. Đi đúng thao tác đó ở trang món và trang Giờ vàng,
 * cả khi khách xoá rồi Hoàn tác ở giỏ, cả khi khách chưa đăng nhập hoặc đăng nhập giữa chừng.
 * Spec chạy ở hai project ("Zalo Mini App" và "Web Customer Mobile"): cùng một thao tác, khác đường dẫn. Giỏ máy chủ giả có trạng thái: thêm là cộng dồn,
 * dòng thêm lại sau khi xoá mang id mới, Idempotency-Key đã nhận thì không cộng nữa, như API thật.
 * Trang món của web dựng ở máy chủ nên cần API có một món một phân loại còn hàng; mọi lời gọi từ trình duyệt đi qua mock.
 */
test.use({ viewport: { width: 375, height: 812 } });

interface Item {
  variationId: string;
  slug: string;
  name: string;
  unit: number;
}

const FLASH = liveItem(3);
const FLASH_ITEM: Item = { variationId: FLASH.variationId, slug: FLASH.productSlug, name: FLASH.productName, unit: FLASH.flashPrice };
const GUEST_CART_KEY = 'tubu.guestCart.v1';

const isWeb = () => test.info().project.name !== 'Zalo Mini App';
const routes = () =>
  isWeb()
    ? { product: '/san-pham', flash: '/gio-vang', cart: '/gio-hang', checkout: '**/thanh-toan' }
    : { product: '/product', flash: '/flash-sale', cart: '/cart', checkout: '**/checkout' };

/** Món của trang món: Mini lấy từ mock, web lấy từ API vì trang dựng ở máy chủ. */
async function pdpItem(request: APIRequestContext): Promise<{ item: Item; detail: object | null } | null> {
  if (!isWeb()) return { item: { variationId: `var-${NRC.id}`, slug: NRC.slug, name: NRC.name, unit: NRC.salePrice ?? NRC.basePrice }, detail: null };
  const p = await singleVariationProduct(request);
  assertProductOnCi(p, 'sản phẩm một phân loại');
  if (!p || p.variations[0]!.stock < 5) return null;
  const detail = p as typeof p & { name: string; variations: { retailPrice: number; salePrice: number | null }[] };
  const v = detail.variations[0]!;
  return { item: { variationId: v.id, slug: p.slug, name: detail.name, unit: v.salePrice ?? v.retailPrice }, detail };
}

const NO_ITEM = 'API chưa có sản phẩm một phân loại còn hàng';

const guestCartConfig = (api: MockApi) => api.get('/config/public', { ...publicConfig(), webGuestCartEnabled: true, webGuestCheckoutEnabled: true });

/** `heldAnswer`: món đã vào giỏ máy chủ, trả lời của lệnh thêm chờ tới khi lời hứa này xong. */
async function setup(api: MockApi, item: Item, detail: object | null, heldAnswer: () => Promise<void> | null = () => null): Promise<World> {
  const w = new World();
  install(api, w);
  const seen = new Set<string>();
  let nextId = 1;
  api.post('/cart/items', async ({ call }) => {
    const b = call.body as { variationId: string; quantity: number };
    if (b.variationId !== item.variationId) return reply(404, { statusCode: 404, message: 'Không tìm thấy biến thể.' });
    const key = call.headers['idempotency-key'];
    if (key && seen.has(key)) return w.cart();
    if (key) seen.add(key);
    const line = w.lines.find((l) => l.variationId === b.variationId);
    if (line) line.qty += b.quantity;
    else w.lines.push({ id: `line-${nextId++}`, variationId: item.variationId, slug: item.slug, name: item.name, unit: item.unit, qty: b.quantity });
    await heldAnswer();
    return w.cart();
  });
  api.delete('/cart/items/:id', ({ params }) => {
    w.lines = w.lines.filter((l) => l.id !== params.id);
    return w.cart();
  });
  mockFlashSlots(api);
  api.allowUnmocked('POST /events', 'POST /affiliate/touch', 'GET /affiliate/me', 'GET /products/:slug/reviews/can-review', 'POST /coupons/preview', 'GET /coupons/available', 'GET /flash-sales/me/allowance');
  if (isWeb()) {
    mockWebCheckoutExtras(api);
    if (detail) api.get(`/products/${item.slug}`, detail);
    guestCartConfig(api);
    api.get('/geo/provinces', []);
    api.get('/geo/communes', []);
    api.allowUnmocked('GET /dang-nhap', 'POST /checkout/guest/quote');
  }
  return w;
}

async function webSession(page: Page): Promise<void> {
  if (!isWeb()) return;
  await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
}

const buyOnPdp = (page: Page) => page.locator('button:visible', { hasText: /^Mua ngay/ }).last();
const buyOnFlash = (page: Page) => page.getByRole('button', { name: `Mua ngay ${FLASH_ITEM.name}`, exact: true });

async function buy(page: Page, button: ReturnType<typeof buyOnPdp>): Promise<void> {
  await expect(button).toBeEnabled({ timeout: 30_000 });
  await button.click();
  await page.waitForURL(routes().checkout, { timeout: 20_000 });
}

async function buyBackBuy(page: Page, button: ReturnType<typeof buyOnPdp>): Promise<void> {
  await buy(page, button);
  await page.goBack();
  await buy(page, button);
}

const removeOnCart = (page: Page) => page.getByRole('button', { name: new RegExp(`^(Xo[áa]|Bỏ) .*${FLASH_ITEM.name}`) }).first();

/** Mở giỏ, xoá món rồi Hoàn tác. Xong là máy chủ đã thêm lại món; trang có thể chưa nhận trả lời. */
async function removeThenUndo(page: Page, w: World): Promise<void> {
  await page.goto(routes().cart);
  await removeOnCart(page).click();
  await expect.poll(() => quantity(w, FLASH_ITEM)).toBe(0);
  await page.getByRole('button', { name: 'Hoàn tác' }).first().click();
  await expect.poll(() => quantity(w, FLASH_ITEM)).toBe(1);
}

const quantity = (w: World, item: Item) => w.lines.filter((l) => l.variationId === item.variationId).reduce((n, l) => n + l.qty, 0);
const guestQuantity = (page: Page) => page.evaluate((k) => (JSON.parse(localStorage.getItem(k) ?? '[]') as { quantity: number }[]).map((l) => l.quantity), GUEST_CART_KEY);
/** Phiên khôi phục xong mới bấm: chỉ khách đã đăng nhập mới gọi hai đường này. */
const signedIn = (api: MockApi) => expect.poll(() => api.callsTo('GET', '/cart').length + api.callsTo('GET', '/flash-sales/upcoming').length, { timeout: 30_000 }).toBeGreaterThan(0);

test.describe('Mua ngay, Back, Mua ngay lại', () => {
  test('trang món, đã đăng nhập: giỏ vẫn 1', async ({ page, api, request }) => {
    const p = await pdpItem(request);
    test.skip(!p, NO_ITEM);
    const w = await setup(api, p!.item, p!.detail);
    await webSession(page);
    await page.goto(`${routes().product}/${p!.item.slug}`);
    await signedIn(api);
    await buyBackBuy(page, buyOnPdp(page));
    expect(quantity(w, p!.item)).toBe(1);
  });

  test('trang Giờ vàng, đã đăng nhập: giỏ vẫn 1', async ({ page, api }) => {
    const w = await setup(api, FLASH_ITEM, null);
    await webSession(page);
    await page.goto(routes().flash);
    await signedIn(api);
    await buyBackBuy(page, buyOnFlash(page));
    expect(quantity(w, FLASH_ITEM)).toBe(1);
  });

  test('xoá ở giỏ, Hoàn tác, rồi Mua ngay lại: giỏ vẫn 1', async ({ page, api }) => {
    const w = await setup(api, FLASH_ITEM, null);
    await webSession(page);
    await page.goto(routes().flash);
    await signedIn(api);
    await buy(page, buyOnFlash(page));
    await removeThenUndo(page, w);
    await expect(removeOnCart(page)).toBeVisible();
    await page.goto(routes().flash);
    await buy(page, buyOnFlash(page));
    expect(quantity(w, FLASH_ITEM)).toBe(1);
  });

  test('Hoàn tác rồi rời giỏ trước khi máy chủ trả lời, Mua ngay lại: giỏ vẫn 1', async ({ page, api }) => {
    let held: Promise<void> | null = null;
    const w = await setup(api, FLASH_ITEM, null, () => held);
    await webSession(page);
    await page.goto(routes().flash);
    await signedIn(api);
    await buy(page, buyOnFlash(page));
    let answer = () => {};
    held = new Promise<void>((r) => (answer = r));
    await removeThenUndo(page, w);
    held = null;
    await page.goto(routes().flash);
    answer();
    await buy(page, buyOnFlash(page));
    expect(quantity(w, FLASH_ITEM)).toBe(1);
  });

  test('trang Giờ vàng, chưa đăng nhập: vẫn 1', async ({ page, api }) => {
    const w = await setup(api, FLASH_ITEM, null);
    mockNoSession(api);
    await page.goto(routes().flash);
    await expect(buyOnFlash(page)).toBeVisible({ timeout: 30_000 });
    if (isWeb()) {
      await buyBackBuy(page, buyOnFlash(page));
      expect(await guestQuantity(page)).toEqual([1]);
      return;
    }
    // Mini App không có giỏ khách: lần bấm đầu đăng nhập tại chỗ rồi mua tiếp luôn.
    mockSession(api, makeUser({ id: 'user-4b', fullName: 'Khách Khám Phá' }));
    await buyBackBuy(page, buyOnFlash(page));
    expect(quantity(w, FLASH_ITEM)).toBe(1);
  });

  test('trang món, đăng nhập giữa hai lần bấm: giỏ tài khoản vẫn 1', async ({ page, api, request }) => {
    const p = await pdpItem(request);
    test.skip(!p, NO_ITEM);
    const w = await setup(api, p!.item, p!.detail);
    mockNoSession(api);
    const url = `${routes().product}/${p!.item.slug}`;
    await page.goto(url);
    if (isWeb()) {
      await buy(page, buyOnPdp(page));
      expect(await guestQuantity(page)).toEqual([1]);
      const user = makeUser({ id: 'user-4b' });
      mockSession(api, user);
      // `mockSession` đặt lại cấu hình mặc định, trong đó giỏ khách tắt.
      guestCartConfig(api);
      api.post('/auth/zalo-oauth', { accessToken: E2E_TOKENS.accessToken, refreshToken: '', user });
      await page.evaluate(() => localStorage.setItem('tubu_zalo_attempts', JSON.stringify([{ state: 'e2e-state', verifier: 'e2e-verifier', at: Date.now(), to: '/thanh-toan', link: null }])));
      await page.goto('/dang-nhap/callback?code=e2e-code&state=e2e-state');
      await expect.poll(() => quantity(w, p!.item), { timeout: 20_000 }).toBe(1);
      await page.waitForURL(routes().checkout, { timeout: 20_000 });
      await page.goto(url);
      await signedIn(api);
      await buy(page, buyOnPdp(page));
    } else {
      await expect(buyOnPdp(page)).toBeEnabled({ timeout: 30_000 });
      mockSession(api, makeUser({ id: 'user-4b', fullName: 'Khách Khám Phá' }));
      await buyBackBuy(page, buyOnPdp(page));
    }
    expect(quantity(w, p!.item)).toBe(1);
  });
});
