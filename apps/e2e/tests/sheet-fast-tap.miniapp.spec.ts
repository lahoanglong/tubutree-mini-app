import { test, expect, makeUser, mockSession, reply, type MockApi } from './support/mock-api';

const GARDEN = {
  plots: [{ id: 'plot-home', slot: 1, isHome: true, treeType: 'Cây Sưa Đỏ', speciesId: null, progress: 40, target: 100, treeStage: 2, treesPlanted: 3, treeHealth: 'HEALTHY' }],
  maxPlots: 4, nextUnlock: { slot: 3, seedCost: 500 },
};
const REFUSED = 'Không đủ Điểm Xanh để góp cây.';

function mockGarden(api: MockApi) {
  mockSession(api, makeUser({ id: 'user-game', fullName: 'Người chơi E2E', pointsBalance: 900 }));
  api.get('/game/profile', {
    totalSeeds: 340, streakDays: 5, treeStage: 2, treeHealth: 'HEALTHY', streakFreezes: 1, lastDewAt: null, lastCheckInAt: null,
    ecoImpact: { progress: 40, target: 100, treeType: 'Cây Sưa Đỏ', treesPlanted: 3 }, treePointsPrice: 300, spinCostPoints: 10,
  });
  for (const p of ['/game/quiz/today', '/game/leaderboard', '/game/missions', '/game/collection', '/game/season/leaderboard', '/game/friends']) api.get(p, []);
  api.get('/game/forest', { count: 0, plantedCount: 0, trees: [] });
  api.get('/game/community', { goal: null, myDrops: 0, pct: 0 });
  api.get('/game/season', null);
  api.get('/game/garden', GARDEN);
  api.get('/me/loyalty', { pointsBalance: 900, redeemablePoints: 900, redeemableTotal: 900, tier: null, nextTier: null, tiers: [] });
  api.allowUnmocked('GET /game/season-pass', 'POST /events');
  api.post('/game/tree/buy', () => reply(400, { message: REFUSED }));
}

// Khung bọc tấm trượt bị trình duyệt cuộn theo phần tử được focus lúc tấm còn nằm dưới đáy; WebKit nhả vị trí cuộn đó giữa cú chạm nên tấm nhảy lên.
for (const hold of [40, 80, 120]) {
  test(`bấm nút ngay khi tấm trượt vừa mở, giữ ${hold} ms: nhận cú bấm, tấm không nhảy và không tự đóng`, async ({ page, api }) => {
    mockGarden(api);
    await page.addInitScript(() => {
      const w = window as unknown as { __maxScroll: number };
      w.__maxScroll = 0;
      const tick = () => {
        w.__maxScroll = Math.max(w.__maxScroll, document.querySelector('.zaui-sheet-wrapper')?.scrollTop ?? 0);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.goto('/game');
    await page.getByRole('tab', { name: 'Khu vườn' }).click({ timeout: 30_000 });
    await page.getByRole('button', { name: /Góp quỹ trồng cây \(/ }).click();
    await page.getByRole('button', { name: 'Xác nhận' }).click({ delay: hold });

    await expect(page.getByText(REFUSED)).toBeVisible();
    expect(api.callsTo('POST', '/game/tree/buy')).toHaveLength(1);
    expect(await page.evaluate(() => (window as unknown as { __maxScroll: number }).__maxScroll)).toBe(0);
  });
}

// `locator.click()` chờ nút đứng yên; ca này bấm thẳng theo toạ độ ngay khi tấm hiện, như khách đã quen tay.
test('bấm theo toạ độ ngay khi tấm hiện: nút nhận cú bấm, gửi đúng một lần', async ({ page, api }) => {
  mockGarden(api);
  await page.goto('/game');
  await page.getByRole('tab', { name: 'Khu vườn' }).click({ timeout: 30_000 });
  const opener = page.getByRole('button', { name: /Góp quỹ trồng cây \(/ });
  const dialog = page.getByRole('dialog', { name: 'Góp quỹ trồng cây?' });
  const confirm = page.getByRole('button', { name: 'Xác nhận' });
  await opener.click();
  await confirm.click({ trial: true });
  const rest = (await confirm.boundingBox())!;
  await dialog.getByRole('button', { name: 'Đóng' }).click();
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(400);

  await opener.click();
  await page.mouse.move(rest.x + rest.width / 2, rest.y + rest.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(40);
  await page.mouse.up();
  await expect(page.getByText(REFUSED)).toBeVisible();
  expect(api.callsTo('POST', '/game/tree/buy')).toHaveLength(1);
});

test('vuốt thanh kéo xuống vẫn đóng tấm', async ({ page, api }) => {
  mockGarden(api);
  await page.goto('/game');
  await page.getByRole('tab', { name: 'Khu vườn' }).click({ timeout: 30_000 });
  await page.getByRole('button', { name: /Góp quỹ trồng cây \(/ }).click();
  await page.getByRole('button', { name: 'Xác nhận' }).click({ trial: true });
  const bar = (await page.locator('.zaui-sheet-content-handler-wrapper').boundingBox())!;
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width / 2, bar.y + 180, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('dialog', { name: 'Góp quỹ trồng cây?' })).toHaveCount(0);
});

test('tấm đã đứng yên: chạm nền mờ vẫn đóng tấm', async ({ page, api }) => {
  mockGarden(api);
  await page.goto('/game');
  await page.getByRole('tab', { name: 'Khu vườn' }).click({ timeout: 30_000 });
  await page.getByRole('button', { name: /Góp quỹ trồng cây \(/ }).click();
  await expect(page.getByRole('button', { name: 'Xác nhận' })).toBeVisible();
  await page.waitForTimeout(600);
  await page.mouse.click(195, 60);
  await expect(page.getByRole('dialog', { name: 'Góp quỹ trồng cây?' })).toHaveCount(0);
  expect(api.callsTo('POST', '/game/tree/buy')).toHaveLength(0);
});
