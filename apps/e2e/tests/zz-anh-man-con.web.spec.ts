import { test } from './support/mock-api';
import { ANH_ENTRIES, chup, installVisualMode, themTheLe } from './support/anh-man-con';
import { mockTourWorld, tourUser } from './support/tour-world';

for (const width of [390, 1440]) {
  for (const entry of ANH_ENTRIES) {
    test(`ảnh ${entry.key} ${width}`, async ({ page, api }) => {
      await installVisualMode(page);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
      mockTourWorld(api, tourUser(entry.role));
      entry.setup?.(api);
      themTheLe(api);
      await page.goto(entry.web);
      await chup(page, 'web', entry.key, width);
    });
  }
}
