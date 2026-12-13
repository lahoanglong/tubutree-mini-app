import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect, makeUser, mockSession } from './support/mock-api';
import { mockExternalPoints } from './support/external-points-mocks';
import { tourEntries } from './support/tour';
import { mockTourWorld } from './support/tour-world';

/**
 * Zalo Mini App E2E - Tích điểm đơn sàn bằng mã vận đơn (B6 bước 2, trang /points/scan).
 * Kiểm: dải "gấp đôi" lấy số từ config, gửi mã thành công hiện sàn/điểm chờ/mốc cộng, lỗi theo `code` hiện câu của app,
 * cờ tắt thì báo chưa mở.
 */
// Mốc tương lai tính từ giờ chạy, đúng 12:00 UTC để ngày hiển thị giống nhau ở mọi múi giờ phổ biến.
const FUTURE = new Date(Date.now() + 7 * 864e5);
FUTURE.setUTCHours(12, 0, 0, 0);
const pad2 = (n: number) => String(n).padStart(2, '0');
const FUTURE_LABEL = `${pad2(FUTURE.getUTCDate())}/${pad2(FUTURE.getUTCMonth() + 1)}/${FUTURE.getUTCFullYear()}`;
// Đặt EXT_POINTS_SHOTS_DIR để chụp ảnh màn quét (W44: nút lùi, nút sau khi quét).
const SHOTS = process.env.EXT_POINTS_SHOTS_DIR;
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test.describe('Zalo Mini App E2E - Tích điểm đơn sàn', () => {
  test.beforeEach(({ api }) => {
    mockSession(api, makeUser({ id: 'user-ext', fullName: 'Nguyễn Văn A' }));
  });

  test('gửi mã thành công: dải gấp đôi, kết quả có sàn, điểm chờ và mốc dự kiến', async ({ page, api }) => {
    mockExternalPoints(api, {
      submit: {
        status: 'CLAIMED', claimId: 'c1', channel: 'Shopee', maskedCode: 'SPX***789', points: 1250,
        expectedCreditAt: FUTURE.toISOString(), message: 'ok',
      },
    });
    await page.goto('/points/scan');

    await expect(page.getByText('Mua trong Mini App: tích gấp đôi')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Đơn sàn 1% · Mua trong Mini App từ 2%, nhân theo hạng')).toBeVisible();

    await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
    await page.getByRole('button', { name: 'Tích điểm' }).click();

    const result = page.getByTestId('claim-result');
    await expect(result).toContainText('Đã ghi nhận đơn Shopee SPX***789');
    await expect(result).toContainText('1.250 Điểm Xanh đang chờ cộng');
    await expect(result).toContainText(`Dự kiến cộng từ ${FUTURE_LABEL}`);
    expect(api.callsTo('POST', '/me/external-points/claims').map((c) => c.body)).toEqual([{ code: 'SPXVN0123456789', via: 'typed' }]);
  });

  test('mã đã tích: hiện câu tiếng Việt theo code, không có khối kết quả', async ({ page, api }) => {
    mockExternalPoints(api, { submit: { rejectCode: 'ALREADY_CLAIMED', status: 409, message: 'Mã này đã được tích điểm.' } });
    await page.goto('/points/scan');

    await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
    await page.getByRole('button', { name: 'Tích điểm' }).click();

    await expect(page.getByRole('alert').filter({ hasText: 'Mã này đã tích điểm trước đó.' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('claim-result')).toHaveCount(0);
  });

  test('mã đang có người khác chờ: hiện câu CLAIMED_BY_OTHER, không có dòng đang tìm hay đã ghi nhận', async ({ page, api }) => {
    mockExternalPoints(api, {
      submit: {
        status: 'CLAIMED_BY_OTHER', claimId: null, channel: null, maskedCode: 'SPX***789', points: null,
        expectedCreditAt: null, message: 'Mã này đang được một tài khoản khác dùng để tích điểm.',
      },
    });
    await page.goto('/points/scan');

    await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
    await page.getByRole('button', { name: 'Tích điểm' }).click();

    const result = page.getByTestId('claim-result');
    await expect(result).toContainText('Mã này đang tích điểm cho tài khoản khác. Nếu là đơn của bạn, hãy nhắn Tubu Tree nhé.', { timeout: 15_000 });
    await expect(result).not.toContainText('Chưa thấy đơn này');
    await expect(result).not.toContainText('Đã ghi nhận đơn');
    expect(api.callsTo('POST', '/me/external-points/claims').map((c) => c.body)).toEqual([{ code: 'SPXVN0123456789', via: 'typed' }]);
  });

  test('cờ tắt: vào thẳng URL thì báo chưa mở', async ({ page, api }) => {
    mockExternalPoints(api, { enabled: false });
    await page.goto('/points/scan');

    await expect(page.getByText('Chưa mở', { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Tích điểm' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Về trang chủ' })).toBeVisible();
  });

  test.describe('vào từ thẻ trong hộp hàng', () => {
    test('link thẻ: lời chào theo sàn, ba bước, nút quét là nút chính; nhãn nguồn và đợt thẻ đi kèm sự kiện', async ({ page, api }) => {
      mockExternalPoints(api);
      await page.goto('/points/scan?src=shopee&card=2611');

      const welcome = page.getByTestId('card-welcome');
      await expect(welcome).toContainText('Cảm ơn bạn đã mua Tubu Tree trên Shopee', { timeout: 15_000 });
      // Ba bước nằm ở hướng dẫn chung đầu màn (W42), gọn dưới 120px; lời chào không lặp lại.
      const guide = page.getByTestId('scan-guide');
      await expect(guide.locator('li')).toHaveCount(3);
      await expect(guide).toContainText('Quét mã vận đơn Shopee, TikTok, Lazada');
      await expect(guide).toContainText('Tích 1% giá trị đơn thành Điểm Xanh');
      expect((await guide.boundingBox())!.height).toBeLessThanOrEqual(120);
      await expect(welcome).not.toContainText('1. ');
      const scan = page.getByRole('button', { name: 'Quét mã trên nhãn' });
      await expect(scan).toBeVisible();
      const [scanBox, submitBox] = await Promise.all([scan.boundingBox(), page.getByRole('button', { name: 'Tích điểm' }).boundingBox()]);
      expect(scanBox!.y).toBeLessThan(submitBox!.y);
      expect(scanBox!.width).toBeGreaterThan(submitBox!.width * 0.9);

      // Sự kiện gom lô, gửi mỗi 10 giây.
      await expect
        .poll(() => api.callsTo('POST', '/events').flatMap((c) => (c.body as { events: { entrySource?: string; campaign?: string }[] }).events), { timeout: 25_000 })
        .toEqual(expect.arrayContaining([expect.objectContaining({ entrySource: 'shopee', campaign: 'card-2611' })]));
    });

    test('?code= điền sẵn mã vào ô và không tự gửi', async ({ page, api }) => {
      mockExternalPoints(api);
      await page.goto('/points/scan?src=lazada&card=2611&code=spx-vn-0123456789');
      await expect(page.getByLabel('Hoặc nhập mã vận đơn')).toHaveValue('SPXVN0123456789', { timeout: 15_000 });
      await page.waitForTimeout(500);
      expect(api.callsTo('POST', '/me/external-points/claims')).toHaveLength(0);
    });

    test('khách chưa có SĐT: câu giải thích hiện sẵn trước khi xin', async ({ page, api }) => {
      mockSession(api, makeUser({ id: 'user-nophone', phone: null }));
      mockExternalPoints(api);
      await page.goto('/points/scan?src=tiktok&card=2611');
      await expect(page.getByText('Tubu dùng số điện thoại Zalo để ghép đơn và báo khi cộng điểm.')).toBeVisible({ timeout: 15_000 });
    });

    test('quét ngoài Zalo không đọc được: báo nhập tay, mã gõ sẵn vẫn giữ', async ({ page, api }) => {
      mockExternalPoints(api);
      await page.goto('/points/scan?src=shopee&card=2611');
      await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
      await page.getByRole('button', { name: 'Quét mã trên nhãn' }).click();
      await expect(page.getByRole('alert')).toContainText('Bạn nhập mã bằng tay', { timeout: 15_000 });
      await expect(page.getByLabel('Hoặc nhập mã vận đơn')).toHaveValue('SPXVN0123456789');
    });

    test('cờ tắt mà vào từ thẻ: "sắp mở", có nút Xem sản phẩm và Về trang chủ', async ({ page, api }) => {
      mockExternalPoints(api, { enabled: false });
      await page.goto('/points/scan?src=shopee&card=2611');
      await expect(page.getByText('Tích điểm đơn sàn sắp mở')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Xem sản phẩm' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Về trang chủ' })).toBeVisible();
      await expect(page.getByLabel('Hoặc nhập mã vận đơn')).toHaveCount(0);
    });
  });

  test.describe('nút lùi (W44 U3)', () => {
    test('vào từ trang sản phẩm (sheet Điểm Xanh): có nút lùi, tiêu đề không bị đè, bấm thì về đúng trang sản phẩm', async ({ page, api }) => {
      const entry = tourEntries().find((e) => e.key === '/product/:slug')!;
      mockTourWorld(api, makeUser({ id: 'user-ext', fullName: 'Nguyễn Văn A' }));
      entry.setup?.(api);
      mockExternalPoints(api);
      await page.goto(entry.miniapp);
      const earn = page.locator('.tubu-points-earn');
      await expect(earn).toBeVisible({ timeout: 15_000 });
      const pdpPath = new URL(page.url()).pathname;
      await earn.click();
      await page.getByRole('button', { name: 'Gửi đơn sàn để tích điểm' }).click();
      await expect.poll(() => new URL(page.url()).pathname).toBe('/points/scan');
      // Chờ màn quét dựng xong và sheet đã đóng: nút lùi kiểm dưới phải là của màn quét, không phải của trang sản phẩm đang rời đi.
      await expect(page.getByLabel('Hoặc nhập mã vận đơn')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('points-earn-popup')).toHaveCount(0);
      await expect(page.locator('.tubu-points-earn')).toHaveCount(0);
      const back = page.getByRole('button', { name: 'Quay lại' });
      await expect(back).toHaveCount(1);
      await expect(back).toBeVisible();
      // Tiêu đề lùi sang phải nhường chỗ nút lùi nổi, không bị đè.
      await shot(page, 'mini375-scan-from-pdp');
      const backBox = (await back.boundingBox())!;
      const titleBox = (await page.getByRole('heading', { level: 1 }).first().boundingBox())!;
      expect(titleBox.x).toBeGreaterThanOrEqual(backBox.x + backBox.width - 1);
      await back.click();
      await expect.poll(() => new URL(page.url()).pathname).toBe(pdpPath);
    });

    test('vào thẳng URL (như bấm tab giữa): tab gốc, không có nút lùi', async ({ page, api }) => {
      mockExternalPoints(api);
      await page.goto('/points/scan');
      await expect(page.getByLabel('Hoặc nhập mã vận đơn')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Quay lại' })).toHaveCount(0);
      await shot(page, 'mini375-scan-from-tab');
    });
  });

  test.describe('nút sau khi quét nói số điểm đang có (W44 U2)', () => {
    const CLAIMED = {
      status: 'CLAIMED' as const, claimId: 'c1', channel: 'Shopee', maskedCode: 'SPX***789', points: 1250,
      expectedCreditAt: FUTURE.toISOString(), message: 'ok',
    };
    for (const width of [360, 375]) {
      test(`${width}px có 1.200 điểm dùng được: "Dùng 1.200 Điểm Xanh đang có" vừa một dòng`, async ({ page, api }) => {
        mockExternalPoints(api, { submit: CLAIMED });
        api.get('/me/loyalty', { pointsBalance: 1000, pointsMarketplaceBalance: 200, lockedPoints: 0 });
        await page.setViewportSize({ width, height: 800 });
        await page.goto('/points/scan');
        await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
        await page.getByRole('button', { name: 'Tích điểm' }).click();
        const cta = page.getByRole('button', { name: 'Dùng 1.200 Điểm Xanh đang có' });
        await expect(cta).toBeVisible({ timeout: 15_000 });
        expect((await cta.boundingBox())!.height).toBeLessThanOrEqual(52);
        await shot(page, `mini${width}-scan-cta-points`);
      });
    }

    test('chưa có điểm dùng được: "Dùng điểm mua lần sau"', async ({ page, api }) => {
      mockExternalPoints(api, { submit: CLAIMED });
      api.get('/me/loyalty', { pointsBalance: 0, lockedPoints: 0 });
      await page.goto('/points/scan');
      await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
      await page.getByRole('button', { name: 'Tích điểm' }).click();
      await expect(page.getByRole('button', { name: 'Dùng điểm mua lần sau' })).toBeVisible({ timeout: 15_000 });
      await shot(page, 'mini375-scan-cta-zero');
    });
  });

  test.describe('thẻ gợi ý sau khi quét (w55-01)', () => {
    const CLAIMED = {
      status: 'CLAIMED' as const, claimId: 'c1', channel: 'Shopee', maskedCode: 'SPX***789', points: 1250,
      expectedCreditAt: FUTURE.toISOString(), message: 'ok',
    };
    const pair = (id: string, price: number) => ({
      bottle: { productId: `b-${id}`, slug: `chai-${id}`, name: `Nước rửa chén ${id} 500ml`, thumbnail: null, price: 68_000, compareAt: null, sizeLabel: '500ml', inStock: true },
      refill: { productId: `r-${id}`, slug: `refill-${id}`, name: `Túi Refill nước rửa chén ${id} 2L`, thumbnail: null, variationId: `v-${id}`, price, compareAt: null, sizeLabel: '2L', inStock: true, tubu: true },
      savingPct: 20,
    });
    for (const width of [320, 360, 375]) {
      test(`${width}px: một dòng giá trị điểm + hai gói Refill một chạm, một nút chính, "Quét đơn khác" là nút phụ, không tràn ngang, chạm >= 44px`, async ({ page, api }) => {
        mockExternalPoints(api, { submit: CLAIMED });
        api.get('/me/loyalty', { pointsBalance: 0, lockedPoints: 0 });
        api.get('/catalog/refill-pairs/landing', { enabled: true, pairs: [pair('a', 200_000), pair('b', 230_000), pair('c', 250_000)] });
        await page.setViewportSize({ width, height: 800 });
        await page.goto('/points/scan');
        await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
        await page.getByRole('button', { name: 'Tích điểm' }).click();
        const card = page.getByTestId('post-scan-offer');
        await expect(card).toBeVisible({ timeout: 15_000 });
        // Mock: vnd_per_point_redeem = 1, max_redeem_pct = 0,2 → 1.250 điểm = 1.250đ, dùng hết với đơn từ 6.250đ (làm tròn lên 7.000đ).
        await expect(page.getByTestId('post-scan-value')).toHaveText('≈ 1.250đ giảm cho đơn từ 7.000đ');
        const adds = card.getByRole('button', { name: /^Thêm / });
        await expect(adds).toHaveCount(2);
        for (const add of await adds.all()) expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        // Thẻ ba dòng (giá trị + hai gói): không cao quá ba hàng chạm 44px cộng lề.
        expect((await card.boundingBox())!.height).toBeLessThanOrEqual(3 * 44 + 3 * 8 + 24 + 8);
        const primary = page.getByTestId('scan-shop-now').getByRole('button', { name: 'Dùng điểm mua lần sau' });
        await expect(primary).toBeVisible();
        const another = page.getByTestId('scan-another').getByRole('button', { name: 'Quét đơn khác' });
        await expect(another).toBeVisible();
        expect((await another.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        // w81-01: một lối quét tiếp trên màn kết quả, thẻ quét ẩn.
        await expect(page.getByRole('button', { name: 'Quét mã trên nhãn' })).toHaveCount(0);
        await expect(page.getByLabel('Hoặc nhập mã vận đơn')).toHaveCount(0);
        const order = await page.evaluate(() => {
          const y = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().top;
          return [y('post-scan-offer'), y('scan-shop-now'), y('scan-another')];
        });
        expect(order[0]).toBeLessThan(order[1]!);
        expect(order[1]).toBeLessThan(order[2]!);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        await shot(page, `mini${width}-scan-post-offer`);
      });
    }
  });
});
