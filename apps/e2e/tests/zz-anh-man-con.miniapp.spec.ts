import { expect, test, mockSession } from './support/mock-api';
import { ANH_ENTRIES, chup, installVisualMode, themTheLe } from './support/anh-man-con';
import { mockTourWorld, tourUser } from './support/tour-world';

for (const entry of ANH_ENTRIES) {
  test(`ảnh ${entry.key}`, async ({ page, api }) => {
    await installVisualMode(page);
    const user = tourUser(entry.role);
    mockSession(api, user);
    mockTourWorld(api, user);
    entry.setup?.(api);
    themTheLe(api);
    await page.goto(entry.miniapp);
    await expect
      .poll(() => api.callsTo('POST', '/auth/guest').length + api.callsTo('POST', '/auth/zalo-mini-app').length + api.callsTo('POST', '/auth/refresh').length, { timeout: 8000 })
      .toBeGreaterThan(0)
      .catch(() => {});
    await chup(page, 'miniapp', entry.key, 390);
  });
}
