import { test, expect, type MockApi } from './support/mock-api';
import type { Page as PwPage } from '@playwright/test';

/**
 * R70 — lối vào các màn cài đặt của /admin: nút "Cài đặt" ở đầu trang, "Cấu hình" trong nhóm "Hay dùng", ô "Tìm mục",
 * hàng tab + anchor URL của mục Cấu hình, ô lọc cờ. Mock mọi lệnh gọi /api, không cần API/DB.
 * Ảnh chỉ chụp khi đặt R70_SHOT_DIR.
 */

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

function mockAdmin(api: MockApi) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
  api.get('/admin/config', [
    { key: 'chat.enabled', value: true, description: 'Bật chat', category: 'chat' },
    { key: 'waste.enabled', value: false, description: 'Bật đổi rác', category: 'waste' },
  ]);
  api.get('/admin/ops/inbox', { generatedAt: '2026-12-13T03:00:00.000Z', items: [] });
  api.get('/admin/ops/health', { problems: [], cronJobs: [] });
  api.get('/admin/analytics/retention', []);
  api.allowUnmocked('GET /admin/:a', 'GET /admin/:a/:b', 'GET /admin/:a/:b/:c', 'GET /me/:a', 'GET /config/public', 'GET /me/:a/:b', 'GET /:a', 'GET /:a/:b');
}

const noHorizontalOverflow = (p: PwPage) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function shot(p: PwPage, name: string, full = false) {
  const dir = process.env.R70_SHOT_DIR;
  if (dir) await p.screenshot({ path: `${dir}/${name}.png`, fullPage: full });
}

const VIEWPORTS = [
  { width: 1280, height: 900, tag: '1280' },
  { width: 390, height: 844, tag: '390' },
] as const;

test.describe('Admin — lối vào cài đặt (R70)', () => {
  for (const vp of VIEWPORTS) {
    test(`nút Cài đặt, việc đang chờ lên đầu và menu Hay dùng (${vp.tag} px)`, async ({ page: p, api }) => {
      mockAdmin(api);
      await p.setViewportSize({ width: vp.width, height: vp.height });
      await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      await p.goto('/admin');
      const settings = p.locator('header a[data-portal-settings]');
      await expect(settings).toBeVisible({ timeout: 15_000 });
      await expect(settings).toHaveText('Cài đặt');
      // Cùng chuẩn với nút Đăng xuất bên cạnh: 44px ở màn cảm ứng, 36px từ sm trở lên (chuột).
      expect((await settings.boundingBox())!.height).toBeGreaterThanOrEqual(vp.width < 640 ? 44 : 36);
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
      const heading = p.getByRole('heading', { name: /^Việc đang chờ/ });
      await expect(heading).toBeVisible();
      expect((await heading.boundingBox())!.y).toBeLessThan(vp.width < 640 ? 220 : 200);
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
      await shot(p, `hom-nay-${vp.tag}`);
      await shot(p, `hom-nay-${vp.tag}-full`, true);

      // Menu: "Cấu hình" nằm ngay trong nhóm "Hay dùng".
      if (vp.width < 1024) await p.getByRole('button', { name: /Đổi mục/ }).click();
      const quick = p.getByRole('group', { name: 'Hay dùng' }).filter({ visible: true });
      await expect(quick.getByRole('button', { name: 'Cấu hình' })).toBeVisible();
      await shot(p, `menu-${vp.tag}`);
      if (vp.width < 1024) {
        await p.getByRole('searchbox', { name: 'Tìm mục quản trị' }).fill('bật tắt');
        await expect(p.getByRole('dialog', { name: 'Mục quản trị' }).getByRole('button', { name: 'Cấu hình' })).toBeVisible();
        await shot(p, `menu-tim-bat-tat-${vp.tag}`);
      }
    });

    test(`Cấu hình: hàng tab, anchor URL, ô lọc cờ (${vp.tag} px)`, async ({ page: p, api }) => {
      mockAdmin(api);
      await p.setViewportSize({ width: vp.width, height: vp.height });
      await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      await p.goto('/admin?tab=config');
      const sections = p.getByRole('tablist', { name: 'Mục Cấu hình' });
      await expect(sections).toBeVisible({ timeout: 15_000 });
      await expect(sections.getByRole('tab')).toHaveText(['Bật/tắt', 'Cửa hàng', 'Chính sách', 'Đối tác', 'Điểm Xanh', 'Nối Zalo', 'Kỹ thuật']);
      // Một hàng: mọi tab cùng độ cao, và nhóm công tắc đầu tiên nằm trong khung nhìn đầu.
      const tops = await sections.getByRole('tab').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      expect(new Set(tops).size).toBe(1);
      expect((await p.locator('[data-flag-group]').first().boundingBox())!.y).toBeLessThan(260);
      await shot(p, `cau-hinh-tab-${vp.tag}`);

      await sections.getByRole('tab', { name: 'Điểm Xanh' }).click();
      await expect(p).toHaveURL(/tab=config#diem-xanh$/);
      await expect(p.locator('#diem-xanh')).toBeInViewport();
      await expect(p.locator('[data-feature-flags]')).toBeHidden();
      await shot(p, `cau-hinh-diem-xanh-${vp.tag}`);

      await sections.getByRole('tab', { name: 'Bật/tắt' }).click();
      const filter = p.getByRole('searchbox', { name: 'Lọc tính năng' });
      await filter.fill('chat');
      await expect(p.locator('[data-flags-count]')).toContainText('Hiện');
      await shot(p, `cau-hinh-loc-co-${vp.tag}`);
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
    });
  }

  test('khổ hẹp 320px: nút Cài đặt, Đăng xuất vẫn đủ 44px, đầu trang không tràn ngang', async ({ page: p, api }) => {
    mockAdmin(api);
    await p.setViewportSize({ width: 320, height: 640 });
    await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await p.goto('/admin');
    const header = p.locator('header');
    await expect(header.locator('a[data-portal-settings]')).toBeVisible({ timeout: 15_000 });
    await expect(header.getByRole('button', { name: 'Đăng xuất' })).toBeVisible();
    for (const el of [header.locator('a[data-portal-settings]'), header.getByRole('button', { name: 'Đăng xuất' })]) {
      const box = (await el.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
    }
    expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
    await shot(p, 'header-320');
  });

  for (const w of [320, 360, 375]) {
    test(`thanh đầu ${w}px: nhãn "Quản trị" không bị nút đè, link trang chủ >= 44px`, async ({ page: p, api }) => {
      mockAdmin(api);
      await p.setViewportSize({ width: w, height: 700 });
      await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      await p.goto('/admin');
      const header = p.locator('header');
      await expect(header.locator('a[data-portal-settings]')).toBeVisible({ timeout: 15_000 });
      const home = (await header.locator('a[aria-label^="Tubu Tree"]').boundingBox())!;
      expect(home.width).toBeGreaterThanOrEqual(44);
      expect(home.height).toBeGreaterThanOrEqual(44);
      const logo = (await header.locator('a[aria-label^="Tubu Tree"] > span').first().boundingBox())!;
      expect(logo.width).toBeGreaterThanOrEqual(35);
      const nav = (await header.getByRole('navigation', { name: 'Điều hướng cổng' }).boundingBox())!;
      // Nhãn "Quản trị" hiện từ 360px: phải nằm trọn trong link trang chủ và không chạm cụm nút bên phải.
      const label = header.locator('[data-portal-label]');
      const lb = await label.boundingBox();
      if (w >= 360) {
        expect(lb!.width).toBeGreaterThan(40);
        expect(lb!.x + lb!.width).toBeLessThanOrEqual(nav.x + 0.5);
        expect(lb!.x + lb!.width).toBeLessThanOrEqual(home.x + home.width + 0.5);
      }
      expect(home.x + home.width).toBeLessThanOrEqual(nav.x + 0.5);
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
      await shot(p, `header-${w}-fix`);
    });
  }

  test('mở thẳng link có #anchor: vào đúng tab, không vẽ tab khác', async ({ page: p, api }) => {
    mockAdmin(api);
    await p.setViewportSize({ width: 390, height: 844 });
    await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await p.goto('/admin?tab=config#luat-doi-tac');
    await expect(p.locator('#luat-doi-tac')).toBeVisible({ timeout: 15_000 });
    await expect(p.locator('#luat-doi-tac')).toBeInViewport();
    await expect(p.getByRole('tabpanel')).toHaveCount(1);
    // Cùng trang, chỉ đổi phần sau dấu #: trình duyệt không nạp lại, tab đổi theo hashchange.
    await p.goto('/admin?tab=config#cai-dat-ky-thuat');
    await expect(p.locator('#cai-dat-ky-thuat')).toBeVisible({ timeout: 15_000 });
    await expect(p.getByRole('tab', { name: 'Kỹ thuật' })).toHaveAttribute('aria-selected', 'true');
    await expect(p.locator('#luat-doi-tac')).toBeHidden();
    await shot(p, 'cau-hinh-ky-thuat-390');
  });

  test('gõ "Bật/tắt tính năng" vào ô tìm mục thì mở Cấu hình đúng tab Bật/tắt', async ({ page: p, api }) => {
    mockAdmin(api);
    await p.setViewportSize({ width: 1280, height: 900 });
    await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await p.goto('/admin');
    const search = p.getByRole('searchbox', { name: 'Tìm mục quản trị' });
    await search.fill('Bật/tắt tính năng');
    await search.press('Enter');
    await expect(p).toHaveURL(/tab=config/);
    await expect(p.getByRole('tab', { name: 'Bật/tắt' })).toHaveAttribute('aria-selected', 'true');
    await expect(p.locator('[data-feature-flags]')).toBeVisible();
  });
});
