import { test, expect, type MockApi } from './support/mock-api';
import { observeCls, readClsTotal } from './support/cls-observer';

const USER = {
  id: 'u-fcls', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
  pointsBalance: 1681, pointsConvertedBalance: 119, walletBalance: 0,
};
const CLS_MAX = 0.1;

const notif = (n: number) => ({ id: `n${n}`, templateCode: 'x', payload: {}, status: 'SENT', sentAt: new Date(Date.now() - n * 3_600_000).toISOString() });
const tiers = ['Mầm Xanh', 'Lộc Biếc', 'Cổ Thụ', 'Rừng Xanh'].map((name, i) => ({ id: `t${i + 1}`, name, minPoints: i * 200, minSpending: i * 4_000_000, multiplier: 1 + i * 0.1, perks: ['Quà sinh nhật', 'Freeship đơn từ 99k', 'Ưu tiên chăm sóc'] }));
const wasteMe = {
  programmeEnabled: true, eligibility: 'OK', blocked: false, shipLockedAt: null,
  laneFlags: { dropoff: true, mailin: true, pickup: false }, parcelLimits: { maxWeightKg: 10, maxEdgeCm: 60 },
  balance: { pointsBalance: 9000, pointsConvertedBalance: 5000, redeemablePoints: 14000 },
  monthUsage: { capMonthKey: '2026-10', pointsUsed: 0, pointsCap: 200000 }, impactGrams: 1940,
  thresholds: { mailinMinPoints: 15000, pickupMinPoints: 10000, maxOpenRequests: 3 },
  items: [{ id: 'item-carton', code: 'CARTON', name: 'Thùng carton', unitLabel: 'thùng', unitsPerPoint: 1, pointsPerGroup: 1000, dropsPerUnit: 0, dailyCapQty: 10, monthlyCapQty: 20, status: 'ACTIVE', prepInstructions: 'Gấp phẳng', imageUrl: null, gramsPerUnit: null, hazardous: false, sortOrder: 1, monthRemainingQty: 20, dayRemainingQty: 10 }],
  openRequests: [], deskPoints: [],
};

// Hai trang tài khoản giữ chỗ đủ (phông dự phòng chỉnh cỡ của tiêu đề, khối thân flow-root, dòng Vườn Xanh giữ chỗ) nên đo ra 0 trên Chromium
// macOS. Trần chặt hơn trần chung để bắt thoái lui: chỉ riêng tiêu đề đổi phông hay một dòng chèn muộn đã ra 0,016–0,08, dưới trần 0,1 mà vẫn
// nhảy thấy được.
const CLS_SETTLED_MAX = 0.03;

const PASSPORT = {
  firstOrderAt: '2026-06-30T18:00:00.000Z', plasticAvoidedGrams: 2410, refillPacks: 3, wasteReturned: { requests: 2, grams: 4500, unitsWithoutWeight: 0 },
  trees: { pledged: 1, planted: 1 }, co2Grams: null, monthly: [], stamps: [{ id: 'first_order', reached: true }],
};
const CHECK_IN = { checkedInToday: false, streakDays: 2, currentCycleDay: 3, todayPoints: 3, todayWater: 10, rewards: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, points: day, claimed: day < 3, isToday: day === 3 })) };
const after = (released: Promise<void>, ms: number, body: unknown) => async () => { await released; await new Promise((r) => setTimeout(r, ms)); return body; };

function mockLoyalty(api: MockApi) {
  api.get('/me/loyalty', {
    pointsBalance: 1681, pointsConvertedBalance: 119,
    tier: { id: 't1', name: 'Mầm Xanh', multiplier: 1, perks: ['Quà sinh nhật'] },
    nextTier: { id: 't2', name: 'Lộc Biếc', minPoints: 200, minSpending: 4_000_000, pointsToGo: 120, spendingToGo: 2_500_000 },
    tiers, spent12m: 1_500_000, tierPoints: 80, rates: { earnPct: 2, vndPerPoint: 50, vndPerPointRedeem: 1000, maxRedeemPct: 0.5 },
  });
  api.get('/waste/me', wasteMe);
  api.get('/waste/requests', []);
  api.get('/me/coupons', []);
  api.get('/me/points/transactions', []);
  api.get('/me/daily-check-in', CHECK_IN);
  api.get('/me/loyalty/member-card', { memberCode: 'TUBUAN123', name: 'An', phone: null, tierName: 'Mầm Xanh', tierMultiplier: 1, pointsBalance: 1681, posCreditEnabled: true });
}

/**
 * Điểm Xanh với các khối về SAU thẻ hạng: trạng thái điểm danh, hộ chiếu xanh (cờ bật) và /waste/me có điểm tạm tính về lần lượt sau
 * 0,4 / 0,7 / 1 giây. Ở 320px, mỗi khối chèn muộn đẩy trang: dòng hộ chiếu 80px, dòng "Điểm tạm tính" 22px, tiêu đề Vườn Xanh từ một dòng
 * "Vườn Xanh" sang hai dòng "Hôm nay bạn chưa điểm danh" 22px (CLS cỡ 0,047; chữ lớn 0,038) nếu trang không giữ chỗ.
 */
function mockLoyaltyLate(api: MockApi, released: Promise<void>) {
  mockLoyalty(api);
  api.get('/config/public', { freeshipThreshold: 500000, waste: { enabled: true, dropoff: true, mailin: true, pickup: false }, ecoPassportEnabled: true });
  api.get('/me/daily-check-in', after(released, 400, CHECK_IN));
  api.get('/me/eco-passport', after(released, 700, PASSPORT));
  api.get('/waste/me', after(released, 1000, { ...wasteMe, pendingPoints: 3000 }));
}

interface Route {
  name: string; fixme?: string; path: string; hold: string; max?: number;
  /** Nhãn in ở dòng `CLS` khi cùng một đường dẫn đo nhiều kiểu (khổ, cỡ chữ); bước footer-cls của pre-submit gom theo nhãn này. */
  label?: string; width?: number; fontScale?: 'large';
  mock: (api: MockApi, released: Promise<void>) => void;
}
const ROUTES: Route[] = [
  {
    name: 'thong-bao', path: '/tai-khoan/thong-bao', hold: '/me/notifications', max: CLS_SETTLED_MAX,
    mock: (api) => { api.get('/me/notifications', () => Array.from({ length: 12 }, (_, i) => notif(i))); },
  },
  {
    name: 'diem-xanh', path: '/tai-khoan/diem-xanh', hold: '/me/loyalty', max: CLS_SETTLED_MAX,
    mock: (api) => mockLoyalty(api),
  },
  {
    name: 'diem-xanh-muon-320', label: '/tai-khoan/diem-xanh@320-muon', path: '/tai-khoan/diem-xanh', hold: '/me/loyalty', max: CLS_SETTLED_MAX, width: 320,
    mock: mockLoyaltyLate,
  },
  {
    name: 'diem-xanh-muon-320-chu-lon', label: '/tai-khoan/diem-xanh@320-muon-chu-lon', path: '/tai-khoan/diem-xanh', hold: '/me/loyalty', max: CLS_SETTLED_MAX, width: 320, fontScale: 'large',
    mock: mockLoyaltyLate,
  },
  {
    name: 'doi-rac', path: '/doi-rac', hold: '/waste/me',
    mock: (api) => {
      api.get('/waste/me', wasteMe);
      api.get('/waste/requests', []);
      api.get('/me/loyalty/rewards', { pointsBalance: 9000, pointsConvertedBalance: 5000, lockedPoints: 0, redeemablePoints: 14000, giftClaimDays: 60, claimPoint: null, rewards: [] });
    },
  },
];

/** Web 375, khách đã đăng nhập, API chính của trang về muộn: chân trang gọn không được hiện dưới khung chờ rồi bị đẩy đi khi dữ liệu về (HIEUNANG-04). */
for (const r of ROUTES) {
  const label = r.label ?? r.path;
  test(`CLS ${label} ${r.width ?? 375}: khung chờ về muộn`, async ({ page, api }) => {
    test.fixme(!!r.fixme, r.fixme);
    await page.setViewportSize({ width: r.width ?? 375, height: 812 });
    // Cỡ chữ "Lớn" của Cài đặt (tubu_prefs, script ở <head> đặt html 112,5% trước khi vẽ).
    if (r.fontScale) await page.addInitScript((scale) => { try { localStorage.setItem('tubu_prefs', JSON.stringify({ fontScale: scale })); } catch { /* không có localStorage */ } }, r.fontScale);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    await page.context().addCookies([{ name: 'tubu_web_session', value: '1', domain: 'localhost', path: '/' }]);
    await page.addInitScript(() => {
      try { localStorage.setItem('tubu_web_session', '1'); } catch { /* không có localStorage */ }
      type Src = { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly };
      const w = window as unknown as { __cls: number; __clsSrc: string[] };
      w.__cls = 0;
      w.__clsSrc = [];
      const rect = (r: DOMRectReadOnly) => `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
      const name = (n: Node | null): string => {
        if (!n) return '?';
        const el = n instanceof Element ? n : n.parentElement;
        if (!el) return n.nodeName;
        const tag = el.tagName.toLowerCase();
        const id = el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? (typeof el.className === 'string' ? el.className.split(' ').slice(0, 3).join('.') : '');
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30);
        return `${n instanceof Element ? '' : '#text in '}${tag}[${id}] "${text}"`;
      };
      // Nguồn từng lần dịch chuyển (phần tử, khung trước → sau): biết phần tử nào nhảy ở lượt đo nào, không chỉ tổng.
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as unknown as { hadRecentInput: boolean; value: number; startTime: number; sources?: Src[] }[]) {
          if (e.hadRecentInput) continue;
          w.__cls += e.value;
          const sources = (e.sources ?? []).map((s) => `${name(s.node)} ${rect(s.previousRect)} -> ${rect(s.currentRect)}`).join(' | ');
          w.__clsSrc.push(`t=${Math.round(e.startTime)} v=${e.value.toFixed(4)} gutter=${window.innerWidth - document.documentElement.clientWidth} :: ${sources}`);
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });
    api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: USER }));
    api.get('/me', () => USER);
    api.get('/me/notifications/unread-count', { count: 0 });
    api.get('/me/subscriptions', []);
    api.get('/me/wishlist/ids', []);
    api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 350000, itemCount: 0 });
    api.get('/config/public', { freeshipThreshold: 500000, waste: { enabled: true, dropoff: true, mailin: true, pickup: false } });
    r.mock(api, hold);
    // Giữ lời gọi chính: đăng ký sau cùng để ghi đè mock cùng đường dẫn bằng bản chờ.
    const real = r;
    const cap: { fn?: () => unknown } = {};
    real.mock({ get: (p: string, h: unknown) => { if (p === real.hold) cap.fn = typeof h === 'function' ? (h as () => unknown) : () => h; } } as unknown as MockApi, hold);
    let held = false;
    api.get(r.hold, async () => { held = true; await hold; return cap.fn!(); });
    await page.goto(r.path);
    // Phiên đã xong (lời gọi chính đã bắt đầu) và khung chờ RIÊNG của trang đã hiện, không còn RouteSkeleton của bước khôi phục phiên.
    await expect.poll(() => held, { timeout: 20_000 }).toBe(true);
    await expect(page.locator('[aria-busy="true"]:not([role="status"])').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[role="status"][aria-busy="true"]')).toHaveCount(0);
    const footerHidden = await page.evaluate(() => { const f = document.querySelector('footer[data-compact-footer]'); return !f || getComputedStyle(f).display === 'none'; });
    const releasedAt = await page.evaluate(() => Math.round(performance.now()));
    release();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(800);
    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    const sources = await page.evaluate(() => (window as unknown as { __clsSrc: string[] }).__clsSrc);
    test.info().annotations.push({ type: 'CLS', description: `${cls.toFixed(4)} footerHiddenWhileLoading=${footerHidden}` });
    for (const s of sources) console.log(`CLS-SRC ${label} project=${test.info().project.name} released=${releasedAt} ${s}`);
    const fonts = await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => e.name.endsWith('.woff2')).map((e) => `${e.name.split('/').pop()}@${Math.round((e as PerformanceResourceTiming).responseEnd)}`).join(' '));
    console.log(`CLS-FONTS ${label} project=${test.info().project.name} ${fonts}`);
    // scripts/release/pre-submit-lib.mjs (bước footer-cls) đọc đúng dạng dòng này.
    console.log(`CLS ${label} = ${cls.toFixed(4)} footerHiddenWhileLoading=${footerHidden} project=${test.info().project.name} max=${r.max ?? CLS_MAX}`);
    expect(footerHidden).toBe(true);
    expect(cls).toBeLessThan(r.max ?? CLS_MAX);
  });
}

/**
 * Chuyển trang phía client sang /tai-khoan/thong-bao khi tệp JS của trang về chậm: khung chờ loading.tsx của Tài khoản phải có dải cỡ
 * PageHeader mang `data-page-bleed`. Thiếu dải thì `body.with-back-btn` bật đệm đỉnh 48px trong lúc chờ, cả #main-content tụt rồi nhảy lên khi
 * trang về (CLS 0,1182 = 2 × 0,0591). Trang dựng sẵn (tĩnh) nên prefetch đã có đủ RSC;
 * khung chờ chỉ hiện trong lúc tải tệp JS của trang, vì vậy giữ tệp đó tới sau cú bấm thì khung chờ luôn hiện. Bấm bằng script nên lần dịch
 * chuyển vẫn được tính (không có `hadRecentInput`).
 */
test('CLS /tai-khoan/thong-bao 375: chuyển trang client, tệp JS trang chậm', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.context().addCookies([{ name: 'tubu_web_session', value: '1', domain: 'localhost', path: '/' }]);
  await page.addInitScript(() => {
    try { localStorage.setItem('tubu_web_session', '1'); } catch { /* không có localStorage */ }
    const w = window as unknown as { __cls: number; __tops: number[] };
    w.__cls = 0;
    w.__tops = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { hadRecentInput: boolean; value: number }[]) if (!e.hadRecentInput) w.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
    const frame = () => {
      const m = document.getElementById('main-content');
      if (m) w.__tops.push(Math.round(m.getBoundingClientRect().top + window.scrollY));
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: USER }));
  api.get('/me', () => USER);
  api.get('/me/notifications/unread-count', { count: 0 });
  api.get('/me/subscriptions', []);
  api.get('/me/wishlist/ids', []);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 350000, itemCount: 0 });
  api.get('/config/public', { freeshipThreshold: 500000, waste: { enabled: true, dropoff: true, mailin: true, pickup: false } });
  mockLoyalty(api);
  api.get('/me/notifications', () => Array.from({ length: 12 }, (_, i) => notif(i)));
  let release!: () => void;
  const clicked = new Promise<void>((r) => { release = r; });
  let chunkHeld = false;
  // Tệp có thể được tải sớm lúc prefetch: vẫn giữ tới sau cú bấm, nên không chờ networkidle ở dưới.
  await page.route(/\/_next\/static\/chunks\/app\/tai-khoan\/thong-bao\/page-[^/]+\.js/, async (route) => {
    chunkHeld = true;
    await clicked;
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await page.goto('/tai-khoan/diem-xanh');
  await expect(page.getByRole('region', { name: 'Hạng thành viên' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1000);
  await page.evaluate(() => { const w = window as unknown as { __cls: number; __tops: number[] }; w.__cls = 0; w.__tops = []; });
  // Liên kết của menu tài khoản (ẩn dưới md nhưng vẫn là <Link> của Next): bấm bằng script để chuyển trang phía client.
  await page.evaluate(() => (document.querySelector('[data-testid="account-shell-nav"] a[href="/tai-khoan/thong-bao"]') as HTMLAnchorElement).click());
  release();
  await expect(page.locator('[role="status"][aria-busy="true"]').first()).toBeVisible({ timeout: 5_000 });
  expect(chunkHeld).toBe(true);
  const footerHidden = await page.evaluate(() => { const f = document.querySelector('footer[data-compact-footer]'); return !f || getComputedStyle(f).display === 'none'; });
  await page.waitForURL('**/tai-khoan/thong-bao');
  await expect(page.getByRole('heading', { level: 1, name: 'Thông báo' })).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(800);
  const { cls, tops } = await page.evaluate(() => { const w = window as unknown as { __cls: number; __tops: number[] }; return { cls: w.__cls, tops: w.__tops }; });
  const drop = Math.max(...tops) - Math.min(...tops);
  console.log(`CLS-DROP /tai-khoan/thong-bao@chuyen-trang project=${test.info().project.name} mainContent=${drop}px`);
  // scripts/release/pre-submit-lib.mjs (bước footer-cls) đọc đúng dạng dòng này.
  console.log(`CLS /tai-khoan/thong-bao@chuyen-trang = ${cls.toFixed(4)} footerHiddenWhileLoading=${footerHidden} project=${test.info().project.name} max=${CLS_SETTLED_MAX}`);
  expect(drop).toBe(0);
  expect(cls).toBeLessThan(CLS_SETTLED_MAX);
});

/**
 * Danh sách về trước số chưa đọc thì nút "Đọc tất cả" (cao 44px) hiện theo danh sách rồi ẩn khi số về 0. Dải tiêu đề điện thoại cao theo dòng chữ 30px:
 * nút làm dải cao thêm thì cả trang nhảy xuống rồi lên 14px (CLS 0,0338 = 2 × 0,0169). Ca chuyển trang ở trên chỉ gặp thứ tự này khi mạng ngẫu nhiên xếp vậy.
 */
test('CLS /tai-khoan/thong-bao 375: nút "Đọc tất cả" hiện rồi ẩn thì trang đứng yên', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.context().addCookies([{ name: 'tubu_web_session', value: '1', domain: 'localhost', path: '/' }]);
  await page.addInitScript(() => { try { localStorage.setItem('tubu_web_session', '1'); } catch { /* không có localStorage */ } });
  await observeCls(page);
  let releaseList!: () => void;
  const listHeld = new Promise<void>((r) => { releaseList = r; });
  let releaseUnread!: () => void;
  const unreadHeld = new Promise<void>((r) => { releaseUnread = r; });
  api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: USER }));
  api.get('/me', () => USER);
  api.get('/me/subscriptions', []);
  api.get('/me/wishlist/ids', []);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 350000, itemCount: 0 });
  api.get('/config/public', { freeshipThreshold: 500000, waste: { enabled: true, dropoff: true, mailin: true, pickup: false } });
  api.get('/me/notifications', async () => { await listHeld; return Array.from({ length: 12 }, (_, i) => notif(i)); });
  // /me/summary của mock dựng từ số này nên cũng chờ theo.
  api.get('/me/notifications/unread-count', async () => { await unreadHeld; return { count: 0 }; });
  await page.goto('/tai-khoan/thong-bao');
  await expect(page.locator('main [aria-busy="true"]:not([role="status"])').first()).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const header = page.locator('header[data-page-bleed]');
  const headerHeight = () => header.evaluate((el) => el.getBoundingClientRect().height);
  const readAll = page.getByRole('button', { name: 'Đọc tất cả' });
  await expect(readAll).toHaveCount(0);
  const before = await headerHeight();
  const clsBefore = (await readClsTotal(page)).cls;

  releaseList();
  await expect(readAll).toBeVisible();
  const during = await headerHeight();
  expect((await readAll.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.waitForTimeout(300);

  releaseUnread();
  await expect(readAll).toHaveCount(0);
  await page.waitForTimeout(300);
  const { cls, sources } = await readClsTotal(page);
  console.log(`NUT-DOC-TAT-CA dai-tieu-de=${before}/${during}/${await headerHeight()} nhay=${(cls - clsBefore).toFixed(4)}`);
  expect.soft(during, 'dải tiêu đề cao thêm khi nút hiện').toBe(before);
  expect(cls - clsBefore, sources.join('\n')).toBeLessThan(0.001);
});
