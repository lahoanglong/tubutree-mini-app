import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';

/**
 * Vòng đăng nhập Zalo bị đứt (24/12): Zalo báo -14007 ngay trên trang của họ rồi khách bấm lùi; Zalo trả khách về ở một tab khác (iPhone).
 * Trang Zalo giả bằng page.route. Nút Zalo chỉ có khi bản build có NEXT_PUBLIC_ZALO_APP_ID: thiếu thì tự bỏ qua. Đặt Z14007_SHOTS_DIR để chụp ảnh.
 */
const SHOTS = process.env.Z14007_SHOTS_DIR;
const USER = { id: 'u-zalo', fullName: 'An', avatarUrl: null, role: 'CUSTOMER', pointsBalance: 0, walletBalance: 0, referralCode: 'AN123' };

async function openLogin(page: Page, api: MockApi) {
  api.get('/config/public', { emailLoginConfigured: true, googleLoginConfigured: false, loginZaloFirst: true });
  await page.goto('/dang-nhap?returnTo=%2Fchinh-sach%2Fbao-mat');
  await expect(page.getByRole('heading', { level: 1, name: 'Đăng nhập' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dùng email' }).or(page.getByLabel('Email'))).toBeVisible();
  const zalo = page.getByRole('button', { name: 'Đăng nhập với Zalo' });
  test.skip((await zalo.count()) === 0, 'bản build không có NEXT_PUBLIC_ZALO_APP_ID');
  return zalo;
}

test.describe('Đăng nhập Zalo bị đứt giữa chừng', () => {
  test.use({ viewport: { width: 375, height: 812 } });
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'khổ điện thoại đặt riêng: chỉ chạy ở project Web Customer Mobile');
  });

  test('bấm lùi từ trang lỗi của Zalo: thấy ngay lời báo và nút Thử lại, vẫn có Email; Thử lại mở Zalo lần nữa', async ({ page, api }) => {
    let opened = 0;
    await page.route('https://oauth.zaloapp.com/**', async (route) => {
      opened += 1;
      await route.fulfill({ contentType: 'text/html', body: '<h1>error_code -14007</h1>' });
    });
    const zalo = await openLogin(page, api);
    await zalo.dblclick();
    await expect(page.getByRole('heading', { name: 'error_code -14007' })).toBeVisible();
    expect(opened, 'chạm đúp chỉ mở trang Zalo một lần').toBe(1);

    await page.goBack();
    const box = page.getByTestId('zalo-retry');
    await expect(box).toContainText('Đăng nhập Zalo chưa xong. Bạn bấm Thử lại hoặc chọn cách khác bên dưới.');
    await expect(page.getByRole('button', { name: 'Dùng email' })).toBeVisible();
    const retry = box.getByRole('button', { name: 'Thử lại' });
    expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/z14007-375-thu-lai.png`, fullPage: true });
    await retry.click();
    await expect(page.getByRole('heading', { name: 'error_code -14007' })).toBeVisible();
    expect(opened).toBe(2);
  });

  test('Zalo trả khách về ở tab mới: đăng nhập được và về đúng trang đang xem', async ({ page, api, context }) => {
    let back = '';
    await page.route('https://oauth.zaloapp.com/**', async (route) => {
      const u = new URL(route.request().url());
      const cb = new URL(u.searchParams.get('redirect_uri')!);
      cb.searchParams.set('code', 'zalo-code-ok');
      cb.searchParams.set('state', u.searchParams.get('state')!);
      back = cb.toString();
      await route.fulfill({ contentType: 'text/html', body: '<h1>Zalo</h1>' });
    });
    const zalo = await openLogin(page, api);
    await zalo.click();
    await expect(page.getByRole('heading', { name: 'Zalo' })).toBeVisible();

    const tab = await context.newPage();
    let body: { code?: string; codeVerifier?: string } = {};
    await tab.route('**/auth/zalo-oauth', async (route) => {
      const headers = { 'access-control-allow-origin': new URL(back).origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,authorization' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      body = route.request().postDataJSON() as typeof body;
      await route.fulfill({ status: 200, headers, json: { accessToken: 'e2e-token', refreshToken: '', user: USER } });
    });
    await tab.goto(back);
    await tab.waitForURL('**/chinh-sach/bao-mat', { timeout: 20_000 });
    expect(body.code).toBe('zalo-code-ok');
    expect(body.codeVerifier).toMatch(/^[0-9a-f]{96}$/);
  });

  test('Zalo trả khách về đúng lúc web rồi API đang thay bản: lần đầu vẫn vào được, khách không bấm gì', async ({ page, api }) => {
    // Đúng trang máy chủ đang gửi: lấy thẳng từ cấu hình Apache.
    const vhost = readFileSync(join(__dirname, '../../../ops/vietnix-vhost-apex.conf.cutover'), 'utf8');
    const waiting = /^\s*ErrorDocument 502 "(.*)"$/m.exec(vhost)![1]!;
    await page.route('https://oauth.zaloapp.com/**', async (route) => {
      const u = new URL(route.request().url());
      const cb = new URL(u.searchParams.get('redirect_uri')!);
      cb.searchParams.set('code', 'zalo-code-ok');
      cb.searchParams.set('state', u.searchParams.get('state')!);
      await route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(cb.toString())})</script>` });
    });
    let pageHits = 0;
    await page.route(/\/dang-nhap\/callback\?/, async (route) => {
      if (route.request().resourceType() !== 'document' || (pageHits += 1) > 1) return route.fallback();
      await route.fulfill({ status: 502, contentType: 'text/html; charset=iso-8859-1', body: waiting });
    });
    const codes: string[] = [];
    await page.route('**/auth/zalo-oauth', async (route) => {
      const headers = { 'access-control-allow-origin': new URL(page.url()).origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,authorization' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      codes.push((route.request().postDataJSON() as { code: string }).code);
      // Lần gọi thứ 5 rơi vào giây thứ 10: quá mốc 5 giây hiện "Thử lại" của màn chờ thường.
      if (codes.length < 5) return route.abort('connectionrefused');
      await route.fulfill({ status: 200, headers, json: { accessToken: 'e2e-token', refreshToken: '', user: USER } });
    });

    const zalo = await openLogin(page, api);
    await zalo.click();
    await expect(page.getByRole('heading', { name: 'Tubu Tree đang cập nhật' })).toBeVisible();
    await expect(page.getByText('Trang tự tải lại sau vài giây, bạn không cần bấm gì.')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/trang-cho-375.png` });
    await expect(page.getByText('Tubu Tree đang cập nhật. Bạn chờ thêm chút nhé.')).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => codes.length, { timeout: 15_000 }).toBe(4);
    await expect(page.getByRole('link', { name: 'Thử lại' })).toHaveCount(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/dang-cho-api-375.png` });
    await page.waitForURL('**/chinh-sach/bao-mat', { timeout: 30_000 });
    expect(codes).toEqual(Array(5).fill('zalo-code-ok'));
  });
});
