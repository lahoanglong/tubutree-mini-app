import type { Page } from '@playwright/test';
import { choBanSua } from '../../web/src/test-utils/cho-ban-sua';
import { expect, test } from './support/mock-api';
import { mockWorld as mockCheckoutWorld, lineOf } from './support/checkout-states';
import { CHECKOUT_ADDRESS } from './support/checkout-mocks';
import { DIA_CHI_DAI, MA_DAI, NGUOI_NHAN_DAI, PHAN_LOAI_DAI, TEN_MON_DAI, tranKhung } from './support/du-lieu-dai';
import { itemOf, mockWorld as mockOrderWorld, STATES } from './support/order-detail-states';

/** Cổng tràn khung: mã giảm giá, tên món, phân loại, tên người nhận và địa chỉ dài như thật ở 390px (project Mobile) và 1280px. */
const mobile = () => test.info().project.name === 'Web Customer Mobile';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(mobile() ? { width: 390, height: 844 } : { width: 1280, height: 800 });
});

/** `waiting`: nhánh giữ bản sửa của khổ này và các chỗ tràn đã biết; null thì chặn ngay. Chỗ tràn ngoài danh sách đó luôn đỏ. */
async function expectInside(page: Page, waiting: { branch: string; known: RegExp } | null): Promise<void> {
  const out = await tranKhung(page);
  expect(out.filter((line) => !waiting?.known.test(line))).toEqual([]);
  if (waiting) await choBanSua(waiting.branch, waiting.known, () => expect(out).toEqual([]));
}

async function longCheckout(page: Page, api: Parameters<typeof mockCheckoutWorld>[0]): Promise<void> {
  await mockCheckoutWorld(
    api,
    page,
    'web',
    {
      key: 'du-lieu-dai',
      name: 'Dữ liệu dài',
      ready: () => undefined,
      world: (w) => {
        w.addresses = [{ ...CHECKOUT_ADDRESS, recipient: NGUOI_NHAN_DAI, street: DIA_CHI_DAI }];
        w.cart.items = [lineOf(1, { productName: TEN_MON_DAI, variationName: PHAN_LOAI_DAI, quantity: 12, unitPrice: 1_189_000, total: 14_268_000 }), lineOf(2)];
        w.cart.couponCode = MA_DAI;
        w.cart.discount = 1_250_000;
        w.cart.subtotal = w.cart.items.reduce((s, i) => s + i.total, 0);
        w.quote = { ...w.quote, subtotal: w.cart.subtotal, discount: 1_250_000, total: w.cart.subtotal - 1_250_000 + w.quote.shippingFee };
      },
    },
    Promise.resolve(),
  );
}

test('thanh toán: mã dài không đẩy nút Đổi mã ra khỏi khung', async ({ page, api }) => {
  await longCheckout(page, api);
  await page.goto('/thanh-toan');
  await expect(page.getByText(MA_DAI).locator('visible=true').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(TEN_MON_DAI).locator('visible=true').first()).toBeVisible();
  await expectInside(page, mobile() ? null : { branch: 'fix/tubu-mua-ngay-tach-don-29-12', known: /\[(?:-1\.250\.000đ\]|Đổi mã\]|Bỏ mã giảm giá )/ });
});

test('chi tiết đơn: mã dài không đẩy số tiền ra khỏi khung', async ({ page, api }) => {
  const now = Date.now();
  const base = STATES[0]!;
  const world = base.world(now);
  const items = [itemOf(1, { productName: TEN_MON_DAI, variationName: PHAN_LOAI_DAI, quantity: 12, unitPrice: 1_189_000, total: 14_268_000 })];
  const order = {
    ...world.order,
    items,
    subtotal: 14_268_000,
    discount: 1_250_000,
    couponCode: MA_DAI,
    couponDiscount: 1_250_000,
    total: 14_268_000 - 1_250_000 + world.order.shippingFee,
    shippingAddress: { ...world.order.shippingAddress, recipient: NGUOI_NHAN_DAI, phone: '0900000002', street: DIA_CHI_DAI },
  };
  await mockOrderWorld(api, page, 'web', { ...base, world: () => ({ ...world, order }) }, now);
  await page.goto(`/tai-khoan/don-hang/${order.code}`);
  await expect(page.getByText(MA_DAI).locator('visible=true').first()).toBeVisible({ timeout: 20_000 });
  await expectInside(page, { branch: 'fix/tubu-gop-y-dot-2-29-12', known: /\[-1\.250\.000đ\]/ });
});
