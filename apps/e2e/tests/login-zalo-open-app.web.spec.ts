import { devices, type BrowserContextOptions, type Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';
import { asRealBrowser } from './support/real-browser';

/**
 * Trang đăng nhập của Zalo không tự mở app: khách phải bấm thêm nút "Đăng nhập qua ứng dụng Zalo", và nút đó chỉ có ở một số trình duyệt (đo 28/12).
 * Trang mình phải nói trước điều đó, có lối khác khi trình duyệt không có nút, và nút Zalo là liên kết thật. Trang Zalo giả bằng page.route.
 */
const SHOTS = process.env.ZMOAPP_SHOTS_DIR;
const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const AND = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
const WV = 'Mozilla/5.0 (Linux; Android 14; SM-S918B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36';
const PHONE: BrowserContextOptions = { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true };
const HINT = 'Ở trang Zalo, bấm “Đăng nhập qua ứng dụng Zalo” để mở app.';

async function openLogin(page: Page, api: MockApi) {
  api.get('/config/public', { emailLoginConfigured: true, googleLoginConfigured: false, loginZaloFirst: true });
  await page.goto('/dang-nhap?returnTo=%2Fchinh-sach%2Fbao-mat');
  const zalo = page.locator('a[href^="https://oauth.zaloapp.com/v4/permission"]');
  await expect(zalo, 'nút Zalo là liên kết thật, địa chỉ có sẵn trước khi khách chạm').toBeVisible({ timeout: 20_000 });
  return zalo;
}

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'khổ điện thoại đặt riêng: chỉ chạy ở project Web Customer Mobile');
});

for (const [name, userAgent, kind] of [
  ['Safari iPhone', `${IOS} Version/18.5 Mobile/15E148 Safari/604.1`, 'app'],
  ['Chrome iPhone', `${IOS} CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1`, 'app'],
  ['Chrome Android', `${AND} Chrome/143.0.0.0 Mobile Safari/537.36`, 'app'],
  ['Samsung Internet', `${AND} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`, 'app'],
  ['trong Facebook iPhone', `${IOS} Mobile/15E148 [FBAN/FBIOS;FBAV/540.0.0.40.70;FBDV/iPhone15,2;FBSV/18.5]`, 'Safari'],
  ['trong Facebook Android', `${WV} [FB_IAB/FB4A;FBAV/540.0.0.40.70;]`, 'Chrome'],
  ['Cốc Cốc Android', `${AND} coc_coc_browser/140.0.0 Chrome/134.0.0.0 Mobile Safari/537.36`, 'Chrome'],
  ['trong Zalo Android', `${WV} Zalo android/24120000 ZaloTheme/light ZaloLanguage/vi`, 'zalo'],
] as const) {
  test.describe(name, () => {
    test.use({ ...PHONE, userAgent });
    test('lời chỉ dẫn đúng với trình duyệt; chạm một lần mở Zalo với mã đã lưu', async ({ page, api }) => {
      let asked = '';
      await page.route('https://oauth.zaloapp.com/**', async (route) => {
        asked = route.request().url();
        await route.fulfill({ contentType: 'text/html', body: '<h1>Zalo</h1>' });
      });
      const zalo = await openLogin(page, api);
      const noApp = page.getByTestId('zalo-no-app');
      if (kind === 'app') {
        await expect(page.getByText(HINT)).toBeVisible();
        await expect(noApp).toHaveCount(0);
      } else if (kind === 'zalo') {
        await expect(page.getByText('Ở trang Zalo, bạn bấm “Cho phép” một lần rồi chờ vài giây.')).toBeVisible();
        await expect(page.getByText(HINT)).toHaveCount(0);
        await expect(noApp).toHaveCount(0);
      } else {
        await expect(noApp).toContainText(`Trình duyệt này không mở được app Zalo. Bạn mở trang này bằng ${kind} để đăng nhập Zalo, hoặc dùng cách khác bên dưới.`);
        const embedded = name.startsWith('trong ');
        await expect(noApp.getByText('Bấm dấu ⋯ ở góc màn hình rồi chọn mở bằng trình duyệt.')).toHaveCount(embedded ? 1 : 0);
        expect((await noApp.getByRole('button', { name: 'Chép liên kết' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await expect(page.getByLabel('Email'), 'Email mở sẵn vì Zalo khó dùng ở đây').toBeVisible();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name.replace(/\s+/g, '-')}.png` });

      const href = (await zalo.getAttribute('href'))!;
      await zalo.tap();
      await expect(page.getByRole('heading', { name: 'Zalo' })).toBeVisible();
      expect(asked).toBe(href);
    });
  });
}

test.describe('đường quay về và mạng', () => {
  test.use({ ...PHONE, userAgent: devices['iPhone 13'].userAgent });

  test('bấm lùi từ Zalo: lời báo có cách khi không thấy nút mở app; bấm Thử lại là một lượt mới', async ({ page, api }) => {
    const states: string[] = [];
    await page.route('https://oauth.zaloapp.com/**', async (route) => {
      states.push(new URL(route.request().url()).searchParams.get('state')!);
      await route.fulfill({ contentType: 'text/html', body: '<h1>Zalo</h1>' });
    });
    const zalo = await openLogin(page, api);
    await zalo.dblclick();
    await expect(page.getByRole('heading', { name: 'Zalo' })).toBeVisible();
    expect(states, 'chạm đúp chỉ mở một lần').toHaveLength(1);
    await page.goBack();
    const box = page.getByTestId('zalo-retry');
    await expect(box).toContainText('Đăng nhập Zalo chưa xong.');
    await expect(box).toContainText(HINT);
    await expect(box).toContainText('Không thấy nút đó? Bạn tắt chế độ ẩn danh hoặc mở bằng Safari.');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/bam-lui.png` });
    await box.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByRole('heading', { name: 'Zalo' })).toBeVisible();
    expect(new Set(states).size).toBe(2);
  });

  test('Zalo không mở nổi: 5 giây sau có lời báo, liên kết mới và lối khác', async ({ page, api }) => {
    let calls = 0;
    await page.route('https://oauth.zaloapp.com/**', (route) => {
      calls += 1;
      return route.abort('aborted');
    });
    const zalo = await openLogin(page, api);
    const first = await zalo.getAttribute('href');
    await zalo.click();
    const box = page.getByTestId('zalo-retry');
    await expect(box).toContainText('Zalo mở hơi lâu.', { timeout: 9_000 });
    await expect(page.getByRole('button', { name: 'Dùng email' })).toBeVisible();
    const again = box.locator('a[href^="https://oauth.zaloapp.com/"]');
    await expect(again).not.toHaveAttribute('href', first!);
    await again.click();
    await expect.poll(() => calls).toBe(2);
    await expect(box, 'bấm lại không làm hộp biến mất dưới tay khách').toBeVisible();
  });

  test('mất mạng: báo ngay, không rời trang', async ({ page, api, context }) => {
    const zalo = await openLogin(page, api);
    await context.setOffline(true);
    await zalo.click();
    await expect(page.getByRole('alert').filter({ hasText: 'Máy đang mất mạng. Bạn kiểm tra kết nối rồi bấm lại nhé.' })).toBeVisible();
    await expect(page).toHaveURL(/\/dang-nhap/);
    await context.setOffline(false);
    await page.route('https://oauth.zaloapp.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Zalo</h1>' }));
    await zalo.click();
    await expect(page.getByRole('heading', { name: 'Zalo' })).toBeVisible();
  });

  test('lượt bấm được gửi đi ngay lúc chạm, kèm loại trình duyệt', async ({ page, api }) => {
    await asRealBrowser(page);
    await page.addInitScript(() => {
      navigator.sendBeacon = (_url, body) => {
        const all = JSON.parse(sessionStorage.getItem('beacons') ?? '[]') as string[];
        all.push((body as URLSearchParams).get('payload')!);
        sessionStorage.setItem('beacons', JSON.stringify(all));
        return true;
      };
    });
    await page.route('https://oauth.zaloapp.com/**', (route) => route.abort('aborted'));
    const zalo = await openLogin(page, api);
    await zalo.click();
    // Trang vẫn còn mở (không có pagehide): sự kiện phải đi từ lúc bấm.
    const sent = await page.evaluate(() => (JSON.parse(sessionStorage.getItem('beacons') ?? '[]') as string[]).flatMap((p) => (JSON.parse(p) as { events: { eventName: string; props: unknown }[] }).events));
    expect(sent.find((e) => e.eventName === 'zalo_login')?.props).toEqual({ step: 'start', flow: 'login', webview: false, via: 'app', from: '/chinh-sach/:loai' });
  });
});
