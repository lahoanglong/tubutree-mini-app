import type { Page } from '@playwright/test';
import { expect, reply, test, type MockApi } from './support/mock-api';

/**
 * W75-01: tài khoản Email xác minh bằng Zalo trên web. Ô "Xác minh SĐT để nhận quà" ở /tai-khoan/ho-so, nút "Xác minh bằng Zalo" đi vòng
 * Zalo OAuth (trang Zalo giả bằng page.route: chuyển thẳng về /dang-nhap/callback kèm mã), trang callback gọi POST /auth/link-zalo (mock) rồi
 * về lại ô xác minh. Nút chỉ có khi bản build có NEXT_PUBLIC_ZALO_APP_ID (cổng release build không đặt): thiếu thì spec tự bỏ qua.
 * Chạy đủ: `NEXT_PUBLIC_ZALO_APP_ID=1111111111` lúc dựng web. Đặt W75_SHOTS_DIR để chụp ảnh từng bước.
 */
const SHOTS = process.env.W75_SHOTS_DIR;
const EMAIL_KEY = 'email_3f9a0c1d2e';
const ZALO_ID = '7812345678';
const CONFLICT = 'Tài khoản Zalo này đang dùng cho một tài khoản Tubu Tree khác. Bạn đăng nhập bằng Zalo để dùng tài khoản đó, hoặc nhắn CSKH nếu muốn gộp hai tài khoản.';

function mockEmailAccount(api: MockApi) {
  // W81-03: zaloLinkOpen do máy chủ tính (cờ auth.zalo_link_public hoặc mã tài khoản trong auth.zalo_link_tester_ids); mặc định là tester.
  const state = { zaloId: EMAIL_KEY, zaloLinkOpen: true };
  const me = () => ({
    id: 'u-mail', fullName: 'Nguyễn Văn An', email: 'an@example.com', dob: null, avatarUrl: null, phone: null, phoneVerified: false,
    zaloId: state.zaloId, role: 'CUSTOMER', referralCode: 'AN123', onboarded: true, segments: [],
    pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0,
    // W80-01: tên Zalo lưu lúc gắn, chỉ có sau khi gắn.
    linkedZalo: state.zaloId === ZALO_ID ? { name: 'An Zalo', avatarUrl: null } : null,
    zaloLinkOpen: state.zaloLinkOpen,
  });
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: me() }));
  api.get('/me', () => me());
  api.get('/auth/me', () => ({ ...me(), ownsBrand: false }));
  api.get('/me/loyalty', { tier: null, pointsBalance: 0, pointsConvertedBalance: 0 });
  api.get('/config/public', { aiAdvisorEnabled: false });
  api.get('/dealer/me', { status: 'NONE', isDealer: false });
  return {
    setZaloLinkOpen: (open: boolean) => {
      state.zaloLinkOpen = open;
    },
    link: () => {
      state.zaloId = ZALO_ID;
      return { accessToken: 'e2e-token-linked', refreshToken: '', user: me(), zaloLink: 'LINKED' };
    },
  };
}

/** Trang Zalo giả: đọc redirect_uri + state từ URL xin quyền, chuyển về callback như Zalo thật. */
async function fakeZalo(page: Page, outcome: 'allow' | 'deny') {
  await page.route('https://oauth.zaloapp.com/**', async (route) => {
    const u = new URL(route.request().url());
    const back = new URL(u.searchParams.get('redirect_uri')!);
    if (outcome === 'allow') {
      back.searchParams.set('code', 'zalo-code-ok');
      back.searchParams.set('state', u.searchParams.get('state')!);
    } else {
      back.searchParams.set('error', 'access_denied');
      back.searchParams.set('error_description', 'The user denied access to the app');
    }
    await route.fulfill({ status: 302, headers: { location: back.toString() } });
  });
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function openCard(page: Page) {
  await page.goto('/tai-khoan/ho-so');
  await expect(page.getByLabel('Họ và tên')).toHaveValue('Nguyễn Văn An', { timeout: 45_000 });
  const card = page.getByTestId('zalo-verify-card');
  test.skip((await card.count()) === 0, 'bản build không có NEXT_PUBLIC_ZALO_APP_ID: không có nút Zalo để thử');
  return card;
}

test.describe('W75-01: tài khoản Email xác minh bằng Zalo (web 375px)', () => {
  test.use({ viewport: { width: 375, height: 812 } });
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'khổ điện thoại đặt riêng: chỉ chạy ở project Web Customer Mobile');
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec vẫn chạy, chỉ không có phiên khôi phục
      }
    });
  });

  test('ô có đúng chữ PO, một nút >= 44px, không tràn ngang; Zalo cho phép thì gắn, về ô xác minh báo thành công', async ({ page, api }) => {
    const account = mockEmailAccount(api);
    api.post('/auth/link-zalo', () => account.link());
    await fakeZalo(page, 'allow');

    const card = await openCard(page);
    await expect(card.getByRole('heading', { name: 'Xác minh SĐT để nhận quà' })).toBeVisible();
    const button = card.getByRole('button', { name: 'Xác minh bằng Zalo' });
    await expect(card.getByRole('button')).toHaveCount(1);
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await noSideScroll(page);
    await shot(page, 'w75-01-375-1-card');

    const linkCall = api.waitForCall('POST', '/auth/link-zalo', 45_000);
    await button.click();
    const body = (await linkCall).body as { code: string; codeVerifier?: string };
    expect(body.code).toBe('zalo-code-ok');
    expect(body.codeVerifier).toMatch(/^[A-Za-z0-9_-]{20,}$/);

    await expect(page).toHaveURL(/\/tai-khoan\/ho-so#xac-minh-zalo$/, { timeout: 45_000 });
    await expect(page.getByTestId('zalo-verify-done')).toContainText('Đã xác minh bằng Zalo');
    await expect(page.getByTestId('zalo-verify-card')).toHaveCount(0);
    // W80-01: hiện tên Zalo vừa gắn kèm "Không phải tôi?" tới kênh CSKH có sẵn (không nút gỡ).
    const linked = page.getByTestId('zalo-linked');
    await expect(linked).toContainText('An Zalo');
    const notMe = linked.getByRole('link', { name: 'Không phải Zalo của tôi: nhắn CSKH để gỡ' });
    await expect(notMe).toHaveAttribute('href', '/ho-tro/chat');
    expect((await notMe.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await noSideScroll(page);
    await shot(page, 'w75-01-375-2-linked');
  });

  test('Zalo đã thuộc tài khoản khác (409): về ô xác minh, hiện câu hướng dẫn, nút vẫn còn để thử lại', async ({ page, api }) => {
    mockEmailAccount(api);
    api.post('/auth/link-zalo', reply(409, { statusCode: 409, code: 'ZALO_LINKED_ELSEWHERE', message: CONFLICT }));
    await fakeZalo(page, 'allow');

    const card = await openCard(page);
    await card.getByRole('button', { name: 'Xác minh bằng Zalo' }).click();
    await expect(page).toHaveURL(/\/tai-khoan\/ho-so#xac-minh-zalo$/, { timeout: 45_000 });
    await expect(page.getByTestId('zalo-verify-error')).toHaveText(CONFLICT);
    await expect(page.getByTestId('zalo-verify-card').getByRole('button', { name: 'Xác minh bằng Zalo' })).toBeEnabled();
    expect(api.callsTo('POST', '/auth/link-zalo')).toHaveLength(1);
    await noSideScroll(page);
    await shot(page, 'w75-01-375-3-conflict');
  });

  test('khách bấm Từ chối trên Zalo: không gọi API gắn, về ô xác minh với câu tiếng Việt', async ({ page, api }) => {
    mockEmailAccount(api);
    api.post('/auth/link-zalo', reply(500, { statusCode: 500, message: 'không được gọi' }));
    await fakeZalo(page, 'deny');

    const card = await openCard(page);
    await card.getByRole('button', { name: 'Xác minh bằng Zalo' }).click();
    await expect(page).toHaveURL(/\/tai-khoan\/ho-so#xac-minh-zalo$/, { timeout: 45_000 });
    await expect(page.getByTestId('zalo-verify-error')).toContainText('Bạn chưa bấm "Cho phép" trên Zalo');
    await expect(page.getByText('The user denied')).toHaveCount(0);
    expect(api.callsTo('POST', '/auth/link-zalo')).toHaveLength(0);
    await shot(page, 'w75-01-375-4-denied');
  });

  test('W81-03: không phải tester khi cờ tắt: không có ô Zalo (khỏi gặp -14029), chỉ ô SĐT liên hệ sẵn có; tester cùng bản build thì có ô', async ({ page, api }) => {
    const account = mockEmailAccount(api);
    account.setZaloLinkOpen(false);
    api.post('/auth/link-zalo', reply(500, { statusCode: 500, message: 'không được gọi' }));

    await page.goto('/tai-khoan/ho-so');
    await expect(page.getByLabel('Họ và tên')).toHaveValue('Nguyễn Văn An', { timeout: 45_000 });
    await expect(page.getByLabel('Số điện thoại liên hệ')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Lưu số điện thoại' })).toBeVisible();
    await expect(page.getByTestId('zalo-verify-card')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Xác minh bằng Zalo' })).toHaveCount(0);
    await expect(page.getByText('Xác minh SĐT để nhận quà')).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, 'w81-03-375-1-non-tester');

    // Cùng bản build, cùng tài khoản, chỉ đổi zaloLinkOpen: ô hiện lại, nên ô vắng ở trên là do danh sách tester chứ không do thiếu NEXT_PUBLIC_ZALO_APP_ID.
    account.setZaloLinkOpen(true);
    const card = await openCard(page);
    await expect(card.getByRole('button', { name: 'Xác minh bằng Zalo' })).toBeVisible();
    await shot(page, 'w81-03-375-2-tester');
    expect(api.callsTo('POST', '/auth/link-zalo')).toHaveLength(0);
  });
});
