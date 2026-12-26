import { test, expect, type MockApi } from './support/mock-api';
import type { Page as PwPage } from '@playwright/test';

/**
 * Thẻ "Bật/tắt tính năng" gom cờ theo nhóm: đủ nhóm, mọi nhóm gập sẵn, tiêu đề nhóm là nút chạm ≥ 44px, lọc xuyên nhóm, lọc "Đang bật",
 * không tràn ngang ở 360px và 1280px. Mock mọi lệnh gọi /api, không cần API/DB. Ảnh chỉ chụp khi đặt FLAG_GROUPS_SHOT_DIR.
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
    { key: 'waste.enabled', value: true, description: 'Bật đổi rác', category: 'waste' },
    { key: 'event_wheel.enabled', value: true, description: 'Vòng quay', category: 'event_wheel' },
  ]);
  api.get('/admin/ops/inbox', { generatedAt: '2026-12-21T03:00:00.000Z', items: [] });
  api.get('/admin/ops/health', { problems: [], cronJobs: [] });
  api.get('/admin/analytics/retention', []);
  api.allowUnmocked('GET /admin/:a', 'GET /admin/:a/:b', 'GET /admin/:a/:b/:c', 'GET /me/:a', 'GET /config/public', 'GET /me/:a/:b', 'GET /:a', 'GET /:a/:b');
}

const overflowX = (p: PwPage) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function shot(p: PwPage, name: string) {
  const dir = process.env.FLAG_GROUPS_SHOT_DIR;
  if (dir) await p.locator('[data-feature-flags]').screenshot({ path: `${dir}/${name}.png` });
}

const VIEWPORTS = [
  { width: 360, height: 800, tag: '360' },
  { width: 1280, height: 900, tag: '1280' },
] as const;

test.describe('Admin — nhóm cờ tính năng (21-12)', () => {
  for (const vp of VIEWPORTS) {
    test(`nhóm, đếm, thu gọn và lọc xuyên nhóm (${vp.tag} px)`, async ({ page: p, api }) => {
      mockAdmin(api);
      await p.setViewportSize({ width: vp.width, height: vp.height });
      await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      await p.goto('/admin?tab=config#bat-tat-tinh-nang');
      const card = p.locator('[data-feature-flags]');
      await expect(card).toBeVisible({ timeout: 20_000 });
      const groups = card.locator('[data-flag-group]');
      await expect(groups).toHaveCount(12);
      const head = (id: string) => card.locator(`[data-flag-group="${id}"] h3 button`);

      await expect(head('waste')).toContainText('Đang bật 1/4');
      for (const b of await card.locator('[data-flag-group] h3 button').all()) {
        await expect(b).toHaveAttribute('aria-expanded', 'false');
        expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      expect(await overflowX(p)).toBeLessThanOrEqual(0);
      await shot(p, `nhom-co-${vp.tag}`);

      await head('account').click();
      await expect(card.locator('[data-flag-group="account"] ul')).toBeVisible();
      await head('account').click();
      await expect(card.locator('[data-flag-group="account"] ul')).toBeHidden();

      const onlyOn = card.getByRole('button', { name: /^Đang bật \(\d+\)$/ });
      await onlyOn.click();
      await expect(card.getByRole('switch', { name: 'Đổi rác lấy quà', exact: true })).toBeVisible();
      await expect(card.getByRole('switch', { checked: false })).toHaveCount(0);
      expect(await overflowX(p)).toBeLessThanOrEqual(0);
      await shot(p, `nhom-co-dang-bat-${vp.tag}`);
      await onlyOn.click();
      await expect(groups).toHaveCount(12);

      await p.getByRole('searchbox', { name: 'Lọc tính năng' }).fill('vong quay');
      await expect(card.locator('[data-flag-group="events"] ul')).toBeVisible();
      expect(await groups.count()).toBeLessThan(12);
      expect(await overflowX(p)).toBeLessThanOrEqual(0);
      await shot(p, `nhom-co-loc-${vp.tag}`);
    });
  }
});
