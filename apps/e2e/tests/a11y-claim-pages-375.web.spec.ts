import { mkdirSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import type { SubmitExternalClaimResponse } from '@tubutree/shared-types';
import { expect, makeUser, mockSession, test, type MockApi } from './support/mock-api';
import { seedSession, mockBuyer } from './support/a11y-buyer';
import { mockExternalPoints } from './support/external-points-mocks';
import { mockNoSession } from './support/flash-slot-mocks';
import { audit375 } from './support/audit-375';
import { probeTapTargets } from './support/touch-probe';

/**
 * R67: soát a11y và khổ 375px các màn khách mới của đường tích điểm đơn sàn: /quet-ma (khách vãng lai, đã đăng nhập, ô nhập tay, hộp xác nhận 4 số cuối,
 * bước gửi ảnh đơn, kết quả) và /thanh-toan. Mỗi trạng thái đo: axe MỌI mức (gồm best-practice), tràn ngang, chữ bị cắt, vùng chạm ≥ 44px, nút/ô không tên.
 * Đặt R67_SHOTS_DIR để chụp ảnh 375px từng trạng thái.
 */
const SHOTS = process.env.R67_SHOTS_DIR;
test.use({ viewport: { width: 375, height: 812 } });
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'tự đặt khổ 375px, chỉ chạy một lần');
});

const ALL_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'];

function quietShell(api: MockApi): void {
  api.allowUnmocked('GET /:a', 'GET /:a/:b', 'GET /:a/:b/:c', 'POST /events/:a', 'POST /events/:a/:b');
}

async function loggedIn(page: Page, api: MockApi): Promise<void> {
  const user = mockSession(api, makeUser({ id: 'u-r67', fullName: 'Nguyễn Văn An', phone: '0901234567' }));
  api.get('/me', { id: user.id, fullName: user.fullName, email: null, avatarUrl: null, dob: null, onboarded: true, segments: [], phone: '0901234567', phoneVerified: true });
  api.get('/me/loyalty', { pointsBalance: 1000, pointsMarketplaceBalance: 200, lockedPoints: 0 });
  await seedSession(page);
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

/** Bấm Tab qua các điều khiển: phần tử đang focus phải có viền hoặc bóng nhìn thấy (WCAG 2.4.7). Trả nhãn phần tử không có vòng focus. */
async function focusRingMissing(page: Page): Promise<string[]> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const bad = new Set<string>();
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
      const shadow = s.boxShadow !== 'none';
      const wrapperRing = !!el.closest('[data-focus-ring]');
      const id = `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}"`;
      return { id, ok: outline || shadow || wrapperRing, offscreen: el.getBoundingClientRect().width === 0 };
    });
    if (!r) continue;
    if (seen.has(r.id)) break;
    seen.add(r.id);
    if (!r.ok && !r.offscreen) bad.add(r.id);
  }
  return [...bad];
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
  for (const f of await focusRingMissing(page)) out.push(`${name}: không có vòng focus: ${f}`);
  for (const v of await axeAll(page)) out.push(`${name}: ${v}`);
  return out;
}

const SEARCHING: SubmitExternalClaimResponse = { status: 'SEARCHING', claimId: null, channel: null, maskedCode: 'SPX***789', points: null, expectedCreditAt: null, message: 'Đang tìm đơn' };
const CLAIMED: SubmitExternalClaimResponse = { status: 'CLAIMED', claimId: 'c1', channel: 'Shopee', maskedCode: 'SPX***789', points: 1250, expectedCreditAt: new Date(Date.now() + 7 * 864e5).toISOString(), message: 'ok' };
const REQUIRED = { rejectCode: 'PHONE_CONFIRM_REQUIRED', status: 403, message: 'Cần xác nhận 4 số cuối SĐT người nhận trên đơn sàn để tích điểm đơn này.', extra: { channel: 'shopee', requiredDigits: 4 } };

async function submitManual(page: Page): Promise<void> {
  await page.getByTestId('claim-manual-toggle').click({ timeout: 20_000 });
  await page.getByLabel('Hoặc nhập mã vận đơn').fill('SPXVN0123456789');
  await page.getByRole('button', { name: 'Tích điểm', exact: true }).click();
}

test.describe('R67: /quet-ma ở 375px', () => {
  test('khách chưa đăng nhập (thẻ vãng lai)', async ({ page, api }) => {
    mockNoSession(api);
    mockExternalPoints(api);
    quietShell(api);
    await page.goto('/quet-ma');
    await expect(page.getByTestId('guest-phone').or(page.getByRole('link', { name: 'Đăng nhập để tích điểm' })).first()).toBeVisible({ timeout: 20_000 });
    expect(await findings(page, 'quet-ma-vang-lai')).toEqual([]);
  });

  test('đã đăng nhập: khung quét mặc định', async ({ page, api }) => {
    await loggedIn(page, api);
    mockExternalPoints(api);
    quietShell(api);
    await page.goto('/quet-ma');
    await expect(page.getByTestId('claim-manual-toggle')).toBeVisible({ timeout: 20_000 });
    expect(await findings(page, 'quet-ma-dang-nhap')).toEqual([]);
  });

  test('đã đăng nhập: ô nhập tay mở', async ({ page, api }) => {
    await loggedIn(page, api);
    mockExternalPoints(api);
    quietShell(api);
    await page.goto('/quet-ma');
    await page.getByTestId('claim-manual-toggle').click({ timeout: 20_000 });
    await expect(page.getByLabel('Hoặc nhập mã vận đơn')).toBeVisible();
    expect(await findings(page, 'quet-ma-nhap-tay')).toEqual([]);
  });

  test('hộp xác nhận 4 số cuối SĐT', async ({ page, api }) => {
    await loggedIn(page, api);
    mockExternalPoints(api, { submit: [REQUIRED, CLAIMED] });
    quietShell(api);
    await page.goto('/quet-ma');
    await submitManual(page);
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 20_000 });
    expect(await findings(page, 'quet-ma-hop-4-so')).toEqual([]);
  });

  test('bước gửi ảnh đơn (mã chưa về hệ thống)', async ({ page, api }) => {
    await loggedIn(page, api);
    mockExternalPoints(api, { submit: SEARCHING });
    quietShell(api);
    await page.goto('/quet-ma');
    await submitManual(page);
    await expect(page.getByText('Chụp ảnh đơn hàng').first()).toBeVisible({ timeout: 20_000 });
    expect(await findings(page, 'quet-ma-gui-anh')).toEqual([]);
  });

  test('kết quả tích điểm', async ({ page, api }) => {
    await loggedIn(page, api);
    mockExternalPoints(api, { submit: CLAIMED });
    quietShell(api);
    await page.goto('/quet-ma');
    await submitManual(page);
    await expect(page.getByTestId('claim-result')).toBeVisible({ timeout: 20_000 });
    expect(await findings(page, 'quet-ma-ket-qua')).toEqual([]);
  });
});

test.describe('R67: /thanh-toan ở 375px', () => {
  test('giỏ có hàng, đủ các khối', async ({ page, api }) => {
    await seedSession(page);
    mockBuyer(api, { lines: 3 });
    await page.goto('/thanh-toan');
    await expect(page.locator('[role="radiogroup"]').first()).toBeVisible({ timeout: 30_000 });
    expect(await findings(page, 'thanh-toan')).toEqual([]);
  });
});
