import { vnDayKey, vnWeekStartKey } from '../../../packages/app-core/src/game-week-rhythm';
import { WEEKLY_CARE_STORAGE_KEY, WEEKLY_ECO_STORAGE_KEY } from '../../../packages/app-core/src/game-weekly-eco';
import type { Garden, GameProfile } from '../../miniapp/src/services/game-api';
import { test, expect, makeUser, mockSession, type MockApi } from './support/mock-api';
import { mockExternalPoints } from './support/external-points-mocks';
import { mockMiniGames } from './support/game-mini-mocks';
import { mockMatcherOn, playMatcher } from './support/matcher-mocks';

/**
 * Zalo Mini App E2E — Nhiệm vụ tuần ở Vườn Xanh (apps/miniapp/src/components/game/weekly-eco-missions.tsx, route /game, tab Chăm vườn).
 * Không có API riêng: quét đơn sàn từ GET /me/external-points/claims, ván chơi từ bộ đếm trên máy, chăm cây từ dải Nhịp Sống Xanh.
 */

const USER_ID = 'user-weco';

const PROFILE: GameProfile = {
  totalSeeds: 340,
  streakDays: 0,
  treeStage: 2,
  treeHealth: 'HEALTHY',
  streakFreezes: 1,
  lastDewAt: null,
  lastCheckInAt: null,
  ecoImpact: { progress: 40, target: 100, treeType: 'Cây Sưa Đỏ', treesPlanted: 3 },
  treePointsPrice: 300,
  spinCostPoints: 10,
};

const GARDEN: Garden = {
  plots: [{ id: 'plot-home', slot: 1, isHome: true, treeType: 'Cây Sưa Đỏ', speciesId: null, progress: 40, target: 100, treeStage: 2, treesPlanted: 3, treeHealth: 'HEALTHY' }],
  maxPlots: 4,
  nextUnlock: { slot: 2, seedCost: 500 },
};

function mockGarden(api: MockApi, claims = { data: [] as unknown[], meta: { page: 1, limit: 10, total: 0 }, searching: [] as unknown[] }) {
  mockSession(api, makeUser({ id: USER_ID, fullName: 'Người chơi E2E', pointsBalance: 900 }));
  mockExternalPoints(api, { enabled: true, claims: claims as never });
  api.get('/game/profile', PROFILE);
  api.get('/game/quiz/today', []);
  api.get('/game/leaderboard', []);
  api.get('/game/missions', []);
  api.get('/game/forest', { count: 0, plantedCount: 0, trees: [] });
  api.get('/game/community', { goal: null, myDrops: 0, pct: 0 });
  api.get('/game/collection', []);
  api.get('/game/season', null);
  api.get('/game/season/leaderboard', []);
  api.get('/game/friends', []);
  api.get('/game/garden', GARDEN);
  api.get('/me/daily-check-in', { checkedInToday: false, pointsDone: false, waterDone: false, streakDays: 0, currentCycleDay: 1, todayPoints: 0, todayWater: 10, rewards: [] });
  api.get('/me/loyalty', { pointsBalance: 900, redeemablePoints: 900, redeemableTotal: 900, tier: null, nextTier: null, tiers: [] });
  api.allowUnmocked('GET /game/season-pass');
}

const WIDTHS = [320, 360, 375] as const;

test.describe('Nhiệm vụ tuần (Mini App)', () => {
  for (const width of WIDTHS) {
    test(`${width}px: ba ô 0/1, 0/3, 0/5 là nút đủ 44px, không tràn ngang`, async ({ page, api }, testInfo) => {
      mockGarden(api);
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/game');

      const strip = page.getByTestId('weekly-eco');
      await expect(strip).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('group', { name: 'Nhiệm vụ tuần này, đã xong 0 trên 3' })).toBeVisible();
      await expect(strip.getByRole('heading', { name: 'Nhiệm vụ tuần' })).toBeVisible();
      for (const [id, text] of [['scan', '0/1'], ['play', '0/3'], ['care', '0/5']] as const) {
        const pill = page.getByTestId(`weekly-eco-${id}`);
        await expect(pill).toBeVisible();
        await expect(pill).toContainText(text);
        const box = await pill.boundingBox();
        expect(box?.height ?? 0, `${id} cao >= 44px`).toBeGreaterThanOrEqual(44);
        expect(box?.width ?? 0, `${id} rộng >= 44px`).toBeGreaterThanOrEqual(44);
      }
      // Nhãn xuống dòng (320px) không được làm ô cùng hàng cao thấp khác nhau.
      const heights = await Promise.all(['scan', 'play', 'care'].map(async (id) => (await page.getByTestId(`weekly-eco-${id}`).boundingBox())?.height ?? 0));
      expect(Math.max(...heights) - Math.min(...heights), `chiều cao ba ô ${heights.join(', ')}`).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await strip.screenshot({ path: testInfo.outputPath(`weekly-eco-${width}.png`) });
      if (width === 375) await page.screenshot({ path: testInfo.outputPath('garden-375-full.png') });
    });
  }

  test('lượt quét hợp lệ trong tuần: ô Quét đơn sàn thành nhãn đã xong, không còn là nút', async ({ page, api }) => {
    const now = new Date();
    await page.clock.setFixedTime(now);
    mockGarden(api, { data: [{ id: 'c1', kind: 'SCAN', createdAt: now.toISOString(), state: 'CREDITED' }], meta: { page: 1, limit: 10, total: 1 }, searching: [] });
    await page.goto('/game');

    const scan = page.getByTestId('weekly-eco-scan');
    await expect(scan).toBeVisible({ timeout: 15_000 });
    await expect(scan).toHaveAttribute('data-done', 'true');
    await expect(scan).toContainText('1/1');
    await expect(page.getByRole('button', { name: /Quét đơn sàn/ })).toHaveCount(0);
  });

  test('chạm ô Quét đơn sàn mở màn Quét đơn sàn; chạm Chơi game xanh mở Sảnh Game', async ({ page, api }) => {
    mockGarden(api);
    await page.goto('/game');
    await expect(page.getByTestId('weekly-eco-play')).toBeVisible({ timeout: 15_000 });

    await page.getByTestId('weekly-eco-play').click();
    await expect(page.getByRole('tab', { name: 'Sảnh Game', selected: true })).toBeVisible();

    await page.getByRole('tab', { name: 'Chăm vườn' }).click();
    await page.getByTestId('weekly-eco-scan').click();
    await expect(page).toHaveURL(/\/points\/scan/);
  });

  test('xong Chọn Chuẩn Xanh rồi lùi về: ô Chơi game xanh lên 1/3 ngay, không tải lại trang; ván của tuần ghi trên máy', async ({ page, api }) => {
    mockGarden(api);
    mockMiniGames(api);
    mockMatcherOn(api);
    await page.setViewportSize({ width: 375, height: 812 });
    const now = new Date();
    await page.clock.setFixedTime(now);
    await page.goto('/game');
    await expect(page.getByTestId('weekly-eco-play')).toContainText('0/3', { timeout: 15_000 });
    await page.evaluate(() => ((window as unknown as { __sameDoc: boolean }).__sameDoc = true));

    await page.getByRole('tab', { name: 'Sảnh Game' }).click();
    await page.getByTestId('mini-play-row-matcher').click({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/game\/matcher/);
    await playMatcher(page, ['kitchen', 'machine', 'large']);
    expect(api.calls.filter((c) => c.method === 'POST' && c.path === '/game/matcher/result')).toHaveLength(1);

    await page.goBack();
    await expect(page).toHaveURL(/\/game(\?|$)/);
    await page.getByRole('tab', { name: 'Chăm vườn' }).click();
    const play = page.getByTestId('weekly-eco-play');
    await expect(play).toContainText('1/3');
    await expect(page.getByRole('group', { name: 'Nhiệm vụ tuần này, đã xong 0 trên 3' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __sameDoc?: boolean }).__sameDoc === true), 'không tải lại trang').toBe(true);
    const stored = await page.evaluate((key) => window.localStorage.getItem(key), WEEKLY_ECO_STORAGE_KEY);
    expect(JSON.parse(stored ?? '{}')).toEqual({ [vnDayKey(now)]: 1 });
    await page.getByTestId('weekly-eco').screenshot({ path: test.info().outputPath('weekly-eco-after-matcher-375.png') });
  });

  test('xong cả ba: khối co về một dòng với huy hiệu Xanh Tuần, không còn ô nào', async ({ page, api }) => {
    const now = new Date();
    await page.clock.setFixedTime(now);
    mockGarden(api, { data: [{ id: 'c1', kind: 'SCAN', createdAt: now.toISOString(), state: 'PENDING' }], meta: { page: 1, limit: 10, total: 1 }, searching: [] });
    const today = vnDayKey(now);
    const week = vnWeekStartKey(now);
    await page.addInitScript(
      ({ runsKey, careKey, today: t, week: w }) => {
        window.localStorage.setItem(runsKey, JSON.stringify({ [t]: 3 }));
        window.localStorage.setItem(careKey, JSON.stringify({ week: w, best: 5 }));
      },
      { runsKey: WEEKLY_ECO_STORAGE_KEY, careKey: `${WEEKLY_CARE_STORAGE_KEY}.${USER_ID}`, today, week },
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/game');

    await expect(page.getByTestId('weekly-eco-badge')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('weekly-eco')).toHaveAttribute('data-all-done', 'true');
    await expect(page.getByText('Huy hiệu Xanh Tuần')).toBeVisible();
    await expect(page.getByTestId('weekly-eco').getByRole('button')).toHaveCount(0);
    await page.getByTestId('weekly-eco').screenshot({ path: test.info().outputPath('weekly-eco-done-375.png') });
  });
});
