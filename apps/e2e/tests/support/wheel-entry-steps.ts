import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, makeUser, mockSession, publicConfig, reply, type MockApi } from './mock-api';
import { mockWorld } from './checkout-states';
import { FLOW_PLAIN } from './checkout-flow-states';
import { placedOrderFor } from './checkout-mocks';
import { readClsTotal } from './cls-observer';
import { expectNoHorizontalOverflow } from './game-mini-mocks';

/** Dùng chung cho wheel-entry.web.spec.ts và wheel-entry.miniapp.spec.ts: lối vào vòng quay (cờ event_wheel.entry_enabled) ở Tài khoản và màn Đặt hàng thành công. */

export type WheelReply = 'open' | 'gift' | 'none' | 'error';

const GIFT = { id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-15T00:00:00.000Z', live: true, sub: 'Còn 20 ngày', orderCode: null, productImage: null };

/** Bật cờ và giữ câu trả lời của máy chủ tới khi gọi `release`: đo được đúng cú nhảy lúc dòng hiện ra. */
export function mockWheel(api: MockApi, kind: WheelReply): { release: () => void } {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  api.get('/config/public', { ...publicConfig({} as never), eventWheelEntryEnabled: true });
  api.get('/event-wheel/active', async () => {
    await gate;
    return kind === 'error' ? reply(500, { statusCode: 500, message: 'Internal Server Error' }) : { slug: kind === 'open' ? 'christmas-2026' : null };
  });
  api.get('/event-wheel/gifts', { gifts: kind === 'gift' ? [GIFT] : [] });
  return { release };
}

export function mockAccountScreen(api: MockApi): void {
  const user = makeUser({ id: 'u-wheel', fullName: 'Nguyễn Văn An', pointsBalance: 120, walletBalance: 50_000 });
  mockSession(api, user);
  api.get('/me', user);
  api.get('/auth/me', { ...user, ownsBrand: false });
  api.get('/me/loyalty', { tier: { name: 'Hạt Giống' }, pointsBalance: 120, pointsConvertedBalance: 0 });
  api.get('/me/wallet', { walletBalance: 50_000 });
  api.get('/me/coupons', []);
  api.get('/me/summary', { orders: { pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0, active: 0 }, unreadNotifications: 0, activeSubscriptions: 0 });
  api.get('/me/notifications', []);
  api.get('/dealer/me', { status: 'NONE', isDealer: false });
  api.get('/orders', { data: [], meta: { page: 1, limit: 20, total: 0 } });
  api.allowUnmocked('GET /me/referral', 'GET /brand/owner/me', 'GET /me/subscriptions', 'GET /chat/summary', 'POST /events');
}

export async function placeOrder(page: Page, api: MockApi, side: 'web' | 'miniapp', wheel: WheelReply): Promise<{ release: () => void }> {
  await mockWorld(api, page, side, FLOW_PLAIN, Promise.resolve());
  const held = mockWheel(api, wheel);
  api.post('/events', { accepted: 1 });
  api.allowUnmocked('GET /checkout/shipping-estimate');
  api.post('/checkout/place-order', ({ call }) => placedOrderFor((call.body ?? {}) as Record<string, unknown>));
  await page.goto(side === 'web' ? '/thanh-toan' : '/checkout');
  const place = page.getByRole('button', { name: /Đặt hàng · / }).last();
  await expect(place).toBeEnabled({ timeout: 20_000 });
  await place.click();
  // Web từ md dùng liên kết, các khổ khác dùng nút.
  const track = page.getByRole('button', { name: 'Theo dõi đơn' }).or(page.getByRole('link', { name: 'Theo dõi đơn' }));
  await expect(track.filter({ visible: true }).first()).toBeVisible({ timeout: 20_000 });
  return held;
}

/** Cuộn mọi vùng cuộn tới đáy, nơi dòng sẽ hiện: cú nhảy ngoài khung nhìn không được trình duyệt tính. */
async function scrollToEnd(page: Page): Promise<void> {
  await page.evaluate(async () => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    for (const el of document.querySelectorAll<HTMLElement>('.zaui-page, [data-scroll-root]')) el.scrollTo(0, el.scrollHeight);
    await Promise.all(['400', '500', '600', '700'].map((w) => document.fonts.load(`${w} 14px Inter`)));
    await document.fonts.ready;
  });
  await page.waitForTimeout(600);
}

/**
 * Nhả câu trả lời khi màn đã yên rồi kiểm: dòng hiện (hay không hiện), CLS ≤ 0,02, không tràn ngang; chụp ảnh khi có WHEEL_ENTRY_SHOTS.
 * `at`: khách đang ở đâu lúc câu trả lời về. 'end' là đáy màn; 'end-footer' là đáy màn có chân trang ngay dưới dòng (web), dòng phải chờ khách cuộn
 * lên mới hiện; 'top' là vừa mở màn, dòng phải hiện mà không cần cuộn.
 */
export async function releaseAndCheck(
  page: Page, held: { release: () => void }, row: Locator, expected: RegExp | null, shot: string, at: 'end' | 'end-footer' | 'top' = 'end',
): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => undefined);
  await scrollToEnd(page);
  if (at === 'top') {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(600);
  }
  await expect(row).toHaveCount(0);
  await page.evaluate(() => {
    const w = window as unknown as { __cls: number; __clsSrc: string[] };
    w.__cls = 0;
    w.__clsSrc = [];
  });
  const answered = page.waitForResponse((r) => r.url().includes('/event-wheel/active'));
  held.release();
  await answered;
  if (expected && at === 'end-footer') {
    await page.waitForTimeout(400);
    await expect(row).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  if (expected) {
    await expect(row).toHaveCount(1);
    await expect(row).toBeVisible();
    await expect(row).toContainText(expected);
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  } else {
    await page.waitForTimeout(400);
    await expect(row).toHaveCount(0);
  }
  const { cls, sources } = await readClsTotal(page);
  expect(cls, `CLS ${cls.toFixed(4)}: ${sources.join(' | ')}`).toBeLessThanOrEqual(0.02);
  await expectNoHorizontalOverflow(page);
  const dir = process.env.WHEEL_ENTRY_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  if (expected) await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(dir, `${shot}.png`), scale: 'css' });
}
