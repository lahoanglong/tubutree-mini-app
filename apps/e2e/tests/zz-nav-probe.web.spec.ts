import { chromium, devices, test, webkit, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';

const WEB = `http://localhost:${process.env.E2E_WEB_PORT ?? '3112'}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const INIT = () => {
  const w = window as unknown as { __log: string[]; __hyd: number };
  w.__log = [];
  const at = () => Math.round(performance.now());
  const name = (t: EventTarget | null) => (t instanceof Element ? `${t.tagName.toLowerCase()}#${t.id}${t.getAttribute('role') === 'combobox' ? '(that)' : ''}` : '?');
  for (const k of ['focusin', 'focusout', 'keydown', 'click', 'submit']) document.addEventListener(k, (e) => w.__log.push(`${at()} ${k} ${name(e.target)}`), true);
  const iv = setInterval(() => {
    if (document.body?.dataset.hydrated !== 'true') return;
    clearInterval(iv);
    w.__hyd = at();
    w.__log.push(`${at()} HYDRATED`);
  }, 1);
};

const EARLY_PUSH = () => {
  const w = window as unknown as { __log: string[]; next?: { router?: { push(h: string): void } } };
  const ch = new MessageChannel();
  ch.port1.onmessage = () => {
    try {
      if (!w.next?.router) throw new Error('chưa có router');
      w.next.router.push('/cong-dong');
      w.__log.push(`${Math.round(performance.now())} PUSH-SOM hydrated=${document.body.dataset.hydrated ?? 'no'}`);
    } catch {
      ch.port2.postMessage(0);
    }
  };
  ch.port2.postMessage(0);
};

const AFTER_PUSH = () => {
  const w = window as unknown as { __log: string[]; next?: { router?: { push(h: string): void } } };
  const mo = new MutationObserver(() => {
    if (document.body?.dataset.hydrated !== 'true') return;
    mo.disconnect();
    w.next!.router!.push('/cong-dong');
    w.__log.push(`${Math.round(performance.now())} PUSH-SAU-COMMIT`);
  });
  mo.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-hydrated'] });
};

async function open(b: Browser, o: BrowserContextOptions, cpu: number, js: number, init?: () => void): Promise<Page> {
  const ctx = await b.newContext(o);
  const page = await ctx.newPage();
  await page.addInitScript(INIT);
  if (init) await page.addInitScript(init);
  await page.route(
    (u) => u.hostname !== 'localhost',
    (r) => r.abort(),
  );
  if (js)
    await page.route(/\/_next\/static\/chunks\//, async (r) => {
      await wait(js);
      await r.continue().catch(() => undefined);
    });
  if (cpu > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: cpu });
  return page;
}

const read = (page: Page) =>
  page
    .evaluate(() => ({
      path: location.pathname + location.search,
      value: (document.getElementById('site-search-q') as HTMLInputElement | null)?.value,
      active: document.activeElement?.tagName,
      log: (window as unknown as { __log?: string[] }).__log ?? [],
    }))
    .catch(() => null);

async function until(page: Page, re: RegExp, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (re.test(page.url())) return true;
    await wait(50);
  }
  return false;
}

test('dò điều hướng từ Trang chủ', async ({ baseURL }, ti) => {
  test.setTimeout(38 * 60_000);
  test.skip(ti.project.name !== 'Web Customer' || !baseURL);
  for (const [bn, type] of [
    ['chromium', chromium],
    ['webkit', webkit],
  ] as const) {
    const b = await type.launch();
    const cpu = bn === 'chromium' ? 4 : 1;
    const desktop: BrowserContextOptions = { viewport: { width: 1280, height: 720 }, baseURL: WEB };
    const { defaultBrowserType: _skip, ...device } = devices[bn === 'chromium' ? 'Pixel 5' : 'iPhone 12'];
    const phone: BrowserContextOptions = { ...device, baseURL: WEB };

    for (const [mode, init] of [
      ['push-som', EARLY_PUSH],
      ['push-sau-commit', AFTER_PUSH],
    ] as const) {
      let lost = 0;
      let sample = '';
      for (let i = 0; i < 12; i++) {
        const page = await open(b, phone, cpu, 150, init);
        await page.goto('/', { waitUntil: 'commit' });
        if (!(await until(page, /\/cong-dong$/, 7000))) {
          lost++;
          sample ||= JSON.stringify(await read(page));
        }
        await page.context().close();
      }
      console.log(`KQ ${bn} ${mode}: kẹt ${lost}/12 ${sample.slice(0, 700)}`);
    }

    const base = await open(b, desktop, cpu, 150);
    await base.goto('/', { waitUntil: 'commit' });
    await base.waitForSelector('body[data-hydrated="true"]', { state: 'attached' });
    await wait(50);
    const hyd = await base.evaluate(() => (window as unknown as { __hyd: number }).__hyd);
    await base.context().close();
    console.log(`KQ ${bn} hydrate khoảng ${hyd} ms`);

    for (const kind of ['tim', 'tab'] as const) {
      const buckets: Record<string, number> = {};
      const samples: string[] = [];
      for (let i = 0; i < 40; i++) {
        const t = Math.max(120, hyd - 500 + i * 25);
        const page = await open(b, kind === 'tim' ? desktop : phone, cpu, 150);
        await page.goto('/', { waitUntil: 'commit' });
        const target = kind === 'tim' ? page.locator('#site-search-q').first() : page.locator('[data-bottom-nav] a').nth(1);
        const box = await target.boundingBox({ timeout: 10_000 });
        const href = kind === 'tab' ? await target.getAttribute('href') : '';
        const now = await page.evaluate(() => performance.now()).catch(() => 0);
        await wait(Math.max(0, t - now));
        await page.mouse.click(box!.x + (kind === 'tim' ? 60 : box!.width / 2), box!.y + box!.height / 2);
        if (kind === 'tim') {
          await page.keyboard.type('xanh', { delay: 15 });
          await page.keyboard.press('Enter');
        }
        const ok = await until(page, kind === 'tim' ? /\/san-pham\?q=xanh$/ : new RegExp(`${href}$`), 6000);
        const r = await read(page);
        const key = ok ? 'dung' : `SAI url=${page.url().replace(WEB, '')} o="${r?.value}"`;
        buckets[key] = (buckets[key] ?? 0) + 1;
        if (!ok && samples.length < 3) samples.push(`t=${t} ${JSON.stringify(r).slice(0, 900)}`);
        await page.context().close();
      }
      console.log(`KQ ${bn} ${kind}: ${JSON.stringify(buckets)}`);
      samples.forEach((s) => console.log(`KQ   ${s}`));
    }
    await b.close();
  }
});
