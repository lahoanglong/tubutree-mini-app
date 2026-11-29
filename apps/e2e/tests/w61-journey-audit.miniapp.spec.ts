import { appendFileSync, mkdirSync } from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';
import { expect, test, mockSession, type MockApi } from './support/mock-api';
import { mockChristmasHome, XMAS_NOW } from './support/christmas-home';
import { mockExternalPoints } from './support/external-points-mocks';
import { observeCls, readClsTotal } from './support/cls-observer';
import { mockTourWorld, tourUser } from './support/tour-world';
import { tourEntries } from './support/tour';
import { installVisualMode, settle } from './support/visual';
import { probeW182 } from './support/w182-probe';
import { shootJpeg, slugOf } from './support/w182-audit';

/**
 * tubu-w61-01: hành trình khách của Mini App từ đầu tới cuối, ở 360px và 375px: Trang chủ (Noel tắt và bật) → chi tiết sản phẩm → Giỏ → Thanh toán
 * → Quét mã đơn sàn → Vườn Xanh (tab Chăm vườn và Sảnh Game) → Tài khoản. Cùng dữ liệu tham quan với W182 (khách đã đăng nhập, giỏ có hàng).
 * Mỗi màn: không cuộn ngang, mọi nút/liên kết có vùng chạm >= 44px, chữ không đè nhau, nút chính không bị cắt "…", không lỗi JavaScript/console,
 * CLS của Trang chủ và chi tiết sản phẩm < 0.1. W182 guard chỉ phủ 320/375 với Noel tắt; spec này phủ 360, Noel bật, Quét mã và Sảnh Game.
 * Có `W61_SHOTS` (thư mục) thì chụp thêm ảnh các khung cuộn + ghi số đo JSONL cho báo cáo wave TRƯỚC khi khẳng định.
 */
const SHOTS = process.env.W61_SHOTS;

interface JourneyStep {
  key: string;
  label: string;
  tour: string;
  noel?: boolean;
  /** Mock riêng của bước, đăng ký sau dữ liệu tham quan (đăng ký sau thắng). */
  mock?: (api: MockApi) => void;
  /** Thao tác trên màn trước khi đo (vd mở tab). */
  open?: (page: Page) => Promise<void>;
  cls?: boolean;
}

const STEPS: JourneyStep[] = [
  { key: 'home', label: 'Trang chủ (Noel tắt)', tour: '/', cls: true },
  { key: 'home-noel', label: 'Trang chủ (Noel bật)', tour: '/', noel: true, cls: true },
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
  { key: 'profile', label: 'Tài khoản', tour: '/profile' },
];

const SIZES = [
  { width: 360, height: 640 },
  { width: 375, height: 812 },
];

/** Lỗi console do chính bộ mock (lời gọi 404 đã khai allowUnmocked) không phải lỗi của app. */
const MOCK_GAP = /Failed to load resource: the server responded with a status of 404/;

function record(row: object): void {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  appendFileSync(path.join(SHOTS, 'miniapp.jsonl'), `${JSON.stringify(row)}\n`);
}

function prepareWorld(api: MockApi, noel: boolean): void {
  const user = tourUser('CUSTOMER');
  mockSession(api, user);
  mockTourWorld(api, user);
  if (noel) mockChristmasHome(api);
  api.allowUnmocked('GET /auth/me', 'GET /waste/requests', 'POST /cart/coupon');
}

for (const size of SIZES) {
  for (const step of STEPS) {
    test(`w61 hành trình ${step.label} ${size.width}px: không tràn, chạm 44px, không lỗi console`, async ({ page, api }) => {
      const entry = tourEntries().find((e) => e.key === step.tour);
      expect(entry, `route-map thiếu ${step.tour}`).toBeTruthy();
      prepareWorld(api, Boolean(step.noel));
      entry!.setup?.(api);
      step.mock?.(api);
      if (step.noel) await page.clock.setFixedTime(XMAS_NOW);
      const consoleErrors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error' && !MOCK_GAP.test(m.text())) consoleErrors.push(m.text().slice(0, 240));
      });
      page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String(e).slice(0, 240)}`));
      await page.addInitScript(() => {
        try {
          window.localStorage.setItem('tubu_garden_hint_seen', '1');
        } catch {
          // không có localStorage: màn vẫn dựng
        }
        const add = () => {
          const el = document.createElement('style');
          el.textContent = ':root{--safe-top:47px !important}';
          (document.head ?? document.documentElement).appendChild(el);
        };
        if (document.head) add();
        else document.addEventListener('DOMContentLoaded', add, { once: true });
      });
      await installVisualMode(page);
      if (step.cls) await observeCls(page);
      await page.setViewportSize(size);
      await page.goto(entry!.miniapp);
      await settle(page);
      await page.waitForTimeout(600);
      if (step.noel) await expect(page.getByTestId('christmas-hero')).toBeVisible();
      await step.open?.(page);
      const toTop = () =>
        page.evaluate(() => {
          window.scrollTo(0, 0);
          document.querySelectorAll<HTMLElement>('.zaui-page').forEach((el) => {
            el.scrollTop = 0;
          });
        });
      await toTop();
      await page.waitForTimeout(200);

      // Đo ở trạng thái vừa mở như khách thấy (cuộn trang trước rồi mới đo làm bộ dò thấy nội dung tải thêm và khung lệch 1px ở mép phải).
      const cls = step.cls ? await readClsTotal(page) : undefined;
      const p = await probeW182(page, { touch: true, capsule: true });
      if (SHOTS) {
        // Bộ dò cuộn từng điều khiển vào giữa khung (`scrollIntoView` cả chiều ngang): đưa mọi vùng cuộn về đầu, kể cả kệ ngang và khối `overflow: hidden`.
        await page.evaluate(() => {
          document.querySelectorAll<HTMLElement>('*').forEach((el) => {
            if (el.scrollLeft) el.scrollLeft = 0;
          });
        });
        await toTop();
        await page.waitForTimeout(250);
        const base = path.join(SHOTS, 'miniapp');
        mkdirSync(base, { recursive: true });
        const name = `${step.key}__${size.width}`;
        await shootJpeg(page, path.join(base, `${name}-s0.jpg`), false);
        for (let i = 1; i <= 3; i += 1) {
          const moved = await page.evaluate((delta) => {
            const el = (document.querySelector('.zaui-page') as HTMLElement | null) ?? document.scrollingElement!;
            const before = el.scrollTop;
            el.scrollTop = before + delta;
            return el.scrollTop > before;
          }, size.height - 120);
          if (!moved) break;
          await page.waitForTimeout(250);
          await shootJpeg(page, path.join(base, `${name}-s${i}.jpg`), false);
        }
        record({ app: 'miniapp', step: step.key, route: slugOf(step.tour), width: size.width, consoleErrors, cls: cls?.cls, clsSources: cls?.sources, ...p });
      }
      expect(p.overflowX, `tràn ngang ${JSON.stringify(p.rightOverflow)}`).toBeLessThanOrEqual(0);
      expect(p.small, `vùng chạm nhỏ ${JSON.stringify(p.small)}`).toEqual([]);
      expect(p.textOverlap, 'chữ đè nhau').toEqual([]);
      expect(p.ellipsizedCta, 'nút chính bị cắt "…"').toEqual([]);
      expect(consoleErrors, 'lỗi console').toEqual([]);
      if (cls) expect(cls.cls, `CLS ${JSON.stringify(cls.sources)}`).toBeLessThan(0.1);
    });
  }
}
