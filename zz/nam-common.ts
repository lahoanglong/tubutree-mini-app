import { mkdirSync } from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';
import { publicConfig, type MockApi } from './mock-api';
import { CHECKOUT_QUOTE } from './checkout-mocks';
import { EVENT_GIFT, mockEventGift } from './event-wheel-mocks';
import { mockWasteCustomer, wastePoint } from './waste-mocks';
import { ORDER_SHIPPING } from './tour-world';
import { installVisualMode, settle } from './visual';

export const W = Number(process.env.SHOT_W ?? 390);

export async function prepare(page: Page, height = 844): Promise<void> {
  await installVisualMode(page);
  await page.setViewportSize({ width: W, height });
}

/** Cuộn mọi vùng cuộn xuống đáy vài lần để khối tải lười kịp hiện. */
export async function toBottom(page: Page): Promise<void> {
  for (let i = 0; i < 8; i++) {
    await page
      .evaluate(() => {
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
          if (el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
        }
        window.scrollTo(0, document.documentElement.scrollHeight);
      })
      .catch(() => {});
    await page.waitForTimeout(500);
  }
}

export async function shot(page: Page, app: string, name: string, full = false): Promise<void> {
  const dir = path.join(process.env.VISUAL_DIR!, app);
  mkdirSync(dir, { recursive: true });
  await settle(page);
  await page.screenshot({ path: path.join(dir, `${name}.jpg`), type: 'jpeg', quality: 70, scale: 'css', fullPage: full });
}

export const see = (page: Page, text: string | RegExp) =>
  page.getByText(text).first().waitFor({ state: 'visible', timeout: 20_000 }).catch(() => {});

export function groupWorld(api: MockApi): void {
  api.get('/config/public', publicConfig({ freeshipThreshold: 500_000, groupBuy: { discountPct: 10, targetSize: 3 } } as never));
  api.get('/group-buy', []);
}

export function rulesWorld(api: MockApi): void {
  mockWasteCustomer(api, {
    points: [
      wastePoint({ id: 'wp-a', name: 'Điểm nhận thử A', addressLine: '1 Đường A', communeName: 'Phường B' }),
      wastePoint({ id: 'wp-b', name: 'Điểm nhận thử B', addressLine: '25 Đường C, hẻm số 3, khu phố 4', communeName: 'Phường D' }),
    ],
  });
  api.get('/waste/catalogue', []);
}

export function giftOnlyWorld(api: MockApi): void {
  mockEventGift(api);
  api.get('/config/public', publicConfig({ freeshipThreshold: 200_000, eventWheelEnabled: true } as never));
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 200_000, itemCount: 0 });
  api.post('/checkout/quote', {
    ...CHECKOUT_QUOTE, subtotal: 0, shippingFee: 19_000, total: 19_000, pointsMax: 0, pointsEarned: 0, eventGift: EVENT_GIFT,
    shipments: [{ key: 'TUBU', fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' }, itemIds: [], subtotal: 0, discount: 0, shippingFee: 19_000, total: 19_000 }],
  });
}

export function cancelWorld(api: MockApi): void {
  api.get('/me/notifications', [
    {
      id: 'c1', templateCode: 'ORDER_CANCELLED', status: 'SENT', sentAt: '2026-10-18T08:00:00.000Z',
      payload: {
        body: `Đơn ${ORDER_SHIPPING} đã huỷ. Số tiền 149.000đ đã hoàn về Ví Tubu.`,
        data: { order_code: ORDER_SHIPPING },
        card: { kind: 'order', state: 'cancelled', title: 'Đơn đã huỷ', orderCode: ORDER_SHIPPING },
      },
    },
    { id: 'n2', templateCode: 'POINTS_EARNED', status: 'READ', sentAt: '2026-10-15T08:00:00.000Z', payload: { body: 'Bạn nhận +250 Điểm Xanh từ đơn hàng đã giao.', data: {} } },
  ]);
}
