import { mkdirSync, writeFileSync } from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';
import type { MockApi } from './mock-api';
import { solidPng } from './noise-png';
import { shippingEstimate } from './shipping-estimate-mocks';
import { tourCart, tourUser } from './tour-world';
import { installVisualMode, settle } from './visual';

/** Chụp các màn sau đăng nhập bằng dữ liệu mẫu, cùng một bộ cho hai bản mã. Chỉ chạy khi có CHUP_OUT. */
export const OUT = process.env.CHUP_OUT ?? '';

export const SCREENS = [
  { id: 'tai-khoan', key: '/profile', web: '/tai-khoan' },
  { id: 'don-hang', key: '/orders', web: '/tai-khoan/don-hang' },
  { id: 'vi', key: '/wallet', web: '/tai-khoan/vi-tubu' },
  { id: 'thong-bao', key: '/notifications', web: '/tai-khoan/thong-bao' },
  { id: 'kho-qua-cua-toi', key: '/rewards/mine', web: '/kho-qua/cua-toi' },
  { id: 'thanh-toan', key: '/checkout', web: '/thanh-toan' },
] as const;

const COLORS: [number, number, number][] = [[47, 107, 79], [176, 112, 40], [120, 60, 90], [50, 90, 140]];
const isImage = (u: URL) =>
  u.pathname === '/api/img' || u.pathname.includes('/public-image/') || u.hostname === 'content.pancake.vn' || u.hostname.endsWith('susercontent.com');

export async function prepare(page: Page, width: number): Promise<void> {
  await installVisualMode(page);
  await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
  await page.route(isImage, (route) => {
    const n = [...route.request().url()].reduce((s, c) => s + c.charCodeAt(0), 0);
    return route.fulfill({ contentType: 'image/png', body: solidPng(120, 120, COLORS[n % COLORS.length]!) });
  });
}

/** Các route mà màn sau đăng nhập gọi nhưng mockTourWorld chưa khai. Gọi SAU SETUPS vì đăng ký sau thắng. */
export function mockSignedInExtras(api: MockApi): void {
  const cart = tourCart();
  const coupon = { code: 'GIAM20K', type: 'AMOUNT', value: 20_000, minOrder: 199_000, maxDiscount: null, endAt: '2027-01-31T05:00:00Z' };
  let applied: string | null = null;
  const discount = () => (applied ? coupon.value : 0);
  const current = () => ({ ...cart, couponCode: applied, discount: discount() });
  api.get('/auth/me', { ...tourUser('CUSTOMER'), ownsBrand: false });
  api.get('/checkout/shipping-estimate', shippingEstimate(cart.subtotal));
  api.get('/me/coupons', [coupon]);
  api.post('/checkout/coupon-previews', { coupons: [{ code: coupon.code, eligible: true, discount: coupon.value }] });
  api.get('/cart', current);
  api.post('/cart/coupon', ({ call }) => {
    applied = String((call.body as { code?: string } | null)?.code ?? '').toUpperCase() || null;
    return current();
  });
  api.delete('/cart/coupon', () => {
    applied = null;
    return current();
  });
  api.post('/checkout/quote', () => ({
    subtotal: cart.subtotal, discount: discount(), comboDiscount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 0,
    total: cart.subtotal - discount(), pointsEarned: 11, pointsBalance: 1800,
  }));
}

/** Ảnh màn đầu, ảnh cả trang, chữ trong trang và danh sách thứ bấm được (để đếm số chạm). */
export async function shot(page: Page, app: 'web' | 'mini', name: string): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const base = page.viewportSize()!;
  const file = (suffix: string) => path.join(OUT, `${app}-${name}-${base.width}${suffix}`);
  await settle(page);
  await page.screenshot({ path: file('-dau.jpg'), type: 'jpeg', quality: 75 });
  const height = await page.evaluate(() =>
    Math.max(document.documentElement.scrollHeight, ...[...document.querySelectorAll('.zaui-page')].map((e) => e.scrollHeight)),
  );
  // Mini App cuộn trong khung zmp-ui: nới khung nhìn cho vừa cả trang rồi mới chụp.
  await page.setViewportSize({ width: base.width, height: Math.min(Math.max(base.height, height), 4200) });
  await page.waitForTimeout(700);
  await page.screenshot({ path: file('.jpg'), type: 'jpeg', quality: 75 });
  const dump = await page.evaluate(() => ({
    wide: document.documentElement.scrollWidth,
    text: document.body.innerText,
    taps: [...document.querySelectorAll('a[href],button,input,select,textarea,[role="button"],[role="tab"],summary')]
      .map((e) => {
        const r = e.getBoundingClientRect();
        const label = (e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.getAttribute('placeholder') || e.getAttribute('href') || '')
          .replace(/\s+/g, ' ')
          .trim();
        return { tag: e.tagName.toLowerCase(), label: label.slice(0, 70), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), off: (e as HTMLButtonElement).disabled === true };
      })
      .filter((e) => e.w > 0 && e.h > 0),
  }));
  writeFileSync(file('.json'), JSON.stringify(dump, null, 1));
  await page.setViewportSize(base);
}
