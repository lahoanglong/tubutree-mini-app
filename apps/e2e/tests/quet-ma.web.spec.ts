import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, makeUser, mockSession, test, type MockApi } from './support/mock-api';
import { seedSession } from './support/a11y-buyer';
import { mockExternalPoints } from './support/external-points-mocks';
import { mockNoSession } from './support/flash-slot-mocks';

/**
 * Web `/quet-ma` quét và tích điểm đơn sàn ngay trên web (W44 U5): khách chưa đăng nhập thấy một nút chính "Đăng nhập để tích điểm" quay lại
 * đúng trang (giữ utm_source, card); khách đã đăng nhập thấy khung quét camera ngay đầu thẻ (W46, camera trước) với nút "Bật camera quét ngay"
 * giữa khung và hai lối phụ "Chụp / chọn ảnh", "Nhập mã thủ công"; kết quả, nút mua sắm theo điểm đang có và "Lịch sử tích điểm đơn sàn";
 * tài khoản chưa có SĐT nhập số ngay trên màn quét (W45). Đơn có SĐT người nhận khác SĐT tài khoản: hộp "Xác nhận SĐT nhận hàng" hỏi 4 số cuối
 * (W46). Máy giống iPhone (không có BarcodeDetector): ảnh mã vạch đọc bằng bộ đọc JS nạp lười rồi tự gửi. Vòng camera trực tiếp kiểm ở spec
 * thành phần. Đặt QUET_MA_SHOTS_DIR để chụp ảnh 360px và 375px.
 */
const SHOTS = process.env.QUET_MA_SHOTS_DIR;
const WIDTHS = [360, 375] as const;

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'màn quét là màn điện thoại, chỉ chạy ở một project');
});

function quietShell(api: MockApi): void {
  // Lời gọi phụ của khung trang (đếm giỏ, gợi ý, sự kiện) không phải đối tượng của spec này.
  api.allowUnmocked('GET /:a', 'GET /:a/:b', 'GET /:a/:b/:c', 'POST /events/:a', 'POST /events/:a/:b');
}

async function loggedIn(page: Page, api: MockApi, phone: string | null, phoneVerified = phone !== null): Promise<void> {
  const user = mockSession(api, makeUser({ id: 'u-quet-ma', fullName: 'Nguyễn Văn An', phone: phone ?? undefined }));
  let me = { id: user.id, fullName: user.fullName, email: null, avatarUrl: null, dob: null, onboarded: true, segments: [], phone, phoneVerified };
  api.get('/me', () => me);
  api.patch('/me/contact-phone', ({ call }) => {
    me = { ...me, phone: (call.body as { phone: string }).phone, phoneVerified: false };
    return me;
  });
  api.get('/me/loyalty', { pointsBalance: 1000, pointsMarketplaceBalance: 200, lockedPoints: 0 });
  await seedSession(page);
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function noHorizontalScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test.describe('Web /quet-ma: tích điểm đơn sàn trên web (W44)', () => {
  for (const width of WIDTHS) {
    test(`${width}px khách chưa đăng nhập: một nút chính đăng nhập quay lại /quet-ma giữ utm_source và card, lối phụ mở Mini App`, async ({ page, api }) => {
      mockNoSession(api);
      mockExternalPoints(api, { guestEnabled: false, miniLive: true });
      quietShell(api);
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/quet-ma?utm_source=shopee&card=2611&fbclid=x');
      const login = page.getByRole('link', { name: 'Đăng nhập để tích điểm' });
      await expect(login).toBeVisible({ timeout: 20_000 });
      const href = new URL((await login.getAttribute('href'))!, 'http://x');
      expect(href.pathname).toBe('/dang-nhap');
      const back = new URL(href.searchParams.get('returnTo')!, 'http://x');
      expect(back.pathname).toBe('/quet-ma');
      expect(Object.fromEntries(back.searchParams)).toEqual({ utm_source: 'shopee', card: '2611' });
      await expect(page.getByRole('link', { name: 'Hoặc quét trong Tubu Tree trên Zalo' })).toBeVisible();
      await expect(page.getByLabel('Hoặc nhập mã vận đơn')).toHaveCount(0);
      await noHorizontalScroll(page);
      await shot(page, `web${width}-quet-ma-guest`);
    });

    test(`${width}px đã đăng nhập: khung quét camera trước, mở "Nhập mã thủ công", gửi, thấy kết quả, nút "Dùng 1.200 Điểm Xanh đang có"`, async ({ page, api }) => {
      await loggedIn(page, api, '0901234567');
      mockExternalPoints(api, {
        submit: {
          status: 'CLAIMED', claimId: 'c1', channel: 'Shopee', maskedCode: 'SPX***789', points: 1250,
          expectedCreditAt: new Date(Date.now() + 7 * 864e5).toISOString(), message: 'ok',
        },
      });
      quietShell(api);
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/quet-ma');
      const scanner = page.getByTestId('claim-scanner');
      const start = scanner.getByRole('button', { name: 'Bật camera quét ngay' });
      await expect(start).toBeVisible({ timeout: 20_000 });
      await expect(scanner).toContainText('Đưa mã vạch/QR trên phiếu giao hàng vào khung');
      await expect(page.getByTestId('claim-photo-scan')).toHaveText('Chụp / chọn ảnh');
      const manual = page.getByTestId('claim-manual-toggle');
      await expect(manual).toHaveText('Nhập mã thủ công');
      await expect(page.getByLabel('Hoặc nhập mã vận đơn')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Lịch sử tích điểm đơn sàn' })).toBeVisible();
      // Camera trước: khung quét nằm trọn trong màn đầu, trên hai viên thuốc.
      const frame = (await scanner.locator('.tubu-scanner__frame').boundingBox())!;
      expect(frame.y + frame.height).toBeLessThanOrEqual(800);
      expect(Math.round(frame.height)).toBe(Math.round((frame.width * 3) / 4));
      // Chữ hai viên thuốc không tràn viền ở 360px.
      for (const pill of await scanner.locator('.tubu-scanner__pill').all()) {
        expect(await pill.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      }
      await noHorizontalScroll(page);
      await shot(page, `web${width}-quet-ma-authed`);
      await manual.click();
      const input = page.getByLabel('Hoặc nhập mã vận đơn');
      await expect(input).toBeVisible();
      await input.fill('SPXVN0123456789');
      await page.getByRole('button', { name: 'Tích điểm', exact: true }).click();
      const result = page.getByTestId('claim-result');
      await expect(result).toContainText('Đã ghi nhận đơn Shopee SPX***789');
      await expect(result).toContainText('1.250 Điểm Xanh đang chờ cộng');
      await expect(page.getByTestId('scan-shop-now').getByRole('button')).toHaveText('Dùng 1.200 Điểm Xanh đang có');
      expect(api.callsTo('POST', '/me/external-points/claims').map((c) => c.body)).toEqual([{ code: 'SPXVN0123456789', via: 'typed' }]);
      await noHorizontalScroll(page);
      await shot(page, `web${width}-quet-ma-result`);
    });
  }

  for (const width of WIDTHS) {
    test(`${width}px sau khi quét (w55-01): dòng giá trị điểm + hai gói Refill một chạm, nút chính "Dùng điểm mua lần sau", "Quét đơn khác" là nút phụ, không tràn ngang`, async ({ page, api }) => {
      await loggedIn(page, api, '0901234567');
      api.get('/me/loyalty', { pointsBalance: 0, pointsMarketplaceBalance: 0, lockedPoints: 0 });
      mockExternalPoints(api, {
        submit: {
          status: 'CLAIMED', claimId: 'c1', channel: 'Shopee', maskedCode: 'SPX***789', points: 1250,
          expectedCreditAt: new Date(Date.now() + 7 * 864e5).toISOString(), message: 'ok',
        },
      });
      const pair = (id: string, price: number) => ({
        bottle: { productId: `b-${id}`, slug: `chai-${id}`, name: `Nước rửa chén ${id} 500ml`, thumbnail: null, price: 68_000, compareAt: null, sizeLabel: '500ml', inStock: true },
        refill: { productId: `r-${id}`, slug: `refill-${id}`, name: `Túi Refill nước rửa chén ${id} 2L`, thumbnail: null, variationId: `v-${id}`, price, compareAt: null, sizeLabel: '2L', inStock: true, tubu: true },
        savingPct: 20,
      });
      api.get('/catalog/refill-pairs/landing', { enabled: true, pairs: [pair('a', 200_000), pair('b', 230_000), pair('c', 250_000)] });
      quietShell(api);
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/quet-ma');
      await page.getByTestId('claim-manual-toggle').click({ timeout: 20_000 });
      await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
      await page.getByRole('button', { name: 'Tích điểm', exact: true }).click();
      const card = page.getByTestId('post-scan-offer');
      await expect(card).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('post-scan-value')).toHaveText('≈ 1.250đ giảm cho đơn từ 7.000đ');
      const adds = card.getByRole('button', { name: /^Thêm / });
      await expect(adds).toHaveCount(2);
      for (const add of await adds.all()) expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(page.getByTestId('scan-shop-now').getByRole('button')).toHaveText('Dùng điểm mua lần sau');
      const another = page.getByTestId('scan-another').getByRole('button', { name: 'Quét đơn khác' });
      await expect(another).toBeVisible();
      expect((await another.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      // w81-01: một lối quét tiếp trên màn kết quả, khung quét và lối nhập tay ẩn.
      await expect(page.getByTestId('claim-scanner')).toBeHidden();
      await expect(page.getByTestId('claim-manual-toggle')).toBeHidden();
      const order = await page.evaluate(() => {
        const y = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().top;
        return [y('post-scan-offer'), y('scan-shop-now'), y('scan-another')];
      });
      expect(order[0]).toBeLessThan(order[1]!);
      expect(order[1]).toBeLessThan(order[2]!);
      await noHorizontalScroll(page);
      await shot(page, `web${width}-quet-ma-post-offer`);
      await another.click();
      await expect(page.getByTestId('claim-result')).toHaveCount(0);
      await expect(page.getByTestId('scan-shop-now')).toHaveCount(0);
      await expect(page.getByTestId('claim-scanner')).toBeVisible();
    });
  }

  test('375px tài khoản chưa có SĐT (W45): nhập số ngay trên màn quét, lưu xong hiện khung quét, không còn ghi chú chờ CSKH đối chiếu (W59)', async ({ page, api }) => {
    await loggedIn(page, api, null);
    mockExternalPoints(api, { miniLive: true });
    quietShell(api);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/quet-ma');
    const prompt = page.getByTestId('scan-phone-prompt');
    await expect(prompt).toBeVisible({ timeout: 20_000 });
    await expect(prompt.getByText('Thêm số điện thoại để tích điểm')).toBeVisible();
    await expect(prompt.getByRole('link', { name: 'Hoặc xác minh số trên Zalo để cộng điểm tự động' })).toHaveAttribute('href', /zalo\.me\/s\/\d+\/points\/scan/);
    await expect(page.getByLabel('Hoặc nhập mã vận đơn')).toHaveCount(0);
    await noHorizontalScroll(page);
    await shot(page, 'web375-quet-ma-no-phone');
    await prompt.getByLabel('Số điện thoại đặt hàng').fill('0912 345 678');
    await prompt.getByRole('button', { name: 'Lưu số và tích điểm' }).click();
    await expect(page.getByTestId('claim-scanner')).toBeVisible();
    await expect(page.getByTestId('claim-unverified-note')).toHaveCount(0);
    expect(api.callsTo('PATCH', '/me/contact-phone').map((c) => c.body)).toEqual([{ phone: '0912345678' }]);
    await shot(page, 'web375-quet-ma-phone-saved');
  });
});

/** Ảnh PNG mã vạch Code 128 (bộ B) của `text`, vẽ bằng canvas trong trang: giống ảnh khách chụp nhãn SPX/J&T. */
async function code128Png(page: Page, text: string): Promise<Buffer> {
  const zxing = createRequire(resolve(__dirname, '../../web/package.json'))('@zxing/library') as { Code128Reader: { CODE_PATTERNS: Int32Array[] } };
  const values = [104, ...Array.from(text, (ch) => ch.charCodeAt(0) - 32)];
  const check = values.reduce((sum, v, i) => sum + v * Math.max(i, 1), 0) % 103;
  const widths = [...values, check, 106].flatMap((v) => Array.from(zxing.Code128Reader.CODE_PATTERNS[v]!));
  const dataUrl = await page.evaluate((ws) => {
    const px = 4;
    const total = ws.reduce((a, b) => a + b, 0);
    const canvas = document.createElement('canvas');
    canvas.width = (total + 40) * px;
    canvas.height = 260;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    let x = 20 * px;
    ws.forEach((w, i) => {
      if (i % 2 === 0) ctx.fillRect(x, 30, w * px, 200);
      x += w * px;
    });
    return canvas.toDataURL('image/png');
  }, widths);
  return Buffer.from(dataUrl.split(',')[1]!, 'base64');
}

test.describe('Web /quet-ma trên iPhone: Safari, Zalo, Facebook không có BarcodeDetector (W45)', () => {
  test('375px: có nút "Bật camera quét ngay" và lối "Chụp / chọn ảnh"; chọn ảnh mã vạch thì bộ đọc JS (nạp lười) đọc rồi tự gửi via=scan, 0 lỗi', async ({ page, api }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.addInitScript(() => {
      delete (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
    });
    await loggedIn(page, api, '0901234567', false);
    mockExternalPoints(api, {
      submit: { status: 'REVIEW', claimId: 'c2', channel: 'Shopee', maskedCode: 'SPX***789', points: 1250, expectedCreditAt: null, message: 'ok' },
    });
    quietShell(api);
    // Chunk bộ đọc JS nhận ra qua tên lỗi riêng của ZXing (chỉ có trong chunk đó, tên tệp là mã băm).
    let zxingLoads = 0;
    page.on('response', async (res) => {
      if (res.request().resourceType() !== 'script') return;
      if ((await res.text().catch(() => '')).includes('ChecksumException')) zxingLoads++;
    });
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/quet-ma');
    const scanBtn = page.getByRole('button', { name: 'Bật camera quét ngay' });
    await expect(scanBtn).toBeVisible({ timeout: 20_000 });
    const photoBtn = page.getByTestId('claim-photo-scan');
    await expect(photoBtn).toHaveText('Chụp / chọn ảnh');
    await expect(photoBtn).toBeVisible();
    expect(await page.evaluate(() => 'BarcodeDetector' in window)).toBe(false);
    const picker = page.getByTestId('claim-photo-input');
    await expect(picker).toHaveAttribute('accept', 'image/*');
    await expect(picker).toHaveAttribute('capture', 'environment');
    await expect(page.getByTestId('claim-unverified-note')).toHaveCount(0);
    await noHorizontalScroll(page);
    await shot(page, 'web375-quet-ma-ios');

    await page.waitForLoadState('networkidle');
    expect(zxingLoads).toBe(0);
    const chooser = page.waitForEvent('filechooser');
    await photoBtn.click();
    await (await chooser).setFiles({ name: 'nhan-spx.png', mimeType: 'image/png', buffer: await code128Png(page, 'SPXVN0123456789') });
    await expect(page.getByTestId('claim-result')).toContainText('Tubu đang kiểm tra đơn này', { timeout: 15_000 });
    // Bộ đọc JS là chunk riêng: không tải lúc mở trang, tải đúng một lần sau khi khách chọn ảnh.
    await expect.poll(() => zxingLoads).toBe(1);
    expect(api.callsTo('POST', '/me/external-points/claims').map((c) => c.body)).toEqual([{ code: 'SPXVN0123456789', via: 'scan' }]);
    await shot(page, 'web375-quet-ma-ios-photo-read');
    expect(errors).toEqual([]);
  });
});

test.describe('Web /quet-ma: xác nhận 4 số cuối SĐT người nhận (W46)', () => {
  const CLAIMED_SHOPEE = {
    status: 'CLAIMED' as const, claimId: 'c3', channel: 'Shopee', maskedCode: 'SPX***789', points: 1250,
    expectedCreditAt: new Date(Date.now() + 7 * 864e5).toISOString(), message: 'ok',
  };
  const required = (channel: string) => ({
    rejectCode: 'PHONE_CONFIRM_REQUIRED', status: 403, message: 'Cần xác nhận 4 số cuối SĐT người nhận trên đơn sàn để tích điểm đơn này.',
    extra: { channel, requiredDigits: 10 },
  });

  for (const width of WIDTHS) {
    test(`${width}px Shopee: SĐT lệch thì hộp hỏi đủ 10 số, nhập đủ thì tích điểm, không lộ số nào của SĐT trên đơn`, async ({ page, api }) => {
      await loggedIn(page, api, '0901234567');
      mockExternalPoints(api, { submit: [required('shopee'), CLAIMED_SHOPEE] });
      quietShell(api);
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/quet-ma');
      await page.getByTestId('claim-manual-toggle').click({ timeout: 20_000 });
      await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
      await page.getByRole('button', { name: 'Tích điểm', exact: true }).click();

      const dialog = page.getByRole('dialog', { name: 'Xác nhận SĐT nhận hàng' });
      await expect(dialog).toBeVisible();
      const field = dialog.getByLabel('Nhập số điện thoại người nhận trên đơn Shopee (đủ 10 số)');
      await expect(field).toBeFocused();
      await expect(field).toHaveAttribute('inputmode', 'numeric');
      await expect(field).toHaveAttribute('pattern', '[0-9]*');
      await expect(field).toHaveAttribute('maxlength', '10');
      await expect(dialog).toContainText(
        'Đây là số người nhận ghi trên đơn Shopee, có thể khác số tài khoản của bạn.',
      );
      await expect(dialog.getByRole('button', { name: 'Xác nhận & Tích điểm' })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Quét đơn khác' })).toBeVisible();
      await expect(page.getByTestId('claim-error')).toHaveCount(0);
      await noHorizontalScroll(page);
      await shot(page, `web${width}-quet-ma-phone-confirm`);

      await field.fill('0912348326');
      await dialog.getByRole('button', { name: 'Xác nhận & Tích điểm' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId('claim-result')).toContainText('1.250 Điểm Xanh đang chờ cộng');
      expect(api.callsTo('POST', '/me/external-points/claims').map((c) => c.body)).toEqual([
        { code: 'SPXVN0123456789', via: 'typed' },
        { code: 'SPXVN0123456789', via: 'typed', recipientPhone: '0912348326' },
      ]);
      await shot(page, `web${width}-quet-ma-phone-confirmed`);
    });
  }

  test('375px Lazada: sai thì báo còn 2 lượt kèm lối nhắn CSKH; sai lần 3 khoá đơn, nút xác nhận tắt', async ({ page, api }) => {
    await loggedIn(page, api, '0901234567');
    mockExternalPoints(api, {
      submit: [
        required('lazada'),
        { rejectCode: 'PHONE_CONFIRM_WRONG', status: 403, message: '4 số cuối SĐT người nhận chưa khớp đơn sàn.', extra: { channel: 'lazada', requiredDigits: 10, remainingAttempts: 2 } },
        {
          rejectCode: 'PHONE_CONFIRM_LOCKED', status: 429, message: 'Bạn đã nhập sai 4 số cuối SĐT người nhận 3 lần.',
          extra: { channel: 'lazada', requiredDigits: 10, remainingAttempts: 0 },
        },
      ],
    });
    quietShell(api);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/quet-ma');
    await page.getByTestId('claim-manual-toggle').click({ timeout: 20_000 });
    await page.getByLabel('Hoặc nhập mã vận đơn').fill('LZDVN0123456789');
    await page.getByRole('button', { name: 'Tích điểm', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Xác nhận SĐT nhận hàng' });
    const field = dialog.getByLabel('Nhập số điện thoại người nhận trên đơn Lazada (đủ 10 số)');
    await field.fill('0909999921');
    await dialog.getByRole('button', { name: 'Xác nhận & Tích điểm' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Số điện thoại chưa khớp đơn. Bạn xem lại số người nhận trên phiếu giao hàng (còn 2 lượt).',
    );
    await expect(dialog.getByRole('link', { name: 'Nhắn Tubu Tree' })).toHaveAttribute('href', /zalo\.me\//);
    await expect(field).toHaveValue('');
    await shot(page, 'web375-quet-ma-phone-wrong');
    await field.fill('0901111111');
    await dialog.getByRole('button', { name: 'Xác nhận & Tích điểm' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('Bạn đã nhập sai 3 lần. Thử lại đơn này sau 24 giờ hoặc nhắn Tubu Tree.');
    await expect(field).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Xác nhận & Tích điểm' })).toBeDisabled();
    await shot(page, 'web375-quet-ma-phone-locked');
    await dialog.getByRole('button', { name: 'Quét đơn khác' }).click();
    await expect(dialog).toHaveCount(0);
    expect(api.callsTo('POST', '/me/external-points/claims')).toHaveLength(3);
  });

  test('375px đã có đơn sàn: hướng dẫn gập một dòng, khung quét lên sát đầu màn', async ({ page, api }) => {
    await loggedIn(page, api, '0901234567');
    mockExternalPoints(api, {
      claims: {
        data: [
          {
            id: 'a', kind: 'SCAN', channel: 'Shopee', maskedCode: 'SPX***001', state: 'CREDITED', points: 300, expectedCreditAt: null,
            creditedAt: '2026-11-05T01:00:00Z', holdUntil: null, createdAt: '2026-10-20T00:00:00Z',
          },
        ],
        meta: { page: 1, limit: 10, total: 1 },
        searching: [],
      } as never,
    });
    quietShell(api);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/quet-ma');
    const toggle = page.getByTestId('scan-guide-toggle');
    await expect(toggle).toHaveText('Hướng dẫn quét mã', { timeout: 20_000 });
    await expect(page.getByTestId('scan-guide')).toHaveCount(0);
    await shot(page, 'web375-quet-ma-guide-collapsed');
    await toggle.click();
    await expect(page.getByTestId('scan-guide').locator('li')).toHaveCount(3);
  });
});


test.describe('Web /quet-ma: sai 4 số cuối không tạo dòng "Đang kiểm tra", nhập lại từ lịch sử (W59)', () => {
  const WRONG_MESSAGE = 'Số điện thoại nhận hàng chưa khớp — kiểm tra lại 4 số cuối trên phiếu giao hàng rồi thử lại.';
  const NEEDS_PHONE = { attemptId: 'att-1', channel: 'lazada', maskedCode: 'LZD***789', createdAt: '2026-11-28T10:00:00Z' };
  const CLAIMED = {
    status: 'CLAIMED' as const, claimId: 'c9', channel: 'lazada', maskedCode: 'LZD***789', points: 640,
    expectedCreditAt: new Date(Date.now() + 7 * 864e5).toISOString(), message: 'ok',
  };
  const required = {
    rejectCode: 'PHONE_CONFIRM_REQUIRED', status: 403, message: 'Cần xác nhận 4 số cuối SĐT người nhận trên đơn sàn để tích điểm đơn này.',
    extra: { channel: 'lazada', requiredDigits: 10 },
  };
  const wrong = (remainingAttempts: number) => ({
    rejectCode: 'PHONE_CONFIRM_WRONG', status: 403, message: WRONG_MESSAGE, extra: { channel: 'lazada', requiredDigits: 10, remainingAttempts },
  });

  for (const width of [360, 375, 1280] as const) {
    test(`${width}px: nhập sai rồi đóng hộp, đơn nằm ở "Chờ bạn nhập số điện thoại người nhận"; chạm dòng, sai lần nữa vẫn ở hộp, nhập đúng thì ghi nhận và tích điểm`, async ({ page, api }) => {
      await loggedIn(page, api, '0901234567');
      mockExternalPoints(api, { submit: [required, wrong(2)], retry: [wrong(1), CLAIMED] });
      let claims = { data: [], meta: { page: 1, limit: 10, total: 0 }, searching: [] } as Record<string, unknown>;
      api.get('/me/external-points/claims', () => claims);
      quietShell(api);
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/quet-ma');
      await page.getByTestId('claim-manual-toggle').click({ timeout: 20_000 });
      await page.getByLabel('Hoặc nhập mã vận đơn').fill('LZDVN0123456789');
      await page.getByRole('button', { name: 'Tích điểm', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Xác nhận SĐT nhận hàng' });
      const field = dialog.getByLabel('Nhập số điện thoại người nhận trên đơn Lazada (đủ 10 số)');
      await field.fill('0909999921');
      await dialog.getByRole('button', { name: 'Xác nhận & Tích điểm' }).click();
      await expect(dialog.getByRole('alert')).toHaveText(
        'Số điện thoại chưa khớp đơn. Bạn xem lại số người nhận trên phiếu giao hàng (còn 2 lượt).',
      );
      await shot(page, `web${width}-w59-quet-ma-wrong`);

      // Máy chủ không tạo claim REVIEW: lịch sử chỉ có lượt quét chờ 4 số cuối.
      claims = { ...claims, needsPhone: [NEEDS_PHONE] };
      await dialog.getByRole('button', { name: 'Đóng' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId('claim-later')).toHaveText('Đơn này chưa tích điểm. Có phiếu giao thì chạm đơn ở lịch sử để nhập số điện thoại người nhận.');
      const row = page.getByTestId('claim-needs-phone-row');
      await expect(row).toContainText('Lazada');
      await expect(row).toContainText('Nhập số điện thoại');
      await expect(page.getByText('Đang kiểm tra')).toHaveCount(0);
      await noHorizontalScroll(page);
      await shot(page, `web${width}-w59-quet-ma-history-retry`);

      await row.click();
      await expect(dialog).toBeVisible();
      await field.fill('0901111111');
      await dialog.getByRole('button', { name: 'Xác nhận & Tích điểm' }).click();
      await expect(dialog.getByRole('alert')).toHaveText(
        'Số điện thoại chưa khớp đơn. Bạn xem lại số người nhận trên phiếu giao hàng (còn 1 lượt).',
      );
      claims = {
        data: [
          {
            id: 'c9', kind: 'SCAN', channel: 'lazada', maskedCode: 'LZD***789', state: 'PENDING', points: 640,
            expectedCreditAt: CLAIMED.expectedCreditAt, creditedAt: null, holdUntil: null, createdAt: '2026-11-28T10:00:00Z',
          },
        ],
        meta: { page: 1, limit: 10, total: 1 },
        searching: [],
      };
      await field.fill('0912348326');
      await dialog.getByRole('button', { name: 'Xác nhận & Tích điểm' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId('claim-retry-done')).toContainText('Đã ghi nhận đơn Lazada LZD***789');
      await expect(page.getByTestId('claim-retry-done')).toContainText('640');
      await expect(page.getByTestId('claim-needs-phone-row')).toHaveCount(0);
      expect(api.callsTo('POST', '/me/external-points/claims/phone-retry').map((c) => c.body)).toEqual([
        { attemptId: 'att-1', recipientPhoneLast4: '0901111111' },
        { attemptId: 'att-1', recipientPhoneLast4: '0912348326' },
      ]);
      await noHorizontalScroll(page);
      await shot(page, `web${width}-w59-quet-ma-retry-done`);

      const footer = page.locator(width >= 768 ? 'footer:not([data-compact-footer])' : 'footer[data-compact-footer]');
      await footer.scrollIntoViewIfNeeded();
      await expect(footer).toBeVisible();
      const box = await footer.boundingBox();
      // Chân trang gọn: máy tính không thành bức tường chữ. Điện thoại theo chân trang Bộ Công Thương của W62 (7 link chính sách 2 cột + dòng pháp lý,
      // đo ~346px ở 360/375), không còn ngân sách 300px của bản 5 link W59. Máy tính 460px + 45px cho đúng một hàng "Thương hiệu" (W83-01: link 44px
      // + viền 1px; web-gate seed thương hiệu nên hàng có mặt): đo 502,5px ở project Pixel 7 khổ 1280, tức 457,5px không kể hàng đó.
      // Từ 20/12 chân trang có 10 lối chính sách (thêm Giá, Khiếu nại, Điều kiện cung cấp theo hồ sơ Bộ Công Thương): điện thoại 2 cột đo 381,5px,
      // máy tính thêm một hàng 44px đo 547,5px.
      expect(box!.height).toBeLessThanOrEqual(width >= 768 ? 550 : 400);
      if (SHOTS) await footer.screenshot({ path: `${SHOTS}/web${width}-w59-footer.png` });
    });
  }
});
