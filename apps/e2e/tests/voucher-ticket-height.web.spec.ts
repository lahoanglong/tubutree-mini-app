import { expect, test } from './support/mock-api';
import { checkInStatus } from './support/discovery-mocks';
import { mockCollectable, mockCollectableMine, mockCouponHistory, mockWallet } from './support/voucher-mocks';
import {
  COLLECT_TICKETS,
  LONG_CODE_TICKETS,
  LONG_NAME,
  WALLET_TICKETS,
  YEAR_END_NOW,
  expectButtonsStable,
  expectCompactTickets,
  expectLongCodeWhole,
  expectNameVisibleWhole,
  expectNarrowTickets,
  ticketsAt,
} from './support/voucher-ticket-checks';

/**
 * Web khổ 375px, mã giảm giá trong Ưu đãi (Mã của tôi `/uu-dai?tab=wallet`, kho mã mở cả `/uu-dai?codes=all`): phiếu cao đúng như Mini App (voucher-ticket-height.miniapp.spec.ts, cùng bộ mock): 88px phiếu trơn, 98px phiếu có tên ngắn, 138px phiếu tên 40 ký tự có hàng đáy gãy;
 * nhãn một dòng, tên tối đa hai dòng, nút chính nằm trọn trong phiếu, một cách ghi số. Mọi lời gọi từ trình duyệt đi qua mock; trang không gọi API ở máy chủ nên không cần dữ liệu e2e.
 * Host phải là localhost (baseURL).
 */
const user = {
  id: 'u1', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
  pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0,
};

test.describe('Web khổ 375px: phiếu mã giảm giá cao như Mini App', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test.beforeEach(async ({ page, api }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec vẫn chạy, chỉ không có phiên khôi phục
      }
    });
    api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user }));
    api.get('/me', () => user);
    mockCollectable(api, COLLECT_TICKETS as never);
    mockCollectableMine(api, { claimed: [], newCustomerOnly: [] });
    mockWallet(api, WALLET_TICKETS as never);
    mockCouponHistory(api);
    api.get('/flash-sales/active', []);
    api.get('/me/daily-check-in', checkInStatus(false));
    api.allowUnmocked('GET /affiliate/me', 'GET /me/wishlist/ids', 'GET /cart', 'POST /events', 'GET /notifications/unread-count');
  });

  test('Mã của tôi: phiếu 88 đến 96px (hàng đáy gãy thì 104px), nhãn một dòng, không trộn cách ghi số', async ({ page }) => {
    await page.goto('/uu-dai?tab=wallet');
    const panel = page.getByRole('tabpanel', { name: 'Mã của tôi' });
    await expectCompactTickets(panel.getByRole('group'), WALLET_TICKETS.length);
    await expectNameVisibleWhole(panel);
    await expectButtonsStable(panel.getByRole('group'));
  });

  test('Nhận mã: phiếu có tên, mã dài và "Còn 3 lượt" vẫn trong khung 104px, cạnh phiếu trơn chênh không quá 16px', async ({ page }) => {
    await page.goto('/uu-dai?codes=all');
    const panel = page.getByRole('region', { name: 'Nhận mã', exact: true });
    await expectCompactTickets(panel.getByRole('group'), COLLECT_TICKETS.length);
    await expectNameVisibleWhole(panel);
  });

  test('Nhận mã: tên admin 40 ký tự xuống tối đa hai dòng, nút "Lưu mã" giữ cỡ và nằm trọn trong phiếu', async ({ page }) => {
    await page.goto('/uu-dai?codes=all');
    const panel = page.getByRole('region', { name: 'Nhận mã', exact: true });
    const groups = panel.getByRole('group');
    await expect(groups).toHaveCount(COLLECT_TICKETS.length, { timeout: 15_000 });
    const name = panel.getByTestId('voucher-name').filter({ hasText: LONG_NAME }).first();
    await expect(name).toBeVisible();
    const box = (await name.boundingBox())!;
    expect(box.height, `tên cao ${box.height}px`).toBeGreaterThan(24);
    expect(box.height, `tên cao ${box.height}px`).toBeLessThanOrEqual(41);
    const metaW = (await name.locator('xpath=following-sibling::*[@data-testid="voucher-meta"]').boundingBox())!.width;
    expect(box.width, `tên rộng ${box.width}px, điều kiện ${metaW}px`).toBeGreaterThan(140);
    await expectButtonsStable(groups);
  });
});

test.describe('Web khổ 320px: phiếu mã giảm giá như Mini App', () => {
  test.use({ viewport: { width: 320, height: 812 } });

  test.beforeEach(async ({ page, api }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec vẫn chạy, chỉ không có phiên khôi phục
      }
    });
    api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user }));
    api.get('/me', () => user);
    mockCollectable(api, COLLECT_TICKETS as never);
    mockCollectableMine(api, { claimed: [], newCustomerOnly: [] });
    mockWallet(api, WALLET_TICKETS as never);
    mockCouponHistory(api);
    api.get('/flash-sales/active', []);
    api.get('/me/daily-check-in', checkInStatus(false));
    api.allowUnmocked('GET /affiliate/me', 'GET /me/wishlist/ids', 'GET /cart', 'POST /events', 'GET /notifications/unread-count');
  });

  test('Nhận mã: mã dài 15 ký tự không bị cắt, tên 40 ký tự không quá hai dòng và không đẩy nút ra ngoài phiếu', async ({ page }) => {
    await page.goto('/uu-dai?codes=all');
    await expectNarrowTickets(page.getByRole('region', { name: 'Nhận mã', exact: true }));
  });

  test('Mã của tôi: mã 33 ký tự hiện trọn trong cột chữ ở 320px và 390px, mã ngắn vẫn một dòng', async ({ page, api }) => {
    mockWallet(api, LONG_CODE_TICKETS as never);
    await page.goto('/uu-dai?tab=wallet');
    const panel = page.getByRole('tabpanel', { name: 'Mã của tôi' });
    await expectLongCodeWhole(panel);
    await page.setViewportSize({ width: 390, height: 812 });
    await expectLongCodeWhole(panel);
  });
});

// w81-06: từ 27/12 hạn rơi sang năm sau, chữ hạn có năm. Hàng đáy vẫn tối đa hai dòng, phiếu vẫn trong khung như ngày thường.
for (const width of [375, 320] as const) {
  test.describe(`Web khổ ${width}px: phiếu mã giảm giá cuối năm (hạn sang năm sau)`, () => {
    test.use({ viewport: { width, height: 812 } });

    test.beforeEach(async ({ page, api }) => {
      await page.clock.setFixedTime(YEAR_END_NOW);
      await page.addInitScript(() => {
        try {
          localStorage.setItem('tubu_web_session', '1');
        } catch {
          // không có localStorage: spec vẫn chạy, chỉ không có phiên khôi phục
        }
      });
      api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user }));
      api.get('/me', () => user);
      mockCollectable(api, ticketsAt(COLLECT_TICKETS, YEAR_END_NOW) as never);
      mockCollectableMine(api, { claimed: [], newCustomerOnly: [] });
      mockWallet(api, ticketsAt(WALLET_TICKETS, YEAR_END_NOW) as never);
      mockCouponHistory(api);
      api.get('/flash-sales/active', []);
      api.get('/me/daily-check-in', checkInStatus(false));
      api.allowUnmocked('GET /affiliate/me', 'GET /me/wishlist/ids', 'GET /cart', 'POST /events', 'GET /notifications/unread-count');
    });

    if (width === 375) {
      test('Mã của tôi: phiếu trong khung 88 đến 104px dù chữ hạn có năm', async ({ page }) => {
        await page.goto('/uu-dai?tab=wallet');
        await expectCompactTickets(page.getByRole('tabpanel', { name: 'Mã của tôi' }).getByRole('group'), WALLET_TICKETS.length);
      });

      test('Nhận mã: phiếu có tên, mã dài và "Còn 3 lượt" vẫn trong khung 104px dù chữ hạn có năm', async ({ page }) => {
        await page.goto('/uu-dai?codes=all');
        const panel = page.getByRole('region', { name: 'Nhận mã', exact: true });
        // Ca thử phải thật sự có chữ hạn kèm năm (NHANLOCXANH2026 hạn 02/01 năm sau), không thì spec xanh mà không thử gì.
        await expect(panel.getByTestId('voucher-foot').filter({ hasText: /\d{2}\/\d{2}\/\d{2,4}/ }).first()).toBeVisible({ timeout: 15_000 });
        await expectCompactTickets(panel.getByRole('group'), COLLECT_TICKETS.length);
      });
    } else {
      test('Nhận mã: mã dài không bị cắt, tên không quá hai dòng, nút trong phiếu dù chữ hạn có năm', async ({ page }) => {
        await page.goto('/uu-dai?codes=all');
        await expectNarrowTickets(page.getByRole('region', { name: 'Nhận mã', exact: true }));
      });
    }
  });
}

