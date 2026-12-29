import type { Page } from '@playwright/test';
import type { SubscriptionBoxDTO } from '../../../packages/app-core/src/api/subscriptions';
import { seedSession } from './support/a11y-buyer';
import { mockExternalPoints } from './support/external-points-mocks';
import { expect, makeUser, mockSession, publicConfig, test, type MockApi } from './support/mock-api';

/** Bảng test website (29/12), các dòng cần đăng nhập: 6 (sổ địa chỉ), 15 (tin huỷ tới khách), 31 (mã sai), 35 (hộp định kỳ). */

const PROVINCE = { code: '84_VN01', name: 'Hà Nội' };
const WARD = { code: '84_VN0101', name: 'Phường Ba Đình' };
const CART = {
  items: [
    { id: 'c1', variationId: 'var-dau', productName: 'Dầu gội bồ kết Tubu', variationName: '500ml', slug: 'sp-dau', thumbnail: null, unitPrice: 150000, quantity: 1, stock: 8, total: 150000 },
    { id: 'c2', variationId: 'var-rua', productName: 'Nước rửa chén Tubu', variationName: '1L', slug: 'sp-rua', thumbnail: null, unitPrice: 100000, quantity: 1, stock: 8, total: 100000 },
  ],
  couponCode: null, subtotal: 250000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 2,
};
const ADDRESS = {
  id: 'addr-1', recipient: 'Nguyễn Văn An', phone: '0912345678', province: PROVINCE.name, district: '', ward: WARD.name, street: '12 Phố Huế',
  provinceCode: PROVINCE.code, districtCode: '', wardCode: WARD.code, isDefault: true,
};

async function signedIn(page: Page, api: MockApi, phone: string | null = '0912345678'): Promise<void> {
  mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' }));
  api.get('/me', { id: 'u1', fullName: 'Nguyễn Văn An', email: null, avatarUrl: null, dob: null, onboarded: true, segments: [], phone, phoneVerified: phone !== null });
  // Lời gọi phụ của khung trang (đếm giỏ, thông báo, sự kiện) không phải đối tượng của spec này.
  api.allowUnmocked('GET /:a', 'GET /:a/:b', 'GET /:a/:b/:c', 'POST /events/:a', 'POST /events/:a/:b');
  await seedSession(page);
}

test('bảng thử dòng 6: thêm địa chỉ, bỏ trống số điện thoại thì báo đúng ô đó, điền đủ thì lưu và hiện trong sổ', async ({ page, api }) => {
  await signedIn(page, api, null);
  let saved: unknown[] = [];
  api.get('/me/addresses', () => saved);
  api.get('/geo/provinces', [PROVINCE]);
  api.get('/geo/communes', [WARD]);
  api.post('/me/addresses', () => {
    saved = [ADDRESS];
    return ADDRESS;
  });

  await page.goto('/tai-khoan/dia-chi');
  await page.getByRole('button', { name: 'Thêm địa chỉ mới' }).click({ timeout: 15_000 });
  const form = page.getByRole('form', { name: 'Thêm địa chỉ' });
  await form.getByLabel('Người nhận').fill('Nguyễn Văn An');
  await form.getByLabel('Tỉnh/Thành phố').click();
  await page.getByRole('option', { name: PROVINCE.name }).click();
  await page.getByRole('option', { name: WARD.name }).click();
  await form.getByLabel('Số nhà, tên đường').fill('12 Phố Huế');

  await form.getByRole('button', { name: 'Lưu' }).click();
  const phone = form.getByLabel('Số điện thoại');
  await expect(form.getByText('Nhập số điện thoại.')).toBeVisible();
  await expect(phone).toHaveAttribute('aria-invalid', 'true');
  await expect(phone).toBeFocused();
  await expect(form.locator('[aria-invalid="true"]')).toHaveCount(1);
  expect(api.callsTo('POST', '/me/addresses')).toHaveLength(0);

  await phone.fill('0912345678');
  const sent = api.waitForCall('POST', '/me/addresses');
  await form.getByRole('button', { name: 'Lưu' }).click();
  expect((await sent).body).toEqual({
    recipient: 'Nguyễn Văn An', phone: '0912345678', street: '12 Phố Huế', province: PROVINCE.name, ward: WARD.name, district: '',
    provinceCode: PROVINCE.code, wardCode: WARD.code, districtCode: '',
  });
  await expect(form).toHaveCount(0);
  await expect(page.getByText('Nguyễn Văn An · 0912345678')).toBeVisible();
  await expect(page.getByText(`12 Phố Huế, ${WARD.name}, ${PROVINCE.name}`)).toBeVisible();
});

test('bảng thử dòng 15: khách thấy tin đơn bị huỷ kèm lý do ở chuông', async ({ page, api }) => {
  await signedIn(page, api);
  // Thân tin theo mẫu ORDER_CANCELLED + " Lý do: …." của OrderStatusService; việc máy chủ có gửi tin hay không thì mock không chứng minh được.
  api.get('/me/notifications', [
    { id: 'n1', templateCode: 'ORDER_CANCELLED', payload: { body: 'Đơn TUBU2912000001 đã huỷ. Lý do: Đơn thử.', data: { order_code: 'TUBU2912000001' } }, status: 'SENT', sentAt: new Date().toISOString() },
  ]);

  await page.goto('/tai-khoan/thong-bao');
  await expect(page.getByText('Đơn TUBU2912000001 đã huỷ. Lý do: Đơn thử.')).toBeVisible({ timeout: 15_000 });
});

test('bảng thử dòng 31: mã quá ngắn thì báo rõ lý do, mã đúng dạng mà chưa có đơn thì báo đang tìm, không báo được cộng điểm', async ({ page, api }) => {
  await signedIn(page, api);
  api.get('/me/loyalty', { pointsBalance: 0, pointsMarketplaceBalance: 0, lockedPoints: 0 });
  mockExternalPoints(api, {
    submit: [
      { rejectCode: 'INVALID_CODE', status: 400, message: 'Mã không hợp lệ. Hãy nhập mã vận đơn hoặc mã đơn trên sàn (8 đến 30 chữ và số).' },
      {
        status: 'SEARCHING', claimId: null, channel: null, maskedCode: 'SPX***000', points: null, expectedCreditAt: null,
        message: 'Chưa thấy đơn này. Đơn sàn có thể mất vài giờ để về hệ thống, Tubu Tree sẽ tự tìm lại trong 3 ngày và báo bạn khi thấy.',
      },
    ],
  });

  await page.goto('/quet-ma');
  await page.getByTestId('claim-manual-toggle').click({ timeout: 20_000 });
  const input = page.getByLabel('Hoặc nhập mã vận đơn');
  await input.fill('ABC12');
  await page.getByRole('button', { name: 'Tích điểm', exact: true }).click();
  await expect(page.getByTestId('claim-error').getByRole('alert')).toHaveText('Mã chưa đúng: mã vận đơn hoặc mã đơn gồm 8 đến 30 chữ và số.');
  await expect(page.getByTestId('claim-result')).toHaveCount(0);

  await input.fill('SPXVN0000000000');
  await page.getByRole('button', { name: 'Tích điểm', exact: true }).click();
  const result = page.getByTestId('claim-result');
  await expect(result).toContainText('Chưa thấy đơn này. Tubu sẽ tìm lại trong vài ngày và báo bạn.');
  await expect(result).not.toContainText('Đã ghi nhận');
  await expect(page.getByTestId('claim-error')).toHaveCount(0);
});

test('bảng thử dòng 35: hộp nhiều món đang tắt thì khách đã đăng nhập vẫn có lối sang món đặt định kỳ', async ({ page, api }) => {
  await signedIn(page, api);
  api.get('/config/public', { ...publicConfig(), subscriptionBoxEnabled: false });
  // callsTo chỉ đếm đường đã khai: thiếu dòng này thì câu đếm bằng 0 ở cuối ca luôn đúng.
  api.get('/me/subscriptions/boxes', []);

  await page.goto('/hop-dinh-ky');
  await expect(page.getByText('Hộp nhiều món chưa mở. Bạn vẫn đặt định kỳ được từng món.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('link', { name: 'Xem món đặt định kỳ' })).toHaveAttribute('href', '/san-pham?filter=subscription');
  expect(api.callsTo('GET', '/me/subscriptions/boxes')).toHaveLength(0);
});

test('bảng thử dòng 35: hộp đang mở thì thấy cách chọn món, chu kỳ, số tiền giảm và cách dừng, chưa bấm tạo thì không gửi gì', async ({ page, api }) => {
  await signedIn(page, api);
  const box: SubscriptionBoxDTO = {
    id: 'box-1', status: 'ACTIVE', intervalWeeks: 8, addressId: ADDRESS.id, paymentMethod: 'COD', nextRunAt: new Date(Date.now() + 30 * 864e5).toISOString(),
    effectiveDiscountPct: 0.12, cycleSubtotal: 250000, cycleDiscount: 30000, cycleGoods: 220000, estimatedShippingFee: 30000,
    items: [{ subscriptionId: 's1', variationId: 'var-dau', productName: 'Dầu gội bồ kết Tubu', variationName: '500ml', quantity: 1, unitPrice: 150000, status: 'ACTIVE', pausedReason: null, slug: 'sp-dau', thumbnail: null }],
  };
  api.get('/config/public', { ...publicConfig(), subscriptionBoxEnabled: true, subscribeDiscountPct: 0.12 });
  api.get('/me/subscriptions/boxes', [box]);
  api.get('/me/addresses', [ADDRESS]);
  api.get('/me/wallet', { walletBalance: 0 });
  api.get('/cart', CART);

  await page.goto('/hop-dinh-ky');
  const mine = page.locator('[data-box="box-1"]');
  await expect(mine.getByText('Giao mỗi 8 tuần')).toBeVisible({ timeout: 15_000 });
  await expect(mine.locator('[data-box-cycle]')).toContainText('−30.000đ');
  for (const name of ['Tạm dừng', 'Bỏ kỳ này', 'Huỷ hộp']) await expect(mine.getByRole('button', { name })).toBeEnabled();

  const form = page.locator('[data-box-form]');
  await form.getByRole('checkbox', { name: /Dầu gội bồ kết Tubu/ }).check();
  await form.getByRole('checkbox', { name: /Nước rửa chén Tubu/ }).check();
  for (const weeks of [4, 6, 8, 10]) await expect(form.getByRole('radio', { name: `${weeks} tuần` })).toBeVisible();
  await form.getByRole('radio', { name: '6 tuần' }).click();
  await expect(form.getByRole('radio', { name: '6 tuần' })).toHaveAttribute('aria-checked', 'true');
  await expect(form.locator('[data-box-estimate]')).toContainText('250.000đ − 30.000đ giảm = 220.000đ');
  await expect(form.getByRole('button', { name: 'Tạo hộp' })).toBeEnabled();
  expect(api.callsTo('POST', '/me/subscriptions/boxes')).toHaveLength(0);
});
