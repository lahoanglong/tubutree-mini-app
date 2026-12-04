import type { CheckoutState } from './checkout-states';
import { lineOf } from './checkout-states';
import { CHECKOUT_QUOTE, placedOrderFor } from './checkout-mocks';
import { reply } from './mock-api';

/** Hai dòng: dòng 1 đang giá Giờ vàng 35.000đ; lần đặt đầu máy chủ trả PRICE_CHANGED và giỏ chuyển dòng 1 sang giá thường 50.000đ. */
const FLASH = { unitPrice: 35000, total: 35000, isFlash: true } as const;
const NORMAL = { unitPrice: 50000, total: 50000, isFlash: false } as const;

export const FLOW_FLASH_ENDED: CheckoutState = {
  key: 'flow-flash-ended',
  name: 'Giờ vàng hết suất lúc đặt',
  ready: () => undefined,
  world: (w) => {
    w.cart = { ...w.cart, items: [lineOf(1, { productName: 'Nước rửa chén Tubu', ...FLASH }), lineOf(2)] };
  },
  routes: (api) => {
    let changed = false;
    const after = [lineOf(1, { productName: 'Nước rửa chén Tubu', ...NORMAL }), lineOf(2)];
    api.get("/cart", () => ({
      items: changed ? after : [lineOf(1, { productName: 'Nước rửa chén Tubu', ...FLASH }), lineOf(2)],
      couponCode: null, subtotal: 90000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 2, unavailableItems: [],
    }));
    api.post('/checkout/quote', () => (changed ? { ...CHECKOUT_QUOTE, total: CHECKOUT_QUOTE.total + 15000 } : CHECKOUT_QUOTE));
    api.post('/checkout/place-order', ({ call }) => {
      if (!changed) {
        changed = true;
        return reply(400, { statusCode: 400, message: 'PRICE_CHANGED' });
      }
      return placedOrderFor((call.body ?? {}) as Record<string, unknown>);
    });
  },
};
