import { mkdirSync } from 'node:fs';
import { test } from './support/mock-api';
import { mockBuyer, seedSession } from './support/a11y-buyer';
import { mockWheel, wheelState } from './support/event-wheel-mocks';

test('ZZANH quay het luot', async ({ page, api }) => {
  const w = Number(process.env.SHOT_W ?? 390);
  await page.setViewportSize({ width: w, height: w < 600 ? 844 : 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  api.allowUnmocked();
  await seedSession(page);
  mockBuyer(api);
  const state = wheelState(0, 3);
  state.event.endsAt = '2027-02-01T00:00:00Z';
  Object.assign(state.event, { welcomeTickets: 3 });
  for (const g of state.me.groups) for (const m of g.items) m.kind = 'done';
  mockWheel(api);
  // Cùng đường dẫn thì mock khai sau thắng.
  api.post('/event-wheel/events/christmas-2026/enter', state);
  test.setTimeout(120_000);
  await page.goto('/quay-qua');
  const line = page.getByText(/Bạn đã dùng hết/).first();
  await line.waitFor({ timeout: 60_000 }).catch(async (e) => {
    console.log(`ZZCHU ${(await page.locator('main').innerText()).replace(/\n/g, ' | ')}`);
    throw e;
  });
  await line.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(800);
  mkdirSync(process.env.VISUAL_DIR!, { recursive: true });
  await page.screenshot({ path: `${process.env.VISUAL_DIR}/quay-het-${w}.jpg`, type: 'jpeg', quality: 70, scale: 'css' });
});
