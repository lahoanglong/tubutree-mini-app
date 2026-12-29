import { test } from './support/mock-api';
import { ANH_ENTRIES, chup, chupTheLe, installVisualMode } from './support/anh-mc';
import { mockTourWorld, tourUser } from './support/tour-world';

for (const width of [390, 1280]) {
  for (const entry of ANH_ENTRIES) {
    test(`ảnh ${entry.key} ${width}`, async ({ page, api }) => {
      await installVisualMode(page);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
      mockTourWorld(api, tourUser(entry.role));
      entry.setup?.(api);
      await page.goto(entry.web);
      const ten = entry.key === '/recycle' ? 'doi-rac' : 'mua-chung';
      await chup(page, `web-${ten}@${width}`);
      if (entry.key === '/recycle') await chupTheLe(page, `web-the-le@${width}`, width);
    });
  }
}
