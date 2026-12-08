import type { Page } from '@playwright/test';
import { test, expect, reply } from './support/mock-api';
import { mockWorld } from './support/checkout-states';
import { FLOW_PLAIN } from './support/checkout-flow-states';
import { CHECKOUT_ADDRESS, placedOrderFor } from './support/checkout-mocks';
import { mockOrderZalo, ORDER_ZALO_RECIPIENT_STATUS } from './support/order-zalo-mocks';
import { miniPath, placeWithShortCodes, SHORT_COD } from './support/pre-submit';

/**
 * Luồng e2e còn thiếu (P-T-267, rủi ro đơn/tiền): token truy cập hết hạn ĐÚNG LÚC bấm Đặt hàng.
 * Mini App phải làm mới phiên một lần rồi gửi lại lệnh đặt đơn với CÙNG khoá chống trùng, và khách chỉ có một đơn.
 * API mock toàn bộ (không cần DB, không gọi PROD). Chạy: E2E_SCOPE=miniapp playwright test checkout-session-expiry.
 */
test.use({ viewport: { width: 375, height: 812 } });

const placeButton = (page: Page) => page.getByRole('button', { name: /Đặt hàng · / });
const key = (headers: Record<string, string>) => headers['idempotency-key'] ?? headers['Idempotency-Key'];

test.describe('Đặt hàng khi phiên hết hạn giữa chừng (Mini App 375px)', () => {
  test('401 SESSION_EXPIRED ở lệnh đặt đơn: làm mới phiên đúng một lần, gửi lại cùng Idempotency-Key, ra đúng một đơn', async ({ page, api }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await mockWorld(api, page, 'miniapp', FLOW_PLAIN, Promise.resolve());
    // Ước phí giao và sự kiện phễu: trang thanh toán có gọi nhưng không liên quan tới luồng làm mới phiên đang kiểm.
    api.allowUnmocked('GET /checkout/shipping-estimate', 'POST /events');
    mockOrderZalo(api, true, { ...ORDER_ZALO_RECIPIENT_STATUS, prechecked: true });
    placeWithShortCodes(api);

    let placeCalls = 0;
    let refreshAtRetry = -1;
    api.post('/checkout/place-order', ({ call }) => {
      placeCalls += 1;
      if (placeCalls === 1) return reply(401, { statusCode: 401, code: 'SESSION_EXPIRED', message: 'Phiên đăng nhập đã hết hạn, bạn đăng nhập lại nhé.' });
      refreshAtRetry = api.callsTo('POST', '/auth/refresh').length;
      const body = (call.body ?? {}) as Record<string, unknown>;
      // Đơn đủ dòng hàng như API thật (trang thành công đọc `items`).
      return { ...placedOrderFor(body), id: `id-${SHORT_COD}`, code: SHORT_COD, orderZaloConsent: body.orderZaloConsent === true };
    });

    await page.goto(miniPath('/checkout'));
    await expect(placeButton(page)).toBeEnabled({ timeout: 20_000 });
    const refreshBefore = api.callsTo('POST', '/auth/refresh').length;
    await placeButton(page).click();

    await expect(page.getByText(SHORT_COD).first()).toBeVisible({ timeout: 20_000 });
    const calls = api.callsTo('POST', '/checkout/place-order');
    expect(calls).toHaveLength(2);
    expect(key(calls[0]!.headers)).toBeTruthy();
    expect(key(calls[1]!.headers)).toBe(key(calls[0]!.headers));
    expect(calls[1]!.body).toMatchObject({ paymentMethod: 'COD', addressId: CHECKOUT_ADDRESS.id });
    // Đếm tại lúc gửi lại: sau khi đặt xong, trang đơn còn có thể làm mới token ở các lời gọi khác, không thuộc luồng 401 này.
    expect(refreshAtRetry - refreshBefore).toBe(1);
    expect(errors).toEqual([]);
  });

  test('làm mới phiên cũng thất bại: khách thấy lời hướng dẫn mở lại ứng dụng, KHÔNG gửi lại lệnh đặt đơn, nút đặt hàng dùng lại được', async ({ page, api }) => {
    await mockWorld(api, page, 'miniapp', FLOW_PLAIN, Promise.resolve());
    // Ước phí giao và sự kiện phễu: trang thanh toán có gọi nhưng không liên quan tới luồng làm mới phiên đang kiểm.
    api.allowUnmocked('GET /checkout/shipping-estimate', 'POST /events');
    mockOrderZalo(api, true, { ...ORDER_ZALO_RECIPIENT_STATUS, prechecked: true });
    api.post('/checkout/place-order', reply(401, { statusCode: 401, code: 'SESSION_EXPIRED', message: 'Phiên đăng nhập đã hết hạn.' }));

    await page.goto(miniPath('/checkout'));
    await expect(placeButton(page)).toBeEnabled({ timeout: 20_000 });
    api.post('/auth/refresh', reply(401, { statusCode: 401, code: 'SESSION_EXPIRED' }));
    await placeButton(page).click();

    await expect(page.getByText(/hết hạn|đăng nhập lại|mở lại/i).first()).toBeVisible({ timeout: 15_000 });
    expect(api.callsTo('POST', '/checkout/place-order')).toHaveLength(1);
    // Phiên không phục hồi được: khách có lối đi tiếp (đăng nhập lại bằng Zalo), hoặc nút đặt hàng dùng lại được nếu màn giữ nguyên.
    await expect(placeButton(page).or(page.getByRole('button', { name: 'Tiếp tục với Zalo' }))).toBeVisible();
  });
});
