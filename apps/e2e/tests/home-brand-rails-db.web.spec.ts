import { readFileSync } from 'fs';
import path from 'path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { seedDatabaseUrl } from './support/a11y-db';
import { observeCls, readClsTotal } from './support/cls-observer';
import { NOISE, solidPng } from './support/noise-png';
import { removeFlashPdp, seedFlashPdp } from './support/pdp-flash-db';
import { writableTempDb } from './support/waste-db';

/**
 * Trang chủ web với dữ liệu như PROD: thương hiệu có trang công khai, món có ảnh, một đợt Giờ vàng đang chạy và banner vòng quay. Trình duyệt và máy chủ web cùng gọi
 * API thật (không mock) nên hai bên thấy cùng dữ liệu. Chỉ ghi DB tạm (writableTempDb), trả lại sau tệp; thuộc project "Web Customer Rails DB", chạy sau
 * lcp-priority-db.web.spec.ts vì hai tệp cùng gán tạm ảnh sản phẩm.
 */
test.describe.configure({ mode: 'serial' });

const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const THUMB = 'https://content.pancake.vn/2-26/home-rails-db.jpg';
const WHEEL_PATH = '/quay-qua';
const WHEEL_EVENT = 'e2e-home-rails';
const WHEEL_FLAG = 'event_wheel.enabled';
const BRANDS = [
  { slug: 'fuwa3e', name: 'Fuwa3e' },
  { slug: 'sokfarm', name: 'Sokfarm' },
  { slug: 'bhnong', name: 'BH.Nong' },
  { slug: 'p-lang', name: 'Pơ Lang' },
  { slug: 'hector', name: 'Hector' },
  { slug: 'visante', name: 'Visante' },
  { slug: 'le-plateau-coffee', name: 'Le Plateau Coffee' },
] as const;
const FIRST_BRAND = BRANDS[0].slug;
const HOUR = 3_600_000;

// Cùng trần với home-slim-cls.web.spec.ts.
const DOM_MAX = 1199;
const HEIGHT_MAX_VIEWPORTS = 4.5;
const CLS_MAX = 0.1;
/** API giữ danh sách thương hiệu và cấu hình 60 giây trong tiến trình. */
const API_CACHE_WAIT_MS = 90_000;
/** Lệch cho phép giữa khung giữ chỗ và dải thật (làm tròn ảnh vuông theo bề rộng ô). */
const SLOT_TOLERANCE = 4;

type Prisma = any;

async function withPrisma<T>(fn: (prisma: Prisma) => Promise<T>): Promise<T> {
  const { PrismaClient } = require(path.resolve(__dirname, '../../api/node_modules/@prisma/client')) as { PrismaClient: new (o: unknown) => Prisma };
  const prisma = new PrismaClient({ datasources: { db: { url: seedDatabaseUrl() } } });
  try {
    return await fn(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

/** Dựng lại Trang chủ ISR theo yêu cầu (khoá xem trước của bản build), bỏ qua cả bộ nhớ đệm fetch của Next. */
async function regenerateHome(request: APIRequestContext): Promise<string> {
  const manifest = JSON.parse(readFileSync(path.resolve(__dirname, '../../web/.next/prerender-manifest.json'), 'utf8')) as { preview?: { previewModeId?: string } };
  const id = manifest.preview?.previewModeId;
  if (!id) throw new Error('prerender-manifest.json không có preview.previewModeId');
  const res = await request.get('/', { headers: { 'x-prerender-revalidate': id } });
  expect(res.status(), 'dựng lại Trang chủ').toBe(200);
  return res.text();
}

interface Undo {
  saleId: string | null;
  brands: { slug: string; created: boolean; isPublished: boolean }[];
  flag: { value: unknown } | null;
}
let undo: Undo | null = null;
let html = '';

test.beforeAll(async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Rails DB', 'ca ghi DB chỉ chạy ở project Web Customer Rails DB, sau các project web khách');
  test.skip(!writableTempDb(seedDatabaseUrl()), 'DB không phải DB tạm');
  test.setTimeout(240_000);
  const now = Date.now();
  const state: Undo = { saleId: null, brands: [], flag: null };
  undo = state;
  await withPrisma(async (db) => {
    await db.product.updateMany({ where: { thumbnail: null }, data: { thumbnail: THUMB } });
    for (const b of BRANDS) {
      const old = await db.brand.findFirst({ where: { OR: [{ slug: b.slug }, { name: b.name }] }, select: { slug: true, isPublished: true } });
      state.brands.push({ slug: old?.slug ?? b.slug, created: !old, isPublished: old?.isPublished ?? false });
      if (old) await db.brand.update({ where: { slug: old.slug }, data: { isPublished: true } });
      else await db.brand.create({ data: { ...b, isPublished: true } });
    }
    state.flag = await db.systemConfig.findUnique({ where: { key: WHEEL_FLAG }, select: { value: true } });
    await db.systemConfig.upsert({ where: { key: WHEEL_FLAG }, update: { value: true }, create: { key: WHEEL_FLAG, value: true, category: 'event_wheel' } });
    const range = { startsAt: new Date(now - HOUR), endsAt: new Date(now + 48 * HOUR), isActive: true };
    await db.seasonalEvent.upsert({ where: { slug: WHEEL_EVENT }, update: range, create: { slug: WHEEL_EVENT, title: 'Vòng quay E2E', themeKey: 'christmas', ...range } });
    const banner = {
      title: 'Vòng quay E2E', placement: 'HOME_TOP', image: `data:image/png;base64,${solidPng(150, 60, [120, 30, 30]).toString('base64')}`, linkType: 'URL_INTERNAL', linkValue: WHEEL_PATH,
      startAt: new Date(now - HOUR), endAt: new Date(now + 48 * HOUR), isActive: true,
    };
    await db.campaign.upsert({ where: { slug: WHEEL_EVENT }, update: banner, create: { slug: WHEEL_EVENT, ...banner } });
  });
  state.saleId = (await seedFlashPdp(request))?.saleId ?? null;
  expect(state.saleId, 'gieo được đợt Giờ vàng').not.toBeNull();
  await expect
    .poll(async () => ((await (await request.get(`${API}/brands`)).json()) as { slug: string | null }[]).filter((b) => BRANDS.some((x) => x.slug === b.slug)).length, { timeout: API_CACHE_WAIT_MS, intervals: [3_000] })
    .toBe(BRANDS.length);
  await expect
    .poll(async () => ((await (await request.get(`${API}/campaigns?placement=HOME_TOP`)).json()) as { linkValue: string | null }[]).some((c) => c.linkValue === WHEEL_PATH), { timeout: API_CACHE_WAIT_MS, intervals: [3_000] })
    .toBe(true);
  // Danh sách từng thương hiệu cũng nằm trong bộ nhớ đệm của API: dựng `/` khi API còn trả món chưa có ảnh thì thương hiệu đó mất dải.
  for (const b of BRANDS) {
    const list = `${API}/products?brand=${encodeURIComponent(b.name)}&sort=best_seller&inStock=true&limit=12`;
    await expect
      .poll(async () => ((await (await request.get(list)).json()) as { data: { thumbnail: string | null }[] }).data.some((p) => p.thumbnail), { message: `API có món kèm ảnh của ${b.name}`, timeout: API_CACHE_WAIT_MS, intervals: [1_000] })
      .toBe(true);
  }
  html = await regenerateHome(request);
});

test.afterAll(async ({ request }) => {
  const state = undo;
  if (!state) return;
  test.setTimeout(120_000);
  if (state.saleId) await removeFlashPdp(state.saleId);
  await withPrisma(async (db) => {
    await db.campaign.deleteMany({ where: { slug: WHEEL_EVENT } });
    await db.seasonalEvent.deleteMany({ where: { slug: WHEEL_EVENT } });
    if (state.flag) await db.systemConfig.update({ where: { key: WHEEL_FLAG }, data: { value: state.flag.value } });
    else await db.systemConfig.deleteMany({ where: { key: WHEEL_FLAG } });
    for (const b of state.brands) {
      if (b.created) await db.brand.deleteMany({ where: { slug: b.slug } });
      else await db.brand.update({ where: { slug: b.slug }, data: { isPublished: b.isPublished } });
    }
    await db.product.updateMany({ where: { thumbnail: THUMB }, data: { thumbnail: null } });
  });
  // Bộ nhớ đệm 60 giây của API còn giữ thương hiệu vừa gỡ: đợi hết rồi mới dựng lại `/`, để bản ISR không giữ dải của tệp này cho spec sau.
  const gone = state.brands.filter((b) => !b.isPublished).map((b) => b.slug);
  await expect
    .poll(async () => ((await (await request.get(`${API}/brands`)).json()) as { slug: string | null }[]).some((b) => b.slug !== null && gone.includes(b.slug)), { timeout: API_CACHE_WAIT_MS, intervals: [3_000] })
    .toBe(false);
  await regenerateHome(request);
});

const blockTop = (page: Page, name: string) => page.locator(`[data-home-block="${name}"]`).first().evaluate((el) => el.getBoundingClientRect().top + window.scrollY);

test('HTML máy chủ có Giá sốc, vòng quay rồi dải thương hiệu đầu; các dải sau chưa có', () => {
  const at = (needle: string) => html.indexOf(needle);
  expect(at('data-home-block="flash"')).toBeGreaterThan(-1);
  expect(at('data-home-block="wheel"')).toBeGreaterThan(at('data-home-block="flash"'));
  expect(at(`data-brand="${FIRST_BRAND}"`)).toBeGreaterThan(at('data-home-block="wheel"'));
  expect(html.match(/data-brand="/g) ?? []).toHaveLength(1);
  expect((html.match(/<img\b[^>]*\bfetchpriority="high"/gi) ?? []).length, 'ảnh ưu tiên trong HTML').toBeLessThanOrEqual(3);
});

test('Trang chủ mở lại bằng Back trong app, 375px: dải ngoài màn hình không được vẽ, cuộn tới thì hiện đủ, chỗ đã vuốt ngang còn nguyên', async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ baseURL, viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    await page.route((url) => url.pathname === '/api/img' || url.pathname.startsWith('/api/public-image/'), (r) => r.fulfill({ status: 200, contentType: 'image/png', body: NOISE }));
    await page.goto('/');
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await page.evaluate(() => ((window as unknown as { __doc?: number }).__doc = 1));
    // Thanh đáy đổi tab bằng `replace` nên Back không về Trang chủ; mở một món mới thêm mục lịch sử.
    await page.locator('[data-home-block="flash"] a[href^="/san-pham/"]').first().click();
    await page.waitForURL(/\/san-pham\//);
    await page.goBack();
    await page.waitForURL((u) => u.pathname === '/');
    expect(await page.evaluate(() => (window as unknown as { __doc?: number }).__doc), 'Back trong cùng tài liệu').toBe(1);

    const rails = page.locator('[data-testid="home-brand-rail"]');
    await expect(rails).toHaveCount(BRANDS.length, { timeout: 15_000 });
    const drawn = (el: Element) => el.querySelector('ul')!.checkVisibility({ contentVisibilityAuto: true });
    const last = rails.last();
    await expect.poll(() => last.evaluate(drawn), { message: 'dải cuối ngoài màn hình không được vẽ' }).toBe(false);

    await last.scrollIntoViewIfNeeded();
    await expect.poll(() => last.evaluate(drawn), { message: 'cuộn tới thì dải cuối được vẽ' }).toBe(true);
    const box = await last.locator('.tubu-bleed-rail').evaluate((el) => {
      const hop = el.closest('.tubu-rail-offscreen')!.getBoundingClientRect();
      const hang = el.getBoundingClientRect();
      return { left: hang.left - hop.left, right: hop.right - hang.right, height: hop.height, page: document.documentElement.scrollWidth - window.innerWidth };
    });
    expect(box, 'hàng thẻ nằm trọn trong hộp nên không bị cắt, cao đúng số giữ chỗ, trang không tràn ngang').toEqual({ left: 0, right: 0, height: 254, page: 0 });
    const tap = await last.locator('a[aria-label^="Xem tất cả"]').evaluate((a) => {
      a.scrollIntoView({ block: 'center' });
      const r = a.getBoundingClientRect();
      let hit = 0;
      for (let y = Math.ceil(r.top); y < r.bottom; y += 1) if (a.contains(document.elementFromPoint(r.left + r.width / 2, y))) hit += 1;
      return hit;
    });
    expect(tap, 'vùng chạm thật của Xem tất cả (px)').toBeGreaterThanOrEqual(43);

    const row = rails.nth(1).locator('.tubu-bleed-rail');
    await row.scrollIntoViewIfNeeded();
    const room = await row.evaluate((el) => ((el.scrollLeft = 120), el.scrollLeft));
    expect(room, 'dải thứ hai đủ món để vuốt').toBeGreaterThan(0);
    await last.scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => last.evaluate(drawn)).toBe(false);
    await row.scrollIntoViewIfNeeded();
    expect(await row.evaluate((el) => el.scrollLeft), 'chỗ đã vuốt ngang').toBe(room);
  } finally {
    await context.close();
  }
});

for (const size of [{ width: 375, height: 812 }, { width: 768, height: 1024 }, { width: 1280, height: 800 }] as const) {
  test(`Trang chủ theo thương hiệu ${size.width}px: thứ tự, trần DOM, không nhảy trang khi cuộn hết`, async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const phone = size.width < 768;
    const context = await browser.newContext({ baseURL, viewport: size, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
    try {
      const page = await context.newPage();
      await page.route((url) => url.pathname === '/api/img' || url.pathname.startsWith('/api/public-image/'), (r) => r.fulfill({ status: 200, contentType: 'image/png', body: NOISE }));
      let jsBytes = 0;
      const cdp = await context.newCDPSession(page);
      const scripts = new Set<string>();
      await cdp.send('Network.enable');
      cdp.on('Network.responseReceived', (e) => void (e.type === 'Script' && scripts.add(e.requestId)));
      cdp.on('Network.loadingFinished', (e) => void (scripts.has(e.requestId) && (jsBytes += e.encodedDataLength)));
      await observeCls(page);
      await page.addInitScript(() => {
        const w = window as unknown as { __lcp?: string };
        new PerformanceObserver((l) => {
          for (const e of l.getEntries() as unknown as { startTime: number; element?: Element }[]) w.__lcp = `${Math.round(e.startTime)}ms ${e.element?.tagName ?? '?'} ${e.element?.closest('[data-home-block]')?.getAttribute('data-home-block') ?? ''}`;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
      });
      await page.goto('/');
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(1_500);

      const open = await page.evaluate(() => ({
        dom: document.getElementsByTagName('*').length,
        vh: Math.round((document.documentElement.scrollHeight / window.innerHeight) * 100) / 100,
        overflow: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        lcp: (window as unknown as { __lcp?: string }).__lcp ?? 'none',
      }));
      await testInfo.attach(`trang-chu-${size.width}-man-dau`, { body: await page.screenshot(), contentType: 'image/png' });
      const tops = { flash: await blockTop(page, 'flash'), wheel: await blockTop(page, 'wheel'), categories: await blockTop(page, 'categories'), rails: await blockTop(page, 'bestSellers') };
      const order = await page.locator('[data-home-block]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.homeBlock));
      const wheel = (await page.locator(`[data-home-block="wheel"] a[href="${WHEEL_PATH}"]`).first().boundingBox())!;
      const slots = await page.locator('[data-home-block="bestSellers"] [data-testid="home-defer"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetHeight).filter((h) => h > 0));
      const railHeight = await page.locator('[data-testid="home-brand-rail"]').first().evaluate((e) => (e as HTMLElement).offsetHeight);

      const seen = page.locator('[data-testid="home-brand-rail"] ul');
      for (let i = 0; i < 60 && (await seen.count()) < BRANDS.length; i += 1) {
        await page.mouse.wheel(0, 300);
        await page.waitForTimeout(200);
      }
      await page.waitForTimeout(500);
      const cls = await readClsTotal(page);
      const brands = await page.locator('[data-testid="home-brand-rail"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.brand));
      const line = `HOME_RAILS ${size.width}x${size.height} dom=${open.dom} height=${open.vh}vh lcp=${open.lcp} js=${Math.round(jsBytes / 1024)}KB cls=${cls.cls.toFixed(4)} wheelBottom=${Math.round(wheel.y + wheel.height)} rail=${railHeight} slots=${slots.join(',')} brands=${brands.join(',')}`;
      console.log(line);
      if (cls.sources.length) console.log(cls.sources.slice(0, 6).map((s) => `  shift ${s}`).join('\n'));
      testInfo.annotations.push({ type: 'HOME_RAILS', description: line });
      await page.evaluate(() => window.scrollTo(0, 0));
      await testInfo.attach(`trang-chu-${size.width}-ca-trang`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });

      expect(tops.flash, 'Giá sốc đứng trước vòng quay').toBeLessThan(tops.wheel);
      expect(order[order.indexOf('wheel') + 1], 'Danh mục là khối ngay sau vòng quay').toBe('categories');
      expect(wheel.y + wheel.height, 'Danh mục nằm dưới vòng quay').toBeLessThanOrEqual(tops.categories);
      expect(tops.categories, 'Danh mục đứng trước dải thương hiệu').toBeLessThan(tops.rails);
      expect(brands, 'đủ dải, đúng thứ tự').toEqual(BRANDS.map((b) => b.slug));
      expect(open.overflow, 'tràn ngang').toBe(0);
      expect(cls.cls, `CLS ${cls.sources.join(' ; ')}`).toBeLessThanOrEqual(CLS_MAX);
      expect(slots.length, 'có khung giữ chỗ cho dải sau').toBeGreaterThan(0);
      for (const h of slots) expect(Math.abs(h - railHeight), `khung giữ chỗ ${h}px, dải thật ${railHeight}px`).toBeLessThanOrEqual(SLOT_TOLERANCE);
      if (phone) {
        const navTop = await page.evaluate(() => Math.min(window.innerHeight, ...Array.from(document.querySelectorAll('nav')).filter((n) => getComputedStyle(n).position === 'fixed' && n.offsetHeight > 0).map((n) => n.getBoundingClientRect().top)));
        expect(wheel.y + wheel.height, 'lối vào vòng quay nằm trọn trong màn đầu').toBeLessThanOrEqual(navTop);
        expect(open.dom, 'số nút DOM').toBeLessThanOrEqual(DOM_MAX);
        expect(open.vh, 'chiều dài trang (khung nhìn)').toBeLessThanOrEqual(HEIGHT_MAX_VIEWPORTS);
      }
    } finally {
      await context.close();
    }
  });
}
