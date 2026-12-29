import { test, expect } from './support/mock-api';
import { mockDiscovery, mockHomeEngagement } from './support/discovery-mocks';
import { mockCollectable, mockCouponHistory, mockWallet } from './support/voucher-mocks';
import {
  COLLECT_TICKETS as COLLECT,
  LONG_CODE_TICKETS,
  LONG_NAME,
  WALLET_TICKETS as WALLET,
  YEAR_END_NOW,
  expectButtonsStable,
  expectCompactTickets,
  expectLongCodeWhole,
  expectNameVisibleWhole,
  expectNarrowTickets,
  ticketsAt,
} from './support/voucher-ticket-checks';

/**
 * Zalo Mini App E2E — chiều cao phiếu mã giảm giá ở 375px (hub Ưu đãi: Mã của tôi `?tab=wallet`, kho mã mở cả `?codes=all`) (F10d, lỗi P1 #18; G1; M3): thiết kế ~88px, nhãn một dòng, điều kiện một hàng, tên admin hàng riêng dưới nhãn (trước điều kiện),
 * hạn · số lượt · mã một hàng đáy, một phiếu không trộn "99.000đ" với "99k". Dữ liệu giả cố tình có tên 40 ký tự, tên lặp số và mã dài 15 ký tự cùng "Còn 3 lượt".
 * Tên admin ở hàng riêng rộng hết cột, tối đa hai dòng (M3): phiếu có tên cao thêm đúng chiều cao hàng tên (20px một dòng, 40px hai dòng). Đo ở 375px: phiếu tên 40 ký tự + hàng đáy gãy 138px (trước khi tên xuống hàng riêng: 118px), phiếu tên ngắn 98px, phiếu trơn 88px. Nút chính giữ cỡ và nằm trọn trong phiếu.
 * Ở 320px (máy nhỏ nhất của Zalo) chỉ giữ hai điều: mã không bị cắt, tên không quá hai dòng và không đẩy nút. API mock toàn bộ.
 */

test.describe('Phiếu mã giảm giá ở 375px', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test.beforeEach(({ api }) => {
    mockDiscovery(api, { returning: true });
    mockHomeEngagement(api);
    mockCollectable(api, COLLECT as never);
    mockWallet(api, WALLET as never);
    mockCouponHistory(api);
  });

  test('Mã của tôi: phiếu 88 đến 96px (hàng đáy gãy thì 104px), nhãn một dòng, không trộn cách ghi số', async ({ page }) => {
    await page.goto('/offers?tab=wallet');
    await expectCompactTickets(page.getByRole('tabpanel', { name: 'Mã của tôi' }).getByRole('group'), WALLET.length);
    await expectNameVisibleWhole(page.getByRole('tabpanel', { name: 'Mã của tôi' }));
    await expectButtonsStable(page.getByRole('tabpanel', { name: 'Mã của tôi' }).getByRole('group'));
  });

  test('Nhận mã: phiếu có tên, mã dài và "Còn 3 lượt" vẫn trong khung 104px, cạnh phiếu trơn chênh không quá 16px', async ({ page }) => {
    await page.goto('/offers?codes=all');
    await expectCompactTickets(page.getByRole('region', { name: 'Nhận mã', exact: true }).getByRole('group'), COLLECT.length);
    await expectNameVisibleWhole(page.getByRole('region', { name: 'Nhận mã', exact: true }));
  });

  test('Nhận mã: tên admin 40 ký tự xuống tối đa hai dòng, nút "Lưu mã" giữ cỡ và nằm trọn trong phiếu (M3)', async ({ page }) => {
    await page.goto('/offers?codes=all');
    const panel = page.getByRole('region', { name: 'Nhận mã', exact: true });
    const groups = panel.getByRole('group');
    await expect(groups).toHaveCount(COLLECT.length, { timeout: 15_000 });
    const name = panel.getByTestId('voucher-name').filter({ hasText: LONG_NAME }).first();
    await expect(name).toBeVisible();
    const h = (await name.boundingBox())!.height;
    expect(h, `tên cao ${h}px`).toBeGreaterThan(24);
    expect(h, `tên cao ${h}px`).toBeLessThanOrEqual(41);
    const nameW = (await name.boundingBox())!.width;
    const metaW = (await name.locator('xpath=following-sibling::*[@data-testid="voucher-meta"]').boundingBox())!.width;
    expect(nameW, `tên rộng ${nameW}px, điều kiện ${metaW}px`).toBeGreaterThan(140);
    await expectButtonsStable(groups);
  });
});

test.describe('Phiếu mã giảm giá ở 320px', () => {
  test.use({ viewport: { width: 320, height: 812 } });

  test.beforeEach(({ api }) => {
    mockDiscovery(api, { returning: true });
    mockHomeEngagement(api);
    mockCollectable(api, COLLECT as never);
    mockWallet(api, WALLET as never);
    mockCouponHistory(api);
  });

  test('Nhận mã: mã dài 15 ký tự không bị cắt, tên 40 ký tự không quá hai dòng và không đẩy nút ra ngoài phiếu (M3)', async ({ page }) => {
    await page.goto('/offers?codes=all');
    await expectNarrowTickets(page.getByRole('region', { name: 'Nhận mã', exact: true }));
  });

  test('Mã của tôi: mã 33 ký tự hiện trọn trong cột chữ ở 320px và 390px, mã ngắn vẫn một dòng', async ({ page, api }) => {
    mockWallet(api, LONG_CODE_TICKETS as never);
    await page.goto('/offers?tab=wallet');
    const panel = page.getByRole('tabpanel', { name: 'Mã của tôi' });
    await expectLongCodeWhole(panel);
    await page.setViewportSize({ width: 390, height: 812 });
    await expectLongCodeWhole(panel);
  });
});

// w81-06: từ 27/12 hạn rơi sang năm sau, chữ hạn có năm. Hàng đáy vẫn tối đa hai dòng, phiếu vẫn trong khung như ngày thường.
for (const width of [375, 320] as const) {
  test.describe(`Phiếu mã giảm giá cuối năm ở ${width}px (hạn sang năm sau)`, () => {
    test.use({ viewport: { width, height: 812 } });

    test.beforeEach(async ({ page, api }) => {
      await page.clock.setFixedTime(YEAR_END_NOW);
      mockDiscovery(api, { returning: true });
      mockHomeEngagement(api);
      mockCollectable(api, ticketsAt(COLLECT, YEAR_END_NOW) as never);
      mockWallet(api, ticketsAt(WALLET, YEAR_END_NOW) as never);
      mockCouponHistory(api);
    });

    if (width === 375) {
      test('Mã của tôi: phiếu trong khung 88 đến 104px dù chữ hạn có năm', async ({ page }) => {
        await page.goto('/offers?tab=wallet');
        await expectCompactTickets(page.getByRole('tabpanel', { name: 'Mã của tôi' }).getByRole('group'), WALLET.length);
      });

      test('Nhận mã: phiếu có tên, mã dài và "Còn 3 lượt" vẫn trong khung 104px dù chữ hạn có năm', async ({ page }) => {
        await page.goto('/offers?codes=all');
        const panel = page.getByRole('region', { name: 'Nhận mã', exact: true });
        // Ca thử phải thật sự có chữ hạn kèm năm (NHANLOCXANH2026 hạn 02/01 năm sau), không thì spec xanh mà không thử gì.
        await expect(panel.getByTestId('voucher-foot').filter({ hasText: /\d{2}\/\d{2}\/\d{2,4}/ }).first()).toBeVisible({ timeout: 15_000 });
        await expectCompactTickets(panel.getByRole('group'), COLLECT.length);
      });
    } else {
      test('Nhận mã: mã dài không bị cắt, tên không quá hai dòng, nút trong phiếu dù chữ hạn có năm', async ({ page }) => {
        await page.goto('/offers?codes=all');
        await expectNarrowTickets(page.getByRole('region', { name: 'Nhận mã', exact: true }));
      });
    }
  });
}

