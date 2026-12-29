import { expect, test, mockSession } from './support/mock-api';
import { ANH_ENTRIES, chup, chupTheLe, installVisualMode } from './support/anh-mc';
import { mockTourWorld, tourUser } from './support/tour-world';

for (const entry of ANH_ENTRIES) {
  test(`ảnh ${entry.key}`, async ({ page, api }) => {
    await installVisualMode(page);
    const user = tourUser(entry.role);
    mockSession(api, user);
    mockTourWorld(api, user);
    entry.setup?.(api);
    await page.goto(entry.miniapp);
    await expect
      .poll(() => api.callsTo('POST', '/auth/guest').length + api.callsTo('POST', '/auth/zalo-mini-app').length + api.callsTo('POST', '/auth/refresh').length, { timeout: 8000 })
      .toBeGreaterThan(0)
      .catch(() => {});
    await chup(page, `miniapp-${entry.key.slice(1)}@390`);
    if (entry.key === '/recycle') {
      await page.setViewportSize({ width: 390, height: 1100 });
      await chup(page, 'miniapp-recycle-cao@390');
      await chupTheLe(page, 'miniapp-the-le@390', 390);
    }
  });
}
