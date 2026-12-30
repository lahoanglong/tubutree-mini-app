import { expect, type Page } from '@playwright/test';
import { test, mockSession, type MockApi } from './support/mock-api';
import { blockedControls, scrollToEnd } from './support/deadtap';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';
import { gameCopy, mockMiniGames, playQuiz, startRound } from './support/game-mini-mocks';
import { mockNewbieGame } from './support/game-newbie-states';

/**
 * tubu-w63-01, bản Mini App của `navigation-deadtap.web.spec.ts`: hợp đồng điều hướng 2 lớp và quét "chạm không ăn" ở 360px và 375px.
 * Vùng cuộn của Mini App là `.zaui-page` (không phải cửa sổ); lịch sử do react-router giữ, vị trí mục nằm ở `history.state.idx`.
 */
const WIDTHS = [360, 375] as const;

const SCREENS: { tour: string; root: boolean; discovery?: boolean }[] = [
  { tour: '/', root: true },
  { tour: '/browse', root: true },
  { tour: '/product/:slug', root: false },
  { tour: '/cart', root: false },
  { tour: '/points/scan', root: true },
  { tour: '/offers', root: true },
  { tour: '/game', root: false, discovery: true },
  { tour: '/recycle', root: false, discovery: true },
  { tour: '/feed', root: false, discovery: true },
  { tour: '/profile', root: true },
];

const NAV = 'Điều hướng chính';

function entryOf(tour: string) {
  const entry = tourEntries().find((e) => e.key === tour);
  if (!entry) throw new Error(`route-map thiếu ${tour}`);
  return entry;
}

async function prepare(page: Page, api: MockApi, tours: string[]) {
  const user = tourUser('CUSTOMER');
  mockSession(api, user);
  mockTourWorld(api, user);
  for (const t of tours) entryOf(t).setup?.(api);
  api.allowUnmocked('GET /auth/me', 'GET /home', 'GET /home/me');
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(600);
}

/** Đường dẫn trong ứng dụng: bỏ tiền tố `/zapps/<id>` nếu bản chạy có. */
const appPath = (page: Page) => new URL(page.url()).pathname.replace(/^\/zapps\/[^/]+/, '') || '/';
const historyIdx = (page: Page) => page.evaluate(() => (window.history.state as { idx?: number } | null)?.idx ?? 0);
const historyLength = (page: Page) => page.evaluate(() => window.history.length);

type NavLogEntry = { kind: 'pop' | 'push' | 'replace'; path: string; t: number };

/** Ghi `popstate`, `pushState`, `replaceState` theo thứ tự thời gian (cài trước khi ứng dụng chạy) để biết lượt thay tab gốc đi theo popstate thật. */
async function recordHistory(page: Page) {
  await page.addInitScript(() => {
    const log: { kind: string; path: string; t: number }[] = [];
    (window as unknown as { __navLog: typeof log }).__navLog = log;
    const at = () => location.pathname.replace(/^\/zapps\/[^/]+/, '') || '/';
    window.addEventListener('popstate', () => log.push({ kind: 'pop', path: at(), t: performance.now() }), true);
    const wrap = (kind: 'push' | 'replace') => {
      const original = kind === 'push' ? history.pushState : history.replaceState;
      return function (this: History, ...args: Parameters<History['pushState']>) {
        original.apply(this, args);
        log.push({ kind, path: at(), t: performance.now() });
      };
    };
    history.pushState = wrap('push');
    history.replaceState = wrap('replace');
  });
}
const navLog = (page: Page) => page.evaluate(() => (window as unknown as { __navLog: NavLogEntry[] }).__navLog.slice());

const scrollPage = (page: Page, top: number) =>
  page.evaluate((y) => {
    const pages = document.querySelectorAll<HTMLElement>('.zaui-page');
    (pages[pages.length - 1] ?? document.scrollingElement)?.scrollTo(0, y);
  }, top);

for (const width of WIDTHS) {
  test.describe(`Mini App: điều hướng 2 lớp và chạm không ăn, ${width}px`, () => {
    test.use({ viewport: { width, height: 760 } });

    test('lớp 1: đổi 3 tab gốc không thêm mục lịch sử; chạm lại tab đang mở không điều hướng', async ({ page, api }) => {
      await prepare(page, api, ['/', '/browse', '/offers', '/profile']);
      await page.goto('/');
      const nav = page.getByRole('navigation', { name: NAV });
      await expect(nav).toBeVisible({ timeout: 15_000 });
      await settle(page);
      const length = await page.evaluate(() => window.history.length);
      const idx = await historyIdx(page);

      for (const [label, path] of [['Danh mục', '/browse'], ['Ưu đãi', '/offers'], ['Cá nhân', '/profile']] as const) {
        await nav.getByRole('button', { name: new RegExp(`^${label}`) }).click();
        await expect.poll(() => appPath(page), { message: `chạm tab ${label}` }).toBe(path);
        expect(await page.evaluate(() => window.history.length), `đổi sang ${label} không thêm mục lịch sử`).toBe(length);
        expect(await historyIdx(page)).toBe(idx);
      }
      await nav.getByRole('button', { name: /^Cá nhân/ }).click();
      await page.waitForTimeout(200);
      expect(appPath(page)).toBe('/profile');
      expect(await historyIdx(page)).toBe(idx);
    });

    // `resetToRootTab`: đang sâu 1 mục thì lùi thật về mục đầu, chờ popstate rồi mới thay bằng tab đích (mục đầu đã là tab đích thì chỉ lùi).
    for (const [label, path] of [['Ưu đãi', '/offers'], ['Trang chủ', '/']] as const) {
      test(`lớp 1: Trang chủ → Vườn Xanh (lối tắt) → chạm "${label}": lùi về mục đầu, tab gốc nằm ở đáy ngăn xếp`, async ({ page, api }) => {
        await prepare(page, api, ['/', '/game', '/offers']);
        await recordHistory(page);
        // Đẩy hẹn giờ dự phòng 600 ms của `resetToRootTab` ra quá hạn ca: tab đích hiện được tức là đi theo popstate, không phải đo giờ trên máy CI bận.
        await page.addInitScript(() => {
          const native = window.setTimeout.bind(window);
          window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
            if (ms !== 600) return native(fn, ms, ...args);
            (window as unknown as { __stretched: boolean }).__stretched = true;
            return native(fn, 60_000, ...args);
          }) as typeof window.setTimeout;
        });
        await page.goto('/');
        const nav = page.getByRole('navigation', { name: NAV });
        await expect(nav).toBeVisible({ timeout: 15_000 });
        await settle(page);
        expect(await historyIdx(page)).toBe(0);

        await page.locator('[data-pillar="garden"]').click();
        await expect.poll(() => appPath(page), { message: 'lối tắt Vườn Xanh đẩy một mục' }).toBe('/game');
        expect(await historyIdx(page)).toBe(1);
        await settle(page);
        const length = await historyLength(page);
        const mark = (await navLog(page)).length;
        await page.evaluate(() => void ((window as unknown as { __stretched: boolean }).__stretched = false));

        await nav.getByRole('button', { name: new RegExp(`^${label}`) }).click();
        await expect.poll(() => appPath(page), { message: `chạm tab ${label}` }).toBe(path);
        await expect.poll(() => historyIdx(page), { message: 'tab gốc ở mục đầu: Back kế tiếp rời ứng dụng' }).toBe(0);
        expect(await historyLength(page), 'lùi chứ không đẩy thêm mục').toBe(length);

        const after = (await navLog(page)).slice(mark);
        const pop = after.find((e) => e.kind === 'pop');
        expect(pop, 'lùi thật (có popstate), không thay tại chỗ').toBeDefined();
        const replaces = after.filter((e) => e.kind === 'replace' && e.path === path);
        if (path === '/') {
          expect(replaces, 'mục đầu đã là Trang chủ: chỉ lùi, không thay').toEqual([]);
        } else {
          expect(replaces).toHaveLength(1);
          const replace = replaces[0]!;
          expect(replace.t, 'thay mục SAU khi đã lùi về mục đầu').toBeGreaterThan(pop!.t);
          expect(await page.evaluate(() => (window as unknown as { __stretched?: boolean }).__stretched), 'hẹn giờ dự phòng đã bị đẩy xa (đổi số 600 thì sửa cả đây)').toBe(true);
        }
      });
    }

    test('lớp 2: Vườn Xanh → ván → "Về Vườn Xanh" lùi thật về Vườn; ván lần hai → "Quay lại" cũng vậy; Back của máy về Trang chủ, không dội lại ván', async ({ page, api }) => {
      await prepare(page, api, ['/', '/game']);
      mockNewbieGame(api, 'new');
      mockMiniGames(api);
      api.allowUnmocked('POST /events');
      await page.goto('/');
      await expect(page.getByRole('navigation', { name: NAV })).toBeVisible({ timeout: 15_000 });
      await settle(page);
      await page.locator('[data-pillar="garden"]').click();
      await expect.poll(() => appPath(page)).toBe('/game');
      await page.getByRole('tab', { name: 'Sảnh Game' }).click({ timeout: 15_000 });
      const garden = await historyIdx(page);
      expect(garden, 'Vườn Xanh đứng sau Trang chủ').toBe(1);

      const row = page.getByTestId('mini-play-row-daily_quiz');
      await row.click();
      await expect.poll(() => appPath(page)).toBe('/game/play/daily_quiz');
      expect(await historyIdx(page)).toBe(garden + 1);
      const length = await historyLength(page);
      await startRound(page);
      await playQuiz(page);
      await expect(page.getByTestId('mini-result')).toBeVisible({ timeout: 15_000 });
      await page.getByRole('button', { name: gameCopy('result.done') }).click();
      await expect.poll(() => appPath(page)).toBe('/game');
      expect(await historyIdx(page), '"Về Vườn Xanh" lùi một mục, không đẩy bản sao Vườn').toBe(garden);
      expect(await historyLength(page)).toBe(length);

      await row.click();
      await expect.poll(() => appPath(page)).toBe('/game/play/daily_quiz');
      expect(await historyIdx(page)).toBe(garden + 1);
      await page.getByRole('button', { name: 'Quay lại' }).click();
      await expect.poll(() => appPath(page)).toBe('/game');
      expect(await historyIdx(page), '"Quay lại" ở ván lùi một mục').toBe(garden);

      await page.goBack();
      await expect.poll(() => appPath(page), { message: 'Back của máy rời Vườn về Trang chủ, không quay lại ván' }).toBe('/');
      expect(await historyIdx(page)).toBe(0);
    });

    for (const screen of SCREENS) {
      test(`quét ${screen.tour}: không điều khiển nào bị lớp cố định che`, async ({ page, api }) => {
        const entry = entryOf(screen.tour);
        await prepare(page, api, [screen.tour]);
        await page.goto(entry.miniapp);
        await expect(page.locator('main').first()).toBeVisible({ timeout: 15_000 });
        await settle(page);

        expect.soft(await blockedControls(page, 'top'), 'ở đầu trang').toEqual([]);
        await scrollPage(page, 420);
        await page.waitForTimeout(350);
        expect.soft(await blockedControls(page, 'overlay'), 'sau khi cuộn 420px: các lớp cố định/dính che nhau').toEqual([]);
        if (await scrollToEnd(page)) expect.soft(await blockedControls(page, 'bottom'), 'cuộn hết trang: lớp phía dưới che điều khiển cuối trang').toEqual([]);
        await scrollPage(page, 0);
        await page.waitForTimeout(200);

        const back = page.getByRole('button', { name: 'Quay lại' });
        if (screen.root) {
          await expect(back).toHaveCount(0);
          await expect(page.getByRole('navigation', { name: NAV })).toBeVisible();
          return;
        }
        if (screen.discovery) {
          // Trang khám phá có thanh đáy, mở thẳng (độ sâu 0): không có nút lùi nổi trùng việc, lối thoát là thanh đáy và một chạm là rời trang.
          await expect(back).toHaveCount(0);
          const nav = page.getByRole('navigation', { name: NAV });
          await expect(nav).toBeVisible();
          await nav.getByRole('button', { name: /^Trang chủ/ }).click();
          await expect.poll(() => appPath(page), { message: 'một chạm vào tab gốc rời trang khám phá' }).toBe('/');
          return;
        }
        // Trang con mở thẳng (link Zalo, mã QR): một chạm vào "Quay lại" là rời trang, vẫn ở trong ứng dụng.
        await expect(back).toBeVisible();
        await back.click({ trial: true });
        await back.click();
        await expect.poll(() => appPath(page), { message: 'một chạm rời trang con' }).not.toBe(entry.miniapp);
      });
    }
  });
}
