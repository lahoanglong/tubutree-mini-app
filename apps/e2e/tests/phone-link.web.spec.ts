import type { Page } from '@playwright/test';
import { expect, reply, test, type MockApi } from './support/mock-api';

/**
 * tubu-r60: ô "Gắn số điện thoại" bằng mã 6 số cho khách đăng nhập web bằng Email (cờ auth.phone_link_enabled, public config phoneLinkEnabled).
 * Hồ sơ (/tai-khoan/ho-so) có ô riêng; Kho quà (/kho-qua) đặt ô trong thẻ "Xác minh SĐT" khi quà phải nhận tại kho. API giả (mock-api):
 * máy chủ thật đã có race spec apps/api/test/integration-race/r60-phone-link.race-spec.ts. Đặt R60_SHOTS_DIR để chụp ảnh từng bước.
 */
const SHOTS = process.env.R60_SHOTS_DIR;
const PHONE = '0912345678';
const ELSEWHERE = 'Số này đã gắn với một tài khoản Tubu Tree khác nên chưa gắn được vào tài khoản này. Bạn nhắn Tubu Tree để được hỗ trợ nhé.';

type State = { phone: string | null; phoneVerified: boolean };

function mockEmailAccount(api: MockApi, opts: { phoneLinkEnabled?: boolean } = {}) {
  const state: State = { phone: null, phoneVerified: false };
  const me = () => ({
    id: 'u-mail', fullName: 'Nguyễn Văn An', email: 'an@example.com', dob: null, avatarUrl: null, phone: state.phone, phoneVerified: state.phoneVerified,
    zaloId: 'email_3f9a0c1d2e', role: 'CUSTOMER', referralCode: 'AN123', onboarded: true, segments: [],
    pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0, linkedZalo: null, zaloLinkOpen: false,
  });
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: me() }));
  api.get('/me', () => me());
  api.get('/auth/me', () => ({ ...me(), ownsBrand: false }));
  api.get('/me/loyalty', { tier: null, pointsBalance: 0, pointsConvertedBalance: 0 });
  api.get('/config/public', { aiAdvisorEnabled: false, phoneLinkEnabled: opts.phoneLinkEnabled ?? true, waste: { enabled: false, dropoff: false, mailin: false, pickup: false } });
  api.get('/dealer/me', { status: 'NONE', isDealer: false });
  api.post('/auth/phone-link/request', { phone: PHONE, resendAfterSec: 60, expiresInSec: 600 });
  api.post('/auth/phone-link/verify', () => {
    state.phone = PHONE;
    state.phoneVerified = true;
    return { accessToken: 'e2e-token-linked', refreshToken: '', user: me(), phoneLink: 'LINKED' };
  });
  return state;
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function minTap(page: Page, name: string) {
  const box = await page.getByRole('button', { name }).boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

async function openProfile(page: Page) {
  await page.goto('/tai-khoan/ho-so');
  await expect(page.getByLabel('Họ và tên')).toHaveValue('Nguyễn Văn An', { timeout: 45_000 });
}

test.describe('R60: gắn số điện thoại bằng mã (web 375px)', () => {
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

  test('Hồ sơ: nhập số → gửi mã → nhập đủ 6 số tự gắn → báo đã gắn; đúng thân request, nút ≥ 44px, không tràn ngang', async ({ page, api }) => {
    mockEmailAccount(api);
    await openProfile(page);
    const card = page.getByTestId('phone-link-card');
    await expect(card.getByRole('heading', { name: 'Gắn số điện thoại để nhận ưu đãi' })).toBeVisible();
    // Ô gắn số thay ô SĐT tự gõ: một lối nhập số trên trang.
    await expect(page.getByLabel('Số điện thoại liên hệ')).toHaveCount(0);
    await minTap(page, 'Gửi mã qua Zalo');
    await noSideScroll(page);
    await shot(page, 'r60-375-1-ho-so-o-gan-so');

    await card.getByLabel('Số điện thoại').fill('0912 345 678');
    const requested = api.waitForCall('POST', '/auth/phone-link/request');
    await card.getByRole('button', { name: 'Gửi mã qua Zalo' }).click();
    expect((await requested).body).toEqual({ phone: PHONE });

    await expect(card.getByText('Mã đã gửi qua Zalo tới')).toBeVisible();
    await expect(card.getByLabel('Mã 6 số')).toBeFocused();
    await minTap(page, 'Gắn số');
    await noSideScroll(page);
    await shot(page, 'r60-375-2-ho-so-nhap-ma');

    const verified = api.waitForCall('POST', '/auth/phone-link/verify');
    await card.getByLabel('Mã 6 số').fill('482913');
    expect((await verified).body).toEqual({ phone: PHONE, code: '482913' });
    await expect(page.getByTestId('phone-link-done')).toContainText('Đã gắn số 0912 345 678 vào tài khoản');
    expect(api.callsTo('POST', '/auth/phone-link/verify')).toHaveLength(1);
    await noSideScroll(page);
    await shot(page, 'r60-375-3-ho-so-da-gan');
  });

  test('Hồ sơ: số đã thuộc tài khoản khác (409): câu của máy chủ, lối "Nhắn Tubu Tree", ô mã trống để thử lại', async ({ page, api }) => {
    mockEmailAccount(api);
    api.post('/auth/phone-link/verify', reply(409, { statusCode: 409, code: 'PHONE_LINKED_ELSEWHERE', message: ELSEWHERE }));
    await openProfile(page);
    const card = page.getByTestId('phone-link-card');
    await card.getByLabel('Số điện thoại').fill(PHONE);
    await card.getByRole('button', { name: 'Gửi mã qua Zalo' }).click();
    await card.getByLabel('Mã 6 số').fill('482913');

    await expect(page.getByTestId('phone-link-error')).toContainText(ELSEWHERE);
    const support = page.getByTestId('phone-link-support');
    await expect(support).toHaveAttribute('href', '/ho-tro/chat');
    expect((await support.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(card.getByLabel('Mã 6 số')).toHaveValue('');
    await noSideScroll(page);
    await shot(page, 'r60-375-4-ho-so-so-thuoc-tai-khoan-khac');
  });

  test('Hồ sơ: số sai dạng báo ngay, không gọi API', async ({ page, api }) => {
    mockEmailAccount(api);
    await openProfile(page);
    const card = page.getByTestId('phone-link-card');
    await card.getByLabel('Số điện thoại').fill('091234');
    await card.getByRole('button', { name: 'Gửi mã qua Zalo' }).click();
    await expect(page.getByTestId('phone-link-error')).toContainText('Số điện thoại chưa đúng');
    expect(api.callsTo('POST', '/auth/phone-link/request')).toHaveLength(0);
  });

  test('cờ tắt (phoneLinkEnabled false): không có ô gắn số, vẫn là ô SĐT liên hệ như cũ', async ({ page, api }) => {
    mockEmailAccount(api, { phoneLinkEnabled: false });
    await openProfile(page);
    await expect(page.getByLabel('Số điện thoại liên hệ')).toBeVisible();
    await expect(page.getByTestId('phone-link-card')).toHaveCount(0);
    expect(api.callsTo('POST', '/auth/phone-link/request')).toHaveLength(0);
  });

  test('Kho quà: thẻ "Xác minh SĐT" có ô gắn số thay nút mở Mini App; gắn xong thẻ ẩn, báo đã gắn', async ({ page, api }) => {
    const state = mockEmailAccount(api);
    api.get('/me/loyalty/rewards', () => ({
      pointsBalance: 30_000, pointsConvertedBalance: 0, lockedPoints: 0, redeemablePoints: 30_000, giftClaimDays: 60, phoneVerified: state.phoneVerified,
      claimPoint: { name: 'Kho Tubu TP.HCM', addressLine: '99 Nguyễn Văn Linh', communeName: 'Phường Tân Phong', provinceName: 'TP.HCM', openingHours: {} },
      rewards: [
        { id: 'gift-seed', kind: 'SEED_PACK', name: 'Gói hạt giống Tubu', description: 'Hạt rau mầm', label: null, pointsCost: 25_000, imageUrl: null, stockRemaining: 3, soldOut: false, canRedeem: true, claimInstructions: 'Nhận tại kho Tubu TP.HCM', voucher: null, sortOrder: 1 },
      ],
    }));
    api.get('/me/loyalty', { pointsBalance: 30_000, pointsConvertedBalance: 0, lockedPoints: 0, redeemablePoints: 30_000, tier: null, nextTier: null, tiers: [] });

    await page.goto('/kho-qua');
    await expect(page.getByRole('heading', { name: 'Kho quà', level: 1 })).toBeVisible({ timeout: 45_000 });
    const tab = page.getByRole('tab', { name: 'Cây và hạt' });
    if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
    const banner = page.getByTestId('rewards-phone-verify-banner');
    const card = banner.getByTestId('phone-link-card');
    await expect(card).toBeVisible();
    await expect(banner.getByRole('link', { name: /Mini App/ })).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, 'r60-375-5-kho-qua-o-gan-so');

    await card.getByLabel('Số điện thoại').fill(PHONE);
    await card.getByRole('button', { name: 'Gửi mã qua Zalo' }).click();
    await card.getByLabel('Mã 6 số').fill('482913');

    await expect(page.getByTestId('rewards-phone-linked')).toContainText('Đã gắn số 0912 345 678 vào tài khoản');
    await expect(banner).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, 'r60-375-6-kho-qua-da-gan');
  });
});
