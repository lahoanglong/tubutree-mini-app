import { mkdirSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, publicConfig, reply, test, type MockApi } from './support/mock-api';
import { mockExternalPoints } from './support/external-points-mocks';
import { mockNoSession } from './support/flash-slot-mocks';
import { audit375 } from './support/audit-375';
import { probeTapTargets } from './support/touch-probe';

/**
 * R67: soát a11y và khổ 375px các màn khách mới của đường tích điểm đơn sàn: /quet-ma (khách vãng lai, đã đăng nhập, ô nhập tay, hộp xác nhận 4 số cuối,
 * bước gửi ảnh đơn, kết quả) và /thanh-toan. Mỗi trạng thái đo: axe MỌI mức (gồm best-practice), tràn ngang, chữ bị cắt, vùng chạm ≥ 44px, nút/ô không tên.
 * Đặt R67_SHOTS_DIR2 để chụp ảnh 375px từng trạng thái.
 */
const SHOTS = process.env.R67_SHOTS_DIR2;
test.use({ viewport: { width: 375, height: 812 } });
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'tự đặt khổ 375px, chỉ chạy một lần');
});

const ALL_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'];

function quietShell(api: MockApi): void {
  api.allowUnmocked('GET /:a', 'GET /:a/:b', 'GET /:a/:b/:c', 'POST /events/:a', 'POST /events/:a/:b');
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function axeAll(page: Page): Promise<string[]> {
  const src = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))), new Promise((r) => setTimeout(r, 2_000))]));
  await page.addScriptTag({ content: src });
  return page.evaluate(async (tags) => {
    const w = window as unknown as { axe: { run(c: Document, o: object): Promise<{ violations: { id: string; impact: string | null; nodes: { target: string[] }[] }[] }> } };
    const r = await w.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return r.violations.map((v) => `axe ${v.id} [${v.impact}] ${v.nodes.length} nút, vd ${v.nodes[0]?.target.join(' ') ?? '?'}`);
  }, ALL_TAGS);
}

/** Mọi lỗi đo được ở trạng thái hiện tại; rỗng = sạch. */
async function findings(page: Page, name: string): Promise<string[]> {
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))), new Promise((r) => setTimeout(r, 2_000))]));
  await page.waitForTimeout(150);
  const out: string[] = [];
  const noName = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[aria-hidden="true"], [hidden]');
    };
    const bad: string[] = [];
    for (const el of Array.from(document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea'))) {
      if (!visible(el)) continue;
      const labelled = ((el as HTMLInputElement).labels?.length ?? 0) > 0;
      const text = (el.getAttribute('aria-label') ?? el.getAttribute('aria-labelledby') ?? el.getAttribute('title') ?? el.textContent ?? '').trim();
      if (!labelled && !text && !el.querySelector('img[alt]:not([alt=""])')) bad.push(`${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}`);
    }
    return bad;
  });
  for (const n of noName) out.push(`${name}: không có tên truy cập: ${n}`);
  const a = await audit375(page);
  if (a.overflowX) out.push(`${name}: tràn ngang (scrollWidth ${a.scrollWidth}), ${a.offscreen.slice(0, 3).join('; ')}`);
  if (a.clippedText.length) out.push(`${name}: chữ bị cắt: ${a.clippedText.slice(0, 3).join('; ')}`);
  for (const t of await probeTapTargets(page, { ignore: ['nextjs-portal', '[data-nextjs-dev-overlay]'] })) out.push(`${name}: vùng chạm: ${t}`);
  await shot(page, name);
  for (const v of await axeAll(page)) out.push(`${name}: ${v}`);
  return out;
}


const PHONE = '0912345678';
const ELSEWHERE = 'Số này đã gắn với một tài khoản Tubu Tree khác nên chưa gắn được vào tài khoản này. Bạn nhắn Tubu Tree để được hỗ trợ nhé.';

function mockEmailAccount(api: MockApi) {
  const state = { phone: null as string | null, phoneVerified: false };
  const me = () => ({
    id: 'u-mail', fullName: 'Nguyễn Văn An', email: 'an@example.com', dob: null, avatarUrl: null, phone: state.phone, phoneVerified: state.phoneVerified,
    zaloId: 'email_3f9a0c1d2e', role: 'CUSTOMER', referralCode: 'AN123', onboarded: true, segments: [],
    pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0, linkedZalo: null, zaloLinkOpen: false,
  });
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: me() }));
  api.get('/me', () => me());
  api.get('/auth/me', () => ({ ...me(), ownsBrand: false }));
  api.get('/me/loyalty', { tier: null, pointsBalance: 0, pointsConvertedBalance: 0 });
  api.get('/config/public', { aiAdvisorEnabled: false, phoneLinkEnabled: true, waste: { enabled: false, dropoff: false, mailin: false, pickup: false } });
  api.get('/dealer/me', { status: 'NONE', isDealer: false });
  api.post('/auth/phone-link/request', { phone: PHONE, resendAfterSec: 60, expiresInSec: 600 });
  api.post('/auth/phone-link/verify', () => {
    state.phone = PHONE;
    state.phoneVerified = true;
    return { accessToken: 'e2e-token-linked', refreshToken: '', user: me(), phoneLink: 'LINKED' };
  });
}

async function openProfile(page: Page) {
  await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/tai-khoan/ho-so');
  await expect(page.getByLabel('Họ và tên')).toHaveValue('Nguyễn Văn An', { timeout: 45_000 });
}

test.describe('R67: gắn số (R60) ở 375px', () => {
  test('Hồ sơ: ô gắn số ban đầu', async ({ page, api }) => {
    mockEmailAccount(api);
    await openProfile(page);
    await expect(page.getByTestId('phone-link-card')).toBeVisible();
    expect(await findings(page, 'gan-so-ban-dau')).toEqual([]);
  });

  test('Hồ sơ: bước nhập mã 6 số', async ({ page, api }) => {
    mockEmailAccount(api);
    await openProfile(page);
    const card = page.getByTestId('phone-link-card');
    await card.getByLabel('Số điện thoại').fill(PHONE);
    await card.getByRole('button', { name: 'Gửi mã qua Zalo' }).click();
    await expect(card.getByLabel('Mã 6 số')).toBeVisible();
    expect(await findings(page, 'gan-so-nhap-ma')).toEqual([]);
  });

  test('Hồ sơ: đã gắn xong', async ({ page, api }) => {
    mockEmailAccount(api);
    await openProfile(page);
    const card = page.getByTestId('phone-link-card');
    await card.getByLabel('Số điện thoại').fill(PHONE);
    await card.getByRole('button', { name: 'Gửi mã qua Zalo' }).click();
    await card.getByLabel('Mã 6 số').fill('482913');
    await expect(page.getByTestId('phone-link-done')).toBeVisible();
    expect(await findings(page, 'gan-so-da-gan')).toEqual([]);
  });

  test('Hồ sơ: số thuộc tài khoản khác (409) + lối nhắn Tubu Tree', async ({ page, api }) => {
    mockEmailAccount(api);
    api.post('/auth/phone-link/verify', reply(409, { statusCode: 409, code: 'PHONE_LINKED_ELSEWHERE', message: ELSEWHERE }));
    await openProfile(page);
    const card = page.getByTestId('phone-link-card');
    await card.getByLabel('Số điện thoại').fill(PHONE);
    await card.getByRole('button', { name: 'Gửi mã qua Zalo' }).click();
    await card.getByLabel('Mã 6 số').fill('482913');
    await expect(page.getByTestId('phone-link-support')).toBeVisible();
    expect(await findings(page, 'gan-so-409')).toEqual([]);
  });

  test('Hồ sơ: lỗi số sai dạng', async ({ page, api }) => {
    mockEmailAccount(api);
    await openProfile(page);
    const card = page.getByTestId('phone-link-card');
    await card.getByLabel('Số điện thoại').fill('091234');
    await card.getByRole('button', { name: 'Gửi mã qua Zalo' }).click();
    await expect(page.getByTestId('phone-link-error')).toBeVisible();
    expect(await findings(page, 'gan-so-loi-dang-so')).toEqual([]);
  });
});

test.describe('R67: ảnh đơn khách vãng lai, cờ R66 bật, ở 375px', () => {
  test('khách nhập SĐT sai, đóng hộp, thấy bước gửi ảnh có dòng dẫn', async ({ page, api }) => {
    mockNoSession(api);
    mockExternalPoints(api);
    api.post('/external-points/guest-claims', reply(403, { statusCode: 403, error: 'PHONE_CONFIRM_WRONG', code: 'PHONE_CONFIRM_WRONG', message: 'Số chưa khớp', channel: 'shopee', requiredDigits: 10, remainingAttempts: 2 }));
    api.get('/config/public', publicConfig({ loyalty: { earnPct: 2, marketplaceEarnPct: 1, marketplaceClaimEnabled: true, marketplaceClaimGuestEnabled: true, marketplaceClaimGuestMaskedPhotoEnabled: true, vndPerPoint: 50, vndPerPointRedeem: 1, maxRedeemPct: 0.2 } } as never));
    quietShell(api);
    await page.goto('/quet-ma');
    await page.getByTestId('guest-phone').locator('input').fill(PHONE);
    await page.getByTestId('claim-manual-toggle').click({ timeout: 20_000 });
    await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
    await page.getByRole('button', { name: 'Tích điểm', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 20_000 });
    expect(await findings(page, 'vang-lai-hop-sai-so')).toEqual([]);
    await page.getByRole('button', { name: 'Đóng' }).click();
    await expect(page.getByTestId('photo-claim-lead')).toBeVisible({ timeout: 20_000 });
    expect(await findings(page, 'vang-lai-gui-anh-r66')).toEqual([]);
  });
});
