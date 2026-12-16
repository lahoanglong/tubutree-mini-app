import { appendFileSync, mkdirSync } from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';
import { assertSeededOnCi } from './support/a11y-db';
import { mockChristmasHome, XMAS_NOW } from './support/christmas-home';
import { mockExternalPoints } from './support/external-points-mocks';
import { observeCls, readClsTotal } from './support/cls-observer';
import { HOME_PUBLIC, mockMergedHome } from './support/home-merged';
import { solidPng } from './support/noise-png';
import { tourEntries } from './support/tour';
import { seedTourPublicData } from './support/tour-db';
import { mockTourWorld, tourUser } from './support/tour-world';
import { shootJpeg } from './support/w182-audit';
import { probeW182 } from './support/w182-probe';

/**
 * tubu-w61-01: hành trình khách trên web ở 360px, 375px và 1280px, cùng chuỗi màn với bản Mini App (w61-journey-audit.miniapp.spec.ts):
 * Trang chủ (Noel tắt và bật) → chi tiết sản phẩm → Giỏ → Thanh toán → /quet-ma → /vuon-xanh (Chăm vườn, Sảnh Game) → chân trang → /tai-khoan.
 * Mỗi màn: không cuộn ngang, vùng chạm >= 44px ở khổ điện thoại, chữ không đè, nút nổi không đè nội dung, nút chính không bị cắt "…",
 * không lỗi JavaScript/console; CLS chi tiết sản phẩm <= 0.1. Có `W61_SHOTS` thì chụp thêm ảnh và ghi số đo JSONL cho báo cáo wave TRƯỚC khi khẳng định.
 */
const SHOTS = process.env.W61_SHOTS;

interface JourneyStep {
  key: string;
  label: string;
  tour: string;
  noel?: boolean;
  /** Mock riêng của bước, đăng ký sau dữ liệu tham quan (đăng ký sau thắng). */
  mock?: (api: MockApi) => void;
  open?: (page: Page) => Promise<void>;
  cls?: boolean;
  /** Chụp khung cuối trang thay vì cả trang (chân trang). */
  bottom?: boolean;
}

const STEPS: JourneyStep[] = [
  { key: 'home', label: 'Trang chủ (Noel tắt)', tour: '/' },
  { key: 'home-noel', label: 'Trang chủ (Noel bật)', tour: '/', noel: true },
  { key: 'pdp', label: 'Chi tiết sản phẩm', tour: '/product/:slug', cls: true },
  { key: 'cart', label: 'Giỏ hàng', tour: '/cart' },
  { key: 'checkout', label: 'Thanh toán', tour: '/checkout' },
  { key: 'scan', label: 'Quét mã đơn sàn', tour: '/points/scan', mock: (api) => mockExternalPoints(api) },
  { key: 'garden', label: 'Vườn Xanh (Chăm vườn)', tour: '/game' },
  {
    key: 'garden-games',
    label: 'Vườn Xanh (Sảnh Game)',
    tour: '/game',
    open: async (page) => {
      await page.getByRole('tab', { name: 'Sảnh Game' }).click();
      await expect(page.getByRole('tabpanel', { name: 'Sảnh Game' })).toBeVisible();
    },
  },
  { key: 'footer', label: 'Chân trang', tour: '/about', bottom: true },
  { key: 'profile', label: 'Tài khoản', tour: '/profile' },
];

const SIZES = [
  { width: 360, height: 640 },
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
];

const MOCK_GAP = /Failed to load resource: the server responded with a status of 404/;
const OFFLINE_EXTERNAL = /Failed to load resource: net::ERR_BLOCKED_BY_CLIENT/;
/** Meta Pixel (R69) tải fbevents.js từ connect.facebook.net; harness chặn mọi host ngoài nên request đó luôn báo lỗi. Host ngoài khác vẫn tính là lỗi. */
const isMetaPixelUrl = (url: string) => new URL(url || 'http://localhost').hostname === 'connect.facebook.net';
const IMAGE_PNG = solidPng(150, 60, [47, 107, 79]);
const isServedImage = (url: URL) => url.pathname === '/api/img' || url.pathname.startsWith('/api/public-image/');

function record(row: object): void {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  appendFileSync(path.join(SHOTS, 'web.jsonl'), `${JSON.stringify(row)}\n`);
}

function prepareWorld(api: MockApi, noel: boolean): void {
  mockTourWorld(api, tourUser('CUSTOMER'));
  if (noel) {
    // Trang chủ web lấy mùa từ request gộp `/home` (lib/home-feed.ts); bản tham quan để /home 404 nên mùa Noel cần khối gộp.
    mockMergedHome(api);
    mockChristmasHome(api);
    api.get('/home', { ...HOME_PUBLIC, publicConfig: { ...HOME_PUBLIC.publicConfig, seasonalTheme: 'christmas' } });
  }
  api.allowUnmocked('GET /auth/me', 'GET /waste/requests', 'POST /cart/coupon');
}

test.beforeAll(async () => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      assertSeededOnCi(await seedTourPublicData());
      return;
    } catch (e) {
      if (attempt >= 4 || !/40P01|deadlock/i.test(String(e))) throw e;
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
});

for (const size of SIZES) {
  for (const step of STEPS) {
    test(`w61 web hành trình ${step.label} ${size.width}px: không tràn, chạm 44px, không lỗi console`, async ({ page, api }, testInfo) => {
      test.skip(testInfo.project.name !== 'Web Customer', 'tự đặt khổ từng ca, chỉ chạy ở một project');
      const entry = tourEntries().find((e) => e.key === step.tour);
      expect(entry, `route-map thiếu ${step.tour}`).toBeTruthy();
      const touch = size.width <= 768;
      if (step.noel) await page.clock.setFixedTime(XMAS_NOW);
      const consoleErrors: string[] = [];
      page.on('console', (m) => {
        if (m.type() !== 'error' || MOCK_GAP.test(m.text())) return;
        if (OFFLINE_EXTERNAL.test(m.text()) && isMetaPixelUrl(m.location().url)) return;
        consoleErrors.push(m.text().slice(0, 240));
      });
      page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 240)}`));
      await page.addInitScript(() => {
        try {
          localStorage.setItem('tubu_web_session', '1');
          localStorage.setItem('tubu_garden_hint_seen', '1');
        } catch {
          // không có localStorage: màn vẫn dựng
        }
      });
      // Đăng nhập thật ghi cờ phiên ở cả localStorage lẫn cookie. Thiếu cookie thì `/` và `/vuon-xanh` là bản khách dựng sẵn, tự ghi cookie rồi tải lại,
      // và luồng RSC của tài liệu đầu bị cắt ném "Connection closed." vào pageerror (retention-daily.web.spec.ts).
      await page.context().addCookies([{ name: 'tubu_web_session', value: '1', domain: 'localhost', path: '/' }]);
      prepareWorld(api, Boolean(step.noel));
      entry!.setup?.(api);
      step.mock?.(api);
      await page.route(isServedImage, (route) => route.fulfill({ contentType: 'image/png', body: IMAGE_PNG }));
      if (step.cls) await observeCls(page);
      await page.setViewportSize(size);
      await page.goto(entry!.web);
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      await page.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => {});
      await page.waitForTimeout(900);
      if (step.noel) await expect(page.getByTestId('christmas-hero')).toBeVisible({ timeout: 15_000 });
      await step.open?.(page);

      // CLS đọc TRƯỚC bộ dò: bộ dò cuộn từng điều khiển vào giữa khung, làm lưới gợi ý vô tận tải thêm trang và dịch chân trang.
      const cls = step.cls ? await readClsTotal(page) : undefined;
      const p = await probeW182(page, { touch, capsule: false });
      if (SHOTS) {
        // Bộ dò cuộn cả chiều ngang (`scrollIntoView` inline center): đưa kệ ngang và khối `overflow: hidden` về đầu trước khi chụp.
        await page.evaluate(() => {
          document.querySelectorAll<HTMLElement>('*').forEach((el) => {
            if (el.scrollLeft) el.scrollLeft = 0;
          });
          window.scrollTo(0, 0);
        });
        await page.waitForTimeout(250);
        const base = path.join(SHOTS, 'web');
        mkdirSync(base, { recursive: true });
        const file = path.join(base, `${step.key}__${size.width}.jpg`);
        if (step.bottom) {
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await page.waitForTimeout(400);
          await shootJpeg(page, file, false);
        } else {
          await shootJpeg(page, file, true);
        }
        record({ app: 'web', step: step.key, width: size.width, consoleErrors, cls: cls?.cls, clsSources: cls?.sources, ...p });
      }
      expect(p.overflowX, `tràn ngang ${JSON.stringify(p.rightOverflow)}`).toBeLessThanOrEqual(0);
      if (touch) expect(p.small, `vùng chạm nhỏ ${JSON.stringify(p.small)}`).toEqual([]);
      expect(p.textOverlap, 'chữ đè nhau').toEqual([]);
      expect(p.floating.filter((f) => f.overlaps.length > 0), 'nút nổi đè nội dung').toEqual([]);
      expect(p.ellipsizedCta, 'nút chính bị cắt "…"').toEqual([]);
      expect(consoleErrors, 'lỗi console').toEqual([]);
      if (cls) expect(cls.cls, `CLS ${cls.sources.join(' ; ')}`).toBeLessThanOrEqual(0.1);
    });
  }
}
