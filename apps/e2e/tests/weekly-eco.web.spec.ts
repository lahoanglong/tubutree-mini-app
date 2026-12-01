import { vnDayKey, vnWeekStartKey } from '../../../packages/app-core/src/game-week-rhythm';
import { WEEKLY_CARE_STORAGE_KEY, WEEKLY_ECO_STORAGE_KEY } from '../../../packages/app-core/src/game-weekly-eco';
import { expect, publicConfig, test, type MockApi } from './support/mock-api';
import { mockExternalPoints } from './support/external-points-mocks';
import { mockMiniGames } from './support/game-mini-mocks';
import { mockMatcherOn, playMatcher } from './support/matcher-mocks';

/**
 * Web khách: Nhiệm vụ tuần ở Vườn Xanh (/vuon-xanh, tab Chăm vườn), cùng số đo với Mini App (weekly-eco.miniapp.spec.ts).
 * Mọi lời gọi /api/** đi qua mock (fixture `api`). Không có API riêng: quét đơn sàn từ GET /me/external-points/claims, ván chơi từ bộ đếm trên máy.
 */

const USER = {
  id: 'u-weco', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
  pointsBalance: 1681, pointsConvertedBalance: 119, walletBalance: 0,
};

type Claims = { data: unknown[]; meta: { page: number; limit: number; total: number }; searching: unknown[] };
const NO_CLAIMS: Claims = { data: [], meta: { page: 1, limit: 10, total: 0 }, searching: [] };

/** Tài khoản đăng nhập web bằng Email: zaloId `email_<băm>`, chưa có SĐT. "Chơi game xanh" không tính tới khi thêm SĐT. */
const EMAIL_USER = { ...USER, id: 'u-weco-mail', phone: null, zaloId: 'email_3f9a0c1d2e', email: 'an@example.com' };

function mockGarden(api: MockApi, claims: Claims = NO_CLAIMS, user: object = USER, opts: { zaloLinkPublic?: boolean } = {}) {
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user }));
  api.get('/me', () => user);
  mockExternalPoints(api, { enabled: true, claims: claims as never });
  // Cờ auth.zalo_link_public (tubu-w80-01): mặc định tắt như PROD lúc Zalo chưa duyệt đăng nhập web.
  if (opts.zaloLinkPublic !== undefined) {
    api.get(
      '/config/public',
      publicConfig({
        loyalty: { earnPct: 2, marketplaceEarnPct: 1, marketplaceClaimEnabled: true, vndPerPoint: 50, vndPerPointRedeem: 1, maxRedeemPct: 0.2 },
        zaloLinkPublic: opts.zaloLinkPublic,
      }),
    );
  }
  api.get('/game/profile', {
    totalSeeds: 1250, streakDays: 0, treeStage: 1, treeHealth: 'HEALTHY', streakFreezes: 1, lastDewAt: null, lastCheckInAt: null,
    ecoImpact: { progress: 600, target: 1000, treeType: 'Cây Sưa', treesPlanted: 2 }, streakFreezeCost: 80, treePointsPrice: 20000, spinCostPoints: 10,
  });
  api.get('/me/daily-check-in', { checkedInToday: false, pointsDone: false, waterDone: false, streakDays: 0, currentCycleDay: 1, todayPoints: 0, todayWater: 10, rewards: [] });
  api.get('/game/quiz/today', []);
  api.get('/game/missions', []);
  api.get('/game/forest', { count: 0, plantedCount: 0, trees: [] });
  api.get('/me/loyalty', { pointsBalance: 100000, redeemablePoints: 100000, redeemableTotal: 100000, tier: null, nextTier: null, tiers: [] });
  api.get('/game/season', null);
  api.get('/game/garden', {
    plots: [{ id: null, slot: 1, isHome: true, treeType: 'Sưa', speciesId: null, progress: 600, target: 1000, treeStage: 1, treesPlanted: 2, treeHealth: 'HEALTHY' }],
    maxPlots: 3,
    nextUnlock: { slot: 2, seedCost: 1200 },
  });
  api.get('/game/collection', []);
  api.get('/game/community', { goal: null, myDrops: 0, pct: 0 });
  api.get('/game/friends', []);
  api.get('/game/leaderboard', []);
  api.get('/game/season/leaderboard', []);
}

/**
 * Giờ trang ghim ở giữa ngày, giữa tuần (thứ Tư 02/12/2026 10:00 giờ VN), đồng hồ vẫn chạy tiếp từ đó (w81-06). Khoá ngày/tuần mà spec ghi
 * vào máy hay đọc lại tính từ cùng mốc này, nên spec chạy qua nửa đêm hay qua ranh giới tuần (thứ Hai 00:00) không lệch ngày giữa Node và trang.
 */
const NOW = new Date('2026-12-02T10:00:00+07:00');

const WIDTHS = [320, 360, 375] as const;

test.describe('Nhiệm vụ tuần (web)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec vẫn chạy, chỉ không có phiên khôi phục
      }
    });
    await page.context().addCookies([{ name: 'tubu_web_session', value: '1', domain: 'localhost', path: '/' }]);
    await page.clock.setSystemTime(NOW);
  });

  for (const width of WIDTHS) {
    test(`${width}px: ba ô 0/1, 0/3, 0/5 là nút đủ 44px, cùng chiều cao, không tràn ngang`, async ({ page, api }, testInfo) => {
      mockGarden(api);
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/vuon-xanh');

      const strip = page.getByTestId('weekly-eco');
      await expect(strip).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('group', { name: 'Nhiệm vụ tuần này, đã xong 0 trên 3' })).toBeVisible();
      await expect(strip.getByRole('heading', { name: 'Nhiệm vụ tuần' })).toBeVisible();
      const heights: number[] = [];
      for (const [id, text] of [['scan', '0/1'], ['play', '0/3'], ['care', '0/5']] as const) {
        const pill = page.getByTestId(`weekly-eco-${id}`);
        await expect(pill).toBeVisible();
        await expect(pill).toContainText(text);
        const box = await pill.boundingBox();
        expect(box?.height ?? 0, `${id} cao >= 44px`).toBeGreaterThanOrEqual(44);
        expect(box?.width ?? 0, `${id} rộng >= 44px`).toBeGreaterThanOrEqual(44);
        heights.push(box?.height ?? 0);
      }
      expect(Math.max(...heights) - Math.min(...heights), `chiều cao ba ô ${heights.join(', ')}`).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await strip.screenshot({ path: testInfo.outputPath(`weekly-eco-web-${width}.png`) });
      if (width === 375) await page.screenshot({ path: testInfo.outputPath('garden-web-375-full.png') });
    });
  }

  test('máy tính 1280px: khối ở cột bên, ba ô là nút >= 44px, không tràn ngang', async ({ page, api }, testInfo) => {
    mockGarden(api);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/vuon-xanh');

    const strip = page.getByTestId('weekly-eco');
    await expect(strip).toBeVisible({ timeout: 30_000 });
    for (const id of ['scan', 'play', 'care']) {
      const box = await page.getByTestId(`weekly-eco-${id}`).boundingBox();
      expect(box?.height ?? 0, `${id} cao >= 44px`).toBeGreaterThanOrEqual(44);
      expect(box?.width ?? 0, `${id} rộng >= 44px`).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('garden-web-1280-full.png') });
  });

  test('lượt quét hợp lệ trong tuần: ô Quét đơn sàn thành nhãn đã xong, không còn là nút', async ({ page, api }) => {
    mockGarden(api, { data: [{ id: 'c1', kind: 'SCAN', createdAt: NOW.toISOString(), state: 'CREDITED' }], meta: { page: 1, limit: 10, total: 1 }, searching: [] });
    await page.goto('/vuon-xanh');

    const scan = page.getByTestId('weekly-eco-scan');
    await expect(scan).toBeVisible({ timeout: 30_000 });
    await expect(scan).toHaveAttribute('data-done', 'true');
    await expect(scan).toContainText('1/1');
    await expect(page.getByRole('button', { name: /Quét đơn sàn/ })).toHaveCount(0);
  });

  test('chạm ô Chơi game xanh mở Sảnh Game; chạm ô Quét đơn sàn mở trang Quét mã', async ({ page, api }) => {
    mockGarden(api);
    await page.goto('/vuon-xanh');
    await expect(page.getByTestId('weekly-eco-play')).toBeVisible({ timeout: 30_000 });

    await page.getByTestId('weekly-eco-play').click();
    await expect(page.getByRole('tab', { name: 'Sảnh Game' })).toHaveAttribute('aria-selected', 'true');

    await page.getByRole('tab', { name: 'Chăm vườn' }).click();
    await page.getByTestId('weekly-eco-scan').click();
    // `next dev` dịch trang /quet-ma (có bộ quét mã) ở lần đầu nên chậm hơn mặc định 5 giây.
    await expect(page).toHaveURL(/\/quet-ma/, { timeout: 45_000 });
  });

  test('xong Chọn Chuẩn Xanh rồi lùi về: ô Chơi game xanh lên 1/3 ngay, không tải lại trang; ván của tuần ghi trên máy', async ({ page, api }, testInfo) => {
    mockGarden(api);
    mockMiniGames(api);
    mockMatcherOn(api);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/vuon-xanh');
    await expect(page.getByTestId('weekly-eco-play')).toContainText('0/3', { timeout: 30_000 });
    await page.evaluate(() => ((window as unknown as { __sameDoc: boolean }).__sameDoc = true));

    await page.getByRole('tab', { name: 'Sảnh Game' }).click();
    // `next dev` dịch trang Chọn Chuẩn Xanh ở lần đầu nên chậm hơn mặc định 5 giây.
    await page.getByTestId('mini-play-row-matcher').getByRole('link').click({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/vuon-xanh\/chon-chuan-xanh/, { timeout: 45_000 });
    await playMatcher(page, ['kitchen', 'machine', 'large']);
    expect(api.callsTo('POST', '/game/matcher/result')).toHaveLength(1);

    await page.goBack();
    await expect(page).toHaveURL(/\/vuon-xanh(\?|$)/);
    await page.getByRole('tab', { name: 'Chăm vườn' }).click();
    await expect(page.getByTestId('weekly-eco-play')).toContainText('1/3', { timeout: 15_000 });
    expect(await page.evaluate(() => (window as unknown as { __sameDoc?: boolean }).__sameDoc === true), 'không tải lại trang').toBe(true);
    const stored = await page.evaluate((key) => window.localStorage.getItem(key), WEEKLY_ECO_STORAGE_KEY);
    expect(JSON.parse(stored ?? '{}')).toEqual({ [vnDayKey(NOW)]: 1 });
    await page.getByTestId('weekly-eco').screenshot({ path: testInfo.outputPath('weekly-eco-web-after-matcher-375.png') });
  });

  test('tài khoản Email, cờ tắt (mặc định, Zalo chưa duyệt): ẩn ô Chơi game xanh, không link "Xác minh bằng Zalo"; hai ô còn lại >= 44px, không tràn ngang', async ({ page, api }, testInfo) => {
    mockGarden(api, NO_CLAIMS, EMAIL_USER);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/vuon-xanh');
    await expect(page.getByRole('group', { name: 'Nhiệm vụ tuần này, đã xong 0 trên 2' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('weekly-eco-play')).toHaveCount(0);
    await expect(page.getByTestId('weekly-eco').locator('a[href*="xac-minh-zalo"]')).toHaveCount(0);
    for (const id of ['scan', 'care']) {
      const box = await page.getByTestId(`weekly-eco-${id}`).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByTestId('weekly-eco').screenshot({ path: testInfo.outputPath('weekly-eco-web-email-flag-off-375.png') });
  });

  test('tài khoản Email chưa có SĐT, cờ bật: ô Chơi game xanh mời "Xác minh SĐT để nhận quà" (link ô xác minh ở hồ sơ, >= 44px), ván trên máy không tính, ván Chọn Chuẩn Xanh không ghi', async ({ page, api }, testInfo) => {
    mockGarden(api, NO_CLAIMS, EMAIL_USER, { zaloLinkPublic: true });
    mockMiniGames(api);
    mockMatcherOn(api);
    await page.addInitScript(
      ({ runsKey, today }) => {
        if (!sessionStorage.getItem('e2e-seeded')) {
          window.localStorage.setItem(runsKey, JSON.stringify({ [today]: 3 }));
          sessionStorage.setItem('e2e-seeded', '1');
        }
      },
      { runsKey: WEEKLY_ECO_STORAGE_KEY, today: vnDayKey(NOW) },
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/vuon-xanh');

    const play = page.getByTestId('weekly-eco-play');
    await expect(play).toContainText('Xác minh SĐT để nhận quà', { timeout: 30_000 });
    await expect(play).toHaveAttribute('data-needs-phone', 'true');
    await expect(play).toHaveAttribute('data-done', 'false');
    await expect(play).toHaveAttribute('href', '/tai-khoan/ho-so#xac-minh-zalo');
    await expect(play).not.toContainText('3/3');
    await expect(page.getByRole('group', { name: 'Nhiệm vụ tuần này, đã xong 0 trên 3' })).toBeVisible();
    const box = await play.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByTestId('weekly-eco').screenshot({ path: testInfo.outputPath('weekly-eco-web-email-375.png') });

    await page.evaluate((key) => window.localStorage.removeItem(key), WEEKLY_ECO_STORAGE_KEY);
    await page.getByRole('tab', { name: 'Sảnh Game' }).click();
    await page.getByTestId('mini-play-row-matcher').getByRole('link').click({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/vuon-xanh\/chon-chuan-xanh/, { timeout: 45_000 });
    await playMatcher(page, ['kitchen', 'machine', 'large']);
    expect(api.callsTo('POST', '/game/matcher/result')).toHaveLength(1);
    expect(await page.evaluate((key) => window.localStorage.getItem(key), WEEKLY_ECO_STORAGE_KEY)).toBeNull();

    await page.goBack();
    await page.getByRole('tab', { name: 'Chăm vườn' }).click();
    await page.getByTestId('weekly-eco-play').click();
    // `next dev` dịch trang hồ sơ ở lần đầu nên chậm hơn mặc định 5 giây.
    await expect(page).toHaveURL(/\/tai-khoan\/ho-so/, { timeout: 45_000 });
  });

  test('xong cả ba: khối co về một dòng với huy hiệu Xanh Tuần, không còn ô nào', async ({ page, api }, testInfo) => {
    mockGarden(api, { data: [{ id: 'c1', kind: 'SCAN', createdAt: NOW.toISOString(), state: 'PENDING' }], meta: { page: 1, limit: 10, total: 1 }, searching: [] });
    await page.addInitScript(
      ({ runsKey, careKey, today, week }) => {
        window.localStorage.setItem(runsKey, JSON.stringify({ [today]: 3 }));
        window.localStorage.setItem(careKey, JSON.stringify({ week, best: 5 }));
      },
      { runsKey: WEEKLY_ECO_STORAGE_KEY, careKey: `${WEEKLY_CARE_STORAGE_KEY}.${USER.id}`, today: vnDayKey(NOW), week: vnWeekStartKey(NOW) },
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/vuon-xanh');

    await expect(page.getByTestId('weekly-eco-badge')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('weekly-eco')).toHaveAttribute('data-all-done', 'true');
    await expect(page.getByText('Huy hiệu Xanh Tuần')).toBeVisible();
    await expect(page.getByTestId('weekly-eco').getByRole('button')).toHaveCount(0);
    await page.getByTestId('weekly-eco').screenshot({ path: testInfo.outputPath('weekly-eco-web-done-375.png') });
  });
});
