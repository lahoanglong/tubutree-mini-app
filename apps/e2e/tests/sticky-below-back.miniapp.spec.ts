import type { Page } from '@playwright/test';
import { test, expect, makeUser, mockSession, type MockApi } from './support/mock-api';
import { BRAND_SLUG, mockBrandPage } from './support/shop-page-mocks';
import { mockDiscovery, mockHomeEngagement } from './support/discovery-mocks';
import { mockGardenStub, mockRewardsCatalog } from './support/offers-mocks';
import { mockCollectable, mockWallet } from './support/voucher-mocks';

/**
 * Thanh dính dưới thanh lùi đặc của Mini App (cao 56px + `--safe-top`), đo ở 375px với `--safe-top` 0 (trình duyệt) và 47 (tai thỏ).
 * `top` của phần tử dính tính từ mép NỘI DUNG của `.zaui-page`, tức cộng thêm đệm đầu của chính trang: trang `page-bleed` (thương hiệu) đệm
 * `--safe-top`; Vườn Xanh không dùng lớp `page` nên đệm 0. Viewport thấp để trang đủ dài mà cuộn.
 */
test.use({ viewport: { width: 375, height: 520 } });

const SAFE_TOPS = [0, 47] as const;

async function setSafeTop(page: Page, px: number): Promise<void> {
  await page.addInitScript((value) => {
    document.addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('--safe-top', `${value}px`));
  }, px);
}

const round = (n: number) => Math.round(n);

async function backBarHeight(page: Page): Promise<number> {
  return round((await page.locator('[data-back-bar]').boundingBox())!.height);
}

function mockGame(api: MockApi): void {
  mockSession(api, makeUser({ id: 'user-game', fullName: 'Người chơi E2E', pointsBalance: 900 }));
  api.get('/game/profile', {
    totalSeeds: 340, streakDays: 5, treeStage: 2, treeHealth: 'HEALTHY', streakFreezes: 1, lastDewAt: null, lastCheckInAt: null,
    ecoImpact: { progress: 40, target: 100, treeType: 'Cây Sưa Đỏ', treesPlanted: 3 }, treePointsPrice: 300, spinCostPoints: 10,
  });
  api.get('/game/quiz/today', []);
  api.get('/game/leaderboard', []);
  api.get('/game/missions', []);
  api.get('/game/forest', { count: 0, plantedCount: 0, trees: [] });
  api.get('/game/community', { goal: null, myDrops: 0, pct: 0 });
  api.get('/game/collection', []);
  api.get('/game/season', null);
  api.get('/game/season/leaderboard', []);
  api.get('/game/friends', []);
  api.get('/game/garden', {
    plots: [{ id: 'plot-home', slot: 1, isHome: true, treeType: 'Cây Sưa Đỏ', speciesId: null, progress: 40, target: 100, treeStage: 2, treesPlanted: 3, treeHealth: 'HEALTHY' }],
    maxPlots: 4,
    nextUnlock: { slot: 3, seedCost: 500 },
  });
  api.get('/me/loyalty', { pointsBalance: 900, redeemablePoints: 900, redeemableTotal: 900, tier: null, nextTier: null, tiers: [] });
  api.allowUnmocked('GET /game/season-pass', 'POST /events');
}

for (const safe of SAFE_TOPS) {
  test.describe(`--safe-top ${safe}px`, () => {
    test(`thương hiệu: thanh tab dính khít dưới thanh lùi, không hở`, async ({ page, api }) => {
      mockBrandPage(api);
      await setSafeTop(page, safe);
      await page.goto(`/brand/${BRAND_SLUG}`);
      const tablist = page.getByRole('tablist').first();
      await expect(tablist).toBeVisible({ timeout: 15_000 });
      const scroller = page.locator('.zaui-page', { has: tablist }).first();
      await scroller.evaluate((el) => el.scrollTo(0, 5000));
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop), { timeout: 10_000 }).toBeGreaterThan(140); // hàng tab bắt đầu dính từ ~128px
      expect(await backBarHeight(page)).toBe(56 + safe);
      await expect.poll(async () => round((await page.getByTestId('brand-tabs-sticky').boundingBox())!.y), { timeout: 5_000 }).toBe(56 + safe);
    });

    test(`thương hiệu, tab Sản phẩm: thanh sắp xếp dính ngay dưới hàng tab, không chồng không hở`, async ({ page, api }) => {
      mockBrandPage(api);
      await setSafeTop(page, safe);
      await page.goto(`/brand/${BRAND_SLUG}`);
      await page.getByRole('tab', { name: 'Sản phẩm (45)' }).click();
      const tabs = page.getByTestId('brand-tabs-sticky');
      // Gốc của SortBar là cha của nhóm nút sắp xếp (thanh dính).
      const sortBar = page.getByRole('group', { name: 'Sắp xếp' }).locator('xpath=..');
      await expect(sortBar).toBeVisible({ timeout: 15_000 });
      const scroller = page.locator('.zaui-page', { has: tabs }).first();
      await scroller.evaluate((el) => el.scrollTo(0, 5000));
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop), { timeout: 10_000 }).toBeGreaterThan(400);
      await expect.poll(async () => round((await tabs.boundingBox())!.y), { timeout: 5_000 }).toBe(56 + safe);
      const tabsBox = (await tabs.boundingBox())!;
      const sortBox = (await sortBar.boundingBox())!;
      // Khung tab cao 62px và thanh sắp xếp chồng lên 12px đệm dưới của nó (số đo hiện tại của thiết kế): không hở, không chồng lên chữ tab.
      expect(round(sortBox.y - (tabsBox.y + 62 - 12))).toBe(0);
    });

    // w63-02: trang khám phá có thanh đáy mở thẳng (mục đầu của phiên) không có nút lùi, nên thanh tab dính sát vùng an toàn, không chừa 56px.
    test(`Vườn Xanh mở thẳng (không nút lùi): thanh tab dính sát vùng an toàn`, async ({ page, api }) => {
      mockGame(api);
      await setSafeTop(page, safe);
      await page.goto('/game');
      const tablist = page.getByRole('tablist').first();
      await expect(tablist).toBeVisible({ timeout: 15_000 });
      const scroller = page.locator('.zaui-page', { has: tablist }).first();
      await scroller.evaluate((el) => el.scrollTo(0, 5000));
      // Tab Chăm vườn gọn từ W62 (bỏ thẻ hướng dẫn, thẻ chuỗi dài): ở vùng an toàn 0px trang chỉ cuộn được ~260px, vẫn đủ để thanh tab phải dính.
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop), { timeout: 10_000 }).toBeGreaterThan(200);
      const sticky = page.locator('.sticky-below-back');
      expect(await page.evaluate(() => document.body.classList.contains('with-back-btn'))).toBe(false);
      await expect(page.getByRole('button', { name: 'Quay lại' })).toHaveCount(0);
      await expect.poll(async () => round((await sticky.boundingBox())!.y), { timeout: 5_000 }).toBe(safe);
    });

    // Vườn Xanh mở từ một trang con (lối Vườn Xanh ở Điểm & Ví, trang thương hiệu): có nút lùi, nên thanh tab dính ngay dưới thanh lùi đặc (56px +
    // vùng an toàn), không bị nó che khi cuộn. Ca này dựng lịch sử có mục trước (`idx` + 1, như sau một lần đẩy trang) rồi phát popstate: nút lùi
    // chỉ đọc `idx`, đường `navigate()` của từng lối vào do spec của lối đó kiểm.
    test(`Vườn Xanh có nút lùi (lịch sử có mục trước): thanh tab dính ngay dưới thanh lùi, không hở không chồng`, async ({ page, api }) => {
      mockBrandPage(api);
      mockGame(api);
      await setSafeTop(page, safe);
      await page.goto(`/brand/${BRAND_SLUG}`);
      await expect(page.getByRole('tablist').first()).toBeVisible({ timeout: 15_000 });
      await page.evaluate(() => {
        const idx = ((history.state as { idx?: number } | null)?.idx ?? 0) + 1;
        history.pushState({ usr: null, key: 'w69-push-game', idx }, '', '/game');
        window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      });
      await expect(page).toHaveURL(/\/game$/);
      const care = page.getByRole('tab', { name: 'Chăm vườn' });
      await expect(care).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => page.evaluate(() => document.body.classList.contains('with-back-btn')), { timeout: 5_000 }).toBe(true);
      await expect(page.getByRole('button', { name: 'Quay lại' })).toBeVisible();
      const scroller = page.locator('.zaui-page', { has: care }).first();
      await scroller.evaluate((el) => el.scrollTo(0, 5000));
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop), { timeout: 10_000 }).toBeGreaterThan(200);
      expect(await backBarHeight(page)).toBe(56 + safe);
      const sticky = page.locator('.sticky-below-back', { has: care });
      await expect.poll(async () => round((await sticky.boundingBox())!.y), { timeout: 5_000 }).toBe(56 + safe);
    });

    // Cùng điều kiện qua đường đẩy trang thật của app: bấm dải điểm danh ở Ưu đãi (tab gốc) đi `navigate('/game')`. Vườn Xanh là trang khám phá,
    // không phải tab gốc, nên được đẩy thêm một mục (có nút lùi) chứ không thay mục.
    test(`Vườn Xanh mở bằng lối thật từ Ưu đãi (đẩy trang): có nút lùi, thanh tab dính ngay dưới thanh lùi`, async ({ page, api }) => {
      mockDiscovery(api, { returning: true });
      mockHomeEngagement(api);
      api.get('/flash-sales/active', []);
      mockCollectable(api);
      mockWallet(api);
      mockRewardsCatalog(api);
      mockGardenStub(api);
      await setSafeTop(page, safe);
      await page.goto('/offers');
      const strip = page.getByRole('region', { name: 'Hôm nay bạn chưa điểm danh', exact: true });
      await expect(strip).toBeVisible({ timeout: 15_000 });
      const before = await page.evaluate(() => window.history.length);
      await strip.getByRole('button').click();
      await expect(page).toHaveURL(/\/game$/);
      expect(await page.evaluate(() => window.history.length), 'lối vào phải đẩy trang, không thay mục').toBe(before + 1);
      const care = page.getByRole('tab', { name: 'Chăm vườn' });
      await expect(care).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: 'Quay lại' })).toBeVisible();
      const scroller = page.locator('.zaui-page', { has: care }).first();
      await scroller.evaluate((el) => el.scrollTo(0, 5000));
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop), { timeout: 10_000 }).toBeGreaterThan(200);
      expect(await backBarHeight(page)).toBe(56 + safe);
      const sticky = page.locator('.sticky-below-back', { has: care });
      await expect.poll(async () => round((await sticky.boundingBox())!.y), { timeout: 5_000 }).toBe(56 + safe);
    });
  });
}
