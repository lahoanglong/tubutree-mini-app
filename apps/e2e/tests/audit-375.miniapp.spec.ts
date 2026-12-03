import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect, mockSession } from './support/mock-api';
import { mockExternalPoints } from './support/external-points-mocks';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';
import { settle } from './support/visual';
import { pathnameOf } from './support/touch-audit';
import { probeTapTargets } from './support/touch-probe';
import { AUDIT375_HEIGHT, AUDIT375_WIDTH, audit375 } from './support/audit-375';

/**
 * Rà 375px mọi màn của Mini App (tubu-w114): tràn ngang, chữ bị cắt, chữ nhỏ, vùng chạm < 44px. CHỈ chạy khi đặt `AUDIT375_OUT=<thư mục>`
 * (ghi JSON + ảnh từng màn để so trước/sau); mặc định bỏ qua nên không vào CI. Cùng thế giới giả với bản tham quan và kiểm toán vùng chạm 360px.
 */
const OUT = process.env.AUDIT375_OUT;
test.skip(!OUT, 'đặt AUDIT375_OUT=<thư mục> để chạy rà 375px');
test.use({ viewport: { width: AUDIT375_WIDTH, height: AUDIT375_HEIGHT }, deviceScaleFactor: 2 });

const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'home';

for (const entry of tourEntries()) {
  test(`Mini 375px ${entry.name} (${entry.miniapp})`, async ({ page, api }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const user = tourUser(entry.role);
    mockSession(api, user);
    mockTourWorld(api, user);
    entry.setup?.(api);
    if (entry.key === '/points/scan') mockExternalPoints(api);
    api.allowUnmocked('POST /cart/coupon', 'GET /auth/me', 'GET /game/album');
    await page.goto(entry.miniapp);
    await expect
      .poll(() => api.callsTo('POST', '/auth/guest').length + api.callsTo('POST', '/auth/zalo-mini-app').length + api.callsTo('POST', '/auth/refresh').length, { timeout: 8000 })
      .toBeGreaterThan(0);
    await settle(page);
    const landed = pathnameOf(page.url());
    const layout = await audit375(page);
    const taps = await probeTapTargets(page);
    const name = slug(entry.key);
    mkdirSync(OUT!, { recursive: true });
    writeFileSync(path.join(OUT!, `miniapp-${name}.json`), JSON.stringify({ screen: entry.name, route: entry.miniapp, landed, ...layout, tapUnder44: taps }, null, 2));
    await page.screenshot({ path: path.join(OUT!, `miniapp-${name}.png`) });
  });
}
