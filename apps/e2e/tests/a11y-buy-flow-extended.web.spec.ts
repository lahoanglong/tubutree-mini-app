import { readFileSync } from 'node:fs';
import { test, expect } from './support/mock-api';
import { mockBuyer, seedSession } from './support/a11y-buyer';

/**
 * W130: luồng mua web (giỏ, thanh toán, đăng nhập) quét axe MỌI mức (gồm moderate/minor và nhóm best-practice), không chỉ serious/critical của a11y-shop.web.spec.ts.
 * Mỗi luật vi phạm nằm trong EXPECTED kèm lý do thì được phép tồn tại; vi phạm mới làm bài đỏ, luật hết vi phạm thì bài nhắc xoá dòng.
 */
test.use({ viewport: { width: 375, height: 812 } });

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice'];

/** Luật axe được phép còn vi phạm ở màn nêu tên, kèm lý do. Rỗng = không còn gì. */
const EXPECTED: Record<string, Record<string, string>> = {};

interface Found {
  id: string;
  impact: string | null;
  nodes: string[];
}

async function scan(page: import('@playwright/test').Page): Promise<Found[]> {
  const src = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))), new Promise((r) => setTimeout(r, 2_000))]));
  await page.addScriptTag({ content: src });
  return page.evaluate(async (tags) => {
    const w = window as unknown as { axe: { run(c: Document, o: object): Promise<{ violations: { id: string; impact: string | null; nodes: { target: string[]; html: string }[] }[] }> } };
    const r = await w.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => `${n.target.join(' ')} :: ${n.html.slice(0, 140)}`) }));
  }, TAGS);
}

const SCREENS = [
  { name: 'Giỏ có hàng', path: '/gio-hang', ready: '[data-testid="cart-line"]', guest: false },
  { name: 'Thanh toán', path: '/thanh-toan', ready: '[role="radiogroup"]', guest: false },
  { name: 'Đăng nhập', path: '/dang-nhap', ready: 'h1', guest: true },
] as const;

for (const screen of SCREENS) {
  test(`axe mọi mức: ${screen.name}`, async ({ page, api }) => {
    if (screen.guest) {
      api.get('/config/public', { freeshipThreshold: 500_000 });
      api.allowUnmocked('GET /me', 'POST /auth/refresh');
    } else {
      await seedSession(page);
      mockBuyer(api, { lines: 6 });
    }
    const response = await page.goto(screen.path);
    expect(response?.status()).toBe(200);
    await expect(page.locator(screen.ready).first()).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    const found = await scan(page);
    const allowed = EXPECTED[screen.name] ?? {};
    const unexpected = found.filter((v) => !(v.id in allowed)).map((v) => `${screen.name}: ${v.id} [${v.impact}] ${v.nodes.length} nút\n    ${v.nodes.slice(0, 3).join('\n    ')}`);
    expect(unexpected).toEqual([]);
    const stale = Object.keys(allowed).filter((id) => !found.some((v) => v.id === id)).map((id) => `${screen.name}: ${id} không còn vi phạm, xoá khỏi EXPECTED`);
    expect(stale).toEqual([]);
  });
}

/** Trạng thái của đăng nhập email: lỗi định dạng (ô báo lỗi) và bước nhập mã; ô nhập phải gắn lỗi bằng aria-describedby tới phần tử có thật. */
async function openLogin(page: import('@playwright/test').Page, api: import('./support/mock-api').MockApi) {
  api.get('/config/public', { freeshipThreshold: 500_000, emailLoginConfigured: true, googleLoginConfigured: false, loginZaloFirst: true });
  api.allowUnmocked('GET /me', 'POST /auth/refresh');
  api.post('/auth/email-otp/request', () => ({ email: 'khach@gmail.com', resendAfterSec: 60, expiresInSec: 600 }));
  await page.goto('/dang-nhap');
  await expect(page.getByRole('heading', { level: 1, name: 'Đăng nhập' })).toBeVisible();
  if ((await page.getByRole('button', { name: 'Đăng nhập với Zalo' }).count()) > 0) await page.getByRole('button', { name: 'Dùng email' }).click();
  await expect(page.locator('[data-testid="email-login"] input[type="email"]')).toBeVisible({ timeout: 30_000 });
}

test('axe mọi mức: Đăng nhập, ô email báo lỗi định dạng; lỗi gắn vào ô bằng aria-describedby', async ({ page, api }) => {
  await openLogin(page, api);
  await page.locator('[data-testid="email-login"] input[type="email"]').fill('khach@');
  await page.getByRole('button', { name: 'Nhận mã qua Email' }).click();
  await expect(page.locator('#email-login-error')).toBeVisible();
  await expect(page.locator('[data-testid="email-login"] input[type="email"]')).toHaveAttribute('aria-describedby', 'email-login-error');
  await expect(page.locator('#email-login-error')).toHaveAttribute('role', 'alert');
  await page.evaluate(() => document.fonts.ready);
  const found = await scan(page);
  expect(found.map((v) => `${v.id} [${v.impact}] ${v.nodes[0] ?? ''}`)).toEqual([]);
});

test('axe mọi mức: Đăng nhập, bước nhập mã; focus nhảy vào ô mã và ô gắn dòng "đã gửi tới"', async ({ page, api }) => {
  await openLogin(page, api);
  await page.locator('[data-testid="email-login"] input[type="email"]').fill('khach@gmail.com');
  await page.getByRole('button', { name: 'Nhận mã qua Email' }).click();
  const code = page.getByLabel('Mã đăng nhập');
  await expect(code).toBeVisible();
  await expect(code).toBeFocused();
  await expect(code).toHaveAttribute('aria-describedby', 'email-login-sent');
  await page.evaluate(() => document.fonts.ready);
  const found = await scan(page);
  expect(found.map((v) => `${v.id} [${v.impact}] ${v.nodes[0] ?? ''}`)).toEqual([]);
});

test('luật quét có hiệu lực: nút không tên chèn vào trang bị bắt (button-name)', async ({ page, api }) => {
  await openLogin(page, api);
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<button type="button" id="w130-bad"></button>'));
  const found = await scan(page);
  expect(found.some((v) => v.id === 'button-name')).toBe(true);
});
