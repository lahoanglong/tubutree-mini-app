import type { Page } from '@playwright/test';
import { expect, reply, test, type MockApi } from './support/mock-api';

/**
 * /dang-nhap khi ứng dụng Zalo chưa được duyệt (-14029): đăng nhập bằng mã 6 số gửi qua Email, lời báo Zalo đang chờ duyệt,
 * nút Google chỉ khi API có khoá. Mọi lời gọi /api/ đi qua mock nên không cần API/DB. Đo ở 360px và 375px;
 * đặt W54_SHOTS_DIR để chụp ảnh từng bước.
 */
const USER = { id: 'u-email', fullName: null, avatarUrl: null, role: 'CUSTOMER', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0, referralCode: 'EM1234' };
const GOOD_CODE = '246810';
const SHOTS = process.env.W54_SHOTS_DIR;

function mockLogin(api: MockApi, cfg: Record<string, unknown> = {}) {
  api.get('/config/public', { emailLoginConfigured: true, googleLoginConfigured: false, loginZaloFirst: true, ...cfg });
  api.post('/auth/email-otp/request', ({ call }) => ({
    email: String((call.body as { email: string }).email).trim().toLowerCase(),
    resendAfterSec: 60,
    expiresInSec: 600,
  }));
  api.post('/auth/email-otp/verify', ({ call }) =>
    (call.body as { code: string }).code === GOOD_CODE
      ? { accessToken: 'e2e-email-token', refreshToken: '', user: USER }
      : reply(400, { statusCode: 400, error: 'Bad Request', code: 'EMAIL_OTP_WRONG', message: 'Mã chưa đúng. Bạn còn 4 lần thử.', attemptsLeft: 4 }),
  );
}

/**
 * Thứ tự đăng nhập: Zalo > SĐT > Email là liên kết phụ cuối; mở form Email trước khi gõ. Bản build không có NEXT_PUBLIC_ZALO_APP_ID (cổng release)
 * không có nút Zalo nên form Email mở sẵn và không có liên kết "Dùng email".
 */
async function openEmailForm(page: Page) {
  const zalo = page.getByRole('button', { name: 'Đăng nhập với Zalo' });
  await expect(page.getByRole('heading', { level: 1, name: 'Đăng nhập' })).toBeVisible();
  if ((await zalo.count()) > 0) await page.getByRole('button', { name: 'Dùng email' }).click();
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function expectNoSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

for (const width of [360, 375]) {
  test.describe(`/dang-nhap ở ${width}px`, () => {
    test.use({ viewport: { width, height: 780 } });
    test.beforeEach(({}, testInfo) => {
      test.skip(testInfo.project.name !== 'Web Customer Mobile', 'khổ điện thoại đặt riêng: chỉ chạy ở project Web Customer Mobile');
    });

    test('Email hai bước: nhận mã, sai mã báo lỗi và xoá ô, đúng mã thì đăng nhập rồi về trang cần quay lại', async ({ page, api }) => {
      mockLogin(api);
      await page.goto('/dang-nhap?returnTo=%2Fchinh-sach%2Fdieu-khoan');
      await expect(page.getByRole('heading', { level: 1, name: 'Đăng nhập' })).toBeVisible();
      // Nút Zalo theo NEXT_PUBLIC_ZALO_APP_ID lúc build (cổng release build không đặt, PROD có): có thì Zalo đứng trên liên kết "Dùng email".
      const zalo = page.getByRole('button', { name: 'Đăng nhập với Zalo' });
      const emailLink = page.getByRole('button', { name: 'Dùng email' });
      if ((await zalo.count()) > 0) {
        await expect(zalo).toBeVisible();
        const [e, z] = await Promise.all([emailLink.boundingBox(), zalo.boundingBox()]);
        expect(e!.y).toBeGreaterThan(z!.y + z!.height);
      }
      await openEmailForm(page);
      const emailSubmit = page.getByRole('button', { name: 'Nhận mã qua Email' });
      await expect(emailSubmit).toBeVisible();
      await expect(page.getByRole('button', { name: 'Đăng nhập với Google' })).toHaveCount(0);
      await expectNoSideScroll(page);
      await shot(page, `w54-login-${width}-1-email`);

      await page.getByLabel('Email').fill('Khach.Hang@Gmail.com');
      await page.getByRole('button', { name: 'Nhận mã qua Email' }).click();
      const code = page.getByLabel('Mã đăng nhập');
      await expect(code).toBeFocused();
      await expect(code).toHaveAttribute('inputmode', 'numeric');
      await expect(code).toHaveAttribute('autocomplete', 'one-time-code');
      await expect(page.getByText('khach.hang@gmail.com')).toBeVisible();
      await expect(page.getByRole('button', { name: /^Gửi lại mã \(\d+ giây\)$/ })).toBeDisabled();
      await expectNoSideScroll(page);
      await shot(page, `w54-login-${width}-2-code`);

      await code.pressSequentially('111111');
      await expect(page.getByTestId('email-login').getByRole('alert')).toHaveText('Mã chưa đúng. Bạn còn 4 lần thử.');
      await expect(code).toHaveValue('');
      await shot(page, `w54-login-${width}-3-wrong`);

      await code.pressSequentially(GOOD_CODE);
      await page.waitForURL(/\/chinh-sach\/dieu-khoan(#.*)?$/);
      const verifies = api.callsTo('POST', '/auth/email-otp/verify');
      expect(verifies.map((c) => c.body)).toEqual([
        { email: 'khach.hang@gmail.com', code: '111111' },
        { email: 'khach.hang@gmail.com', code: GOOD_CODE },
      ]);
      // Header x-client: web bật chế độ cookie HttpOnly cho refresh token ở API, như đăng nhập Zalo trên web.
      expect(verifies.every((c) => c.headers['x-client'] === 'web')).toBe(true);
      // Trang đích sau đăng nhập không thuộc phạm vi spec này: các lời gọi của nó để 404 thay vì mock từng cái.
      await page.waitForLoadState('networkidle');
      api.allowUnmocked(...new Set(api.unmocked));
    });

    test('Zalo trả -14029: trang nhận mã đưa về /dang-nhap?zalo_unavailable=1, có lời báo, nút Zalo chỉ còn dạng phụ', async ({ page, api }) => {
      mockLogin(api);
      await page.goto('/dang-nhap/callback?error=-14029&error_description=application%20is%20not%20approved');
      await page.waitForURL(/\/dang-nhap\?zalo_unavailable=1$/);
      await expect(page.getByTestId('zalo-unavailable')).toHaveText('Đăng nhập Zalo đang chờ duyệt — bạn đăng nhập nhanh bằng Email bên dưới nhé.');
      // R71: Zalo xuống dưới dạng phụ (nếu bản build có Zalo), Email là nút chính; không có lối Mở trên Zalo.
      const zaloBtn = page.getByRole('button', { name: 'Đăng nhập với Zalo' });
      if ((await zaloBtn.count()) > 0) {
        const [e, z] = await Promise.all([page.getByLabel('Email').boundingBox(), zaloBtn.boundingBox()]);
        expect(z!.y).toBeGreaterThan(e!.y);
      }
      await expect(page.getByRole('link', { name: 'Mở trên Zalo' })).toHaveCount(0);
      await expect(page.getByLabel('Email')).toBeVisible();
      await expectNoSideScroll(page);
      await shot(page, `w54-login-${width}-4-zalo-pending`);
    });

    test('API có khoá Google: thêm nút Google; bấm thì mở /auth/google/start với redirect_uri là trang /dang-nhap/google', async ({ page, api, baseURL }) => {
      mockLogin(api, { googleLoginConfigured: true });
      api.get('/auth/google/start', { ok: true });
      await page.goto('/dang-nhap');
      const google = page.getByRole('button', { name: /^(Dùng|Đăng nhập với) Google$/ });
      await expect(google).toBeVisible();
      await expectNoSideScroll(page);
      await shot(page, `w54-login-${width}-5-google`);
      await google.click();
      await expect.poll(() => api.callsTo('GET', '/auth/google/start').length).toBe(1);
      const q = api.callsTo('GET', '/auth/google/start')[0]!.query;
      expect(q.get('redirect_uri')).toBe(new URL('/dang-nhap/google', baseURL).toString());
    });

    test('API bật Turnstile: tải script Cloudflare (giả), gửi mã kèm token; ô kiểm tra ẩn không đẩy bố cục', async ({ page, api }) => {
      mockLogin(api, { turnstileSiteKey: '1x00000000000000000000AA' });
      // Script giả của Cloudflare: không ra mạng thật, trả token cố định khi trang gọi execute.
      await page.route('https://challenges.cloudflare.com/**', (route) =>
        route.fulfill({
          contentType: 'application/javascript',
          body: `window.__tsRender = [];
            window.turnstile = {
              render: function (el, o) { window.__tsRender.push({ sitekey: o.sitekey, action: o.action, appearance: o.appearance }); window.__tsOpts = o; return 'w1'; },
              reset: function () {},
              remove: function () {},
              execute: function () { setTimeout(function () { window.__tsOpts.callback('e2e-turnstile-token'); }, 10); }
            };`,
        }),
      );
      await page.goto('/dang-nhap');
      await openEmailForm(page);
      await expect(page.getByRole('button', { name: 'Nhận mã qua Email' })).toBeVisible();
      await expect.poll(() => page.evaluate(() => (window as unknown as { __tsRender?: unknown[] }).__tsRender?.length ?? 0)).toBe(1);
      expect(await page.evaluate(() => (window as unknown as { __tsRender: unknown[] }).__tsRender[0])).toEqual({
        sitekey: '1x00000000000000000000AA',
        action: 'email_otp',
        appearance: 'interaction-only',
      });
      await page.getByLabel('Email').fill('khach@gmail.com');
      await page.getByRole('button', { name: 'Nhận mã qua Email' }).click();
      await expect(page.getByLabel('Mã đăng nhập')).toBeVisible();
      const sent = api.callsTo('POST', '/auth/email-otp/request');
      expect(sent).toHaveLength(1);
      expect(sent[0]!.body).toEqual({ email: 'khach@gmail.com', captchaToken: 'e2e-turnstile-token' });
      await expectNoSideScroll(page);
      await shot(page, `w75-login-${width}-turnstile-code`);
    });
  });
}
