import type { Page } from '@playwright/test';
import { test, expect } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';
import { mockMergedHome } from './support/home-merged';

const scroller = (page: Page) => page.locator('.zaui-page').first();
const top = (page: Page) => scroller(page).evaluate((el) => Math.round(el.scrollTop));

/** `late`: gỡ đệm nút lùi muộn; `burn`: luồng chính bận ngay sau khi gỡ đệm (khung hình kế tiếp tới trễ). Ghi giờ mọi lần scrollTop hoặc lớp đệm đổi. */
const CASES = [
  { late: 0, burn: 0 },
  { late: 0, burn: 40 },
  { late: 0, burn: 80 },
  { late: 0, burn: 160 },
  { late: 600, burn: 0 },
  { late: 1500, burn: 0 },
];
for (const c of CASES) {
  test(`probe2 late=${c.late} burn=${c.burn}`, async ({ page, api }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    mockDiscovery(api, { returning: true });
    mockMergedHome(api);
    await page.addInitScript(({ late, burn }) => {
      const CLASS = 'with-back-btn';
      const w = window as unknown as { __log: string[]; __t0: number };
      w.__log = [];
      w.__t0 = 0;
      const note = (s: string) => { if (w.__t0) w.__log.push(`+${Math.round(performance.now() - w.__t0)} ${s}`); };
      const { toggle, remove } = DOMTokenList.prototype;
      const drop = (list: DOMTokenList) => {
        const go = () => {
          if (!list.contains(CLASS)) return;
          remove.call(list, CLASS);
          note('gỡ đệm');
          const until = performance.now() + burn;
          while (performance.now() < until);
        };
        if (late > 0) setTimeout(go, late);
        else go();
      };
      DOMTokenList.prototype.toggle = function (token: string, force?: boolean) {
        if (token === CLASS && force === false && this.contains(CLASS)) { drop(this); return false; }
        return force === undefined ? toggle.call(this, token) : toggle.call(this, token, force);
      };
      DOMTokenList.prototype.remove = function (...tokens: string[]) {
        if (tokens.length === 1 && tokens[0] === CLASS && this.contains(CLASS)) drop(this);
        else remove.apply(this, tokens);
      };
      const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
      Object.defineProperty(Element.prototype, 'scrollTop', {
        configurable: true,
        get(this: Element) { return d.get!.call(this) as number; },
        set(this: Element, v: number) {
          d.set!.call(this, v);
          if (this.classList.contains('zaui-page')) note(`app đặt ${Math.round(v)}`);
        },
      });
      let last = '';
      const step = () => {
        const el = document.querySelector('.zaui-page');
        const s = `khung hình ${location.pathname} y=${el ? Math.round(d.get!.call(el) as number) : '-'} pad=${document.body?.classList.contains(CLASS)}`;
        if (s !== last) note(s);
        last = s;
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }, c);
    await page.goto('/');
    const region = page.getByRole('region', { name: 'Gợi ý cho bạn' });
    await expect(region).toBeVisible({ timeout: 20_000 });
    for (let i = 0; i < 12; i++) {
      await scroller(page).evaluate((el) => el.scrollBy(0, 700));
      await page.waitForTimeout(250);
    }
    await scroller(page).evaluate((el) => {
      el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * 0.65);
    });
    await page.waitForTimeout(500);
    const before = await top(page);
    const seen = (await region.boundingBox())!.y;
    const box = (await page.locator('[data-home-block="search"]').getByRole('button', { name: /^Giỏ hàng/ }).boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page).toHaveURL(/\/cart/, { timeout: 15_000 });
    await expect(page.locator('[data-home-block]')).toHaveCount(0, { timeout: 5_000 });
    const saved = await page.evaluate(() => sessionStorage.getItem('tubu_scroll:home'));
    await page.evaluate(() => { (window as unknown as { __t0: number }).__t0 = performance.now(); });
    await page.goBack();
    await expect(region).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(3000);
    const after = await top(page);
    const seenAfter = (await region.boundingBox())!.y;
    const log = await page.evaluate(() => (window as unknown as { __log: string[] }).__log);
    console.log(`PROBE2 late=${c.late} burn=${c.burn} neo=${await page.evaluate(() => CSS.supports('overflow-anchor', 'none'))} luu=${saved} px ${before}->${after} man-hinh ${Math.round(seenAfter - seen)}\n  ${log.join('\n  ')}`);
  });
}
