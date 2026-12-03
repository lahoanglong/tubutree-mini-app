import type { CheckoutState, World } from './checkout-states';
import { lineOf } from './checkout-states';

/**
 * Thế giới mùa 12.12 cho màn thanh toán (web /thanh-toan và Mini App /checkout). Số tiền theo đúng mẫu của `apps/api/src/modules/bundles/campaign-1212-tet.ts`:
 * - TUBU1212: giảm 50.000đ cho đơn từ 499.000đ;
 * - XANH1212: giảm 12% cho đơn từ 299.000đ, tối đa 60.000đ;
 * - freeship từ 199.000đ (phí giao 19.000đ khi dưới ngưỡng).
 * Mọi số do mock trả (máy chủ tính), spec chỉ kiểm màn hiện đúng, đặt đúng và không gọi dịch vụ ngoài.
 */
export const FREESHIP_FROM = 199_000;
export const SHIP_FEE = 19_000;

function setCart(w: World, items: { unit: number; qty: number }[], coupon: { code: string; discount: number } | null): void {
  w.cart.items = items.map((it, i) => lineOf(i + 1, { unitPrice: it.unit, quantity: it.qty, total: it.unit * it.qty }));
  const subtotal = items.reduce((s, it) => s + it.unit * it.qty, 0);
  const discount = coupon?.discount ?? 0;
  const freeship = subtotal - discount >= FREESHIP_FROM;
  const shippingFee = freeship ? 0 : SHIP_FEE;
  w.cart = { ...w.cart, subtotal, discount, couponCode: coupon?.code ?? null, freeship, freeshipThreshold: FREESHIP_FROM, itemCount: items.reduce((s, it) => s + it.qty, 0) };
  w.quote = { ...w.quote, subtotal, discount, comboDiscount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee, total: subtotal - discount + shippingFee };
}

export interface Scenario {
  state: CheckoutState;
  subtotal: number;
  discount: number;
  shippingFee: number;
  total: number;
  coupon: string | null;
}

const make = (key: string, name: string, items: { unit: number; qty: number }[], coupon: { code: string; discount: number } | null): Scenario => {
  const subtotal = items.reduce((s, it) => s + it.unit * it.qty, 0);
  const discount = coupon?.discount ?? 0;
  const shippingFee = subtotal - discount >= FREESHIP_FROM ? 0 : SHIP_FEE;
  return {
    state: { key, name, ready: () => undefined, world: (w) => setCart(w, items, coupon) },
    subtotal,
    discount,
    shippingFee,
    total: subtotal - discount + shippingFee,
    coupon: coupon?.code ?? null,
  };
};

/** TUBU1212: đơn 520.000đ (≥ 499.000đ) được giảm 50.000đ, miễn phí giao. */
export const TUBU1212 = make('w112-tubu1212', 'Mã TUBU1212', [{ unit: 130_000, qty: 4 }], { code: 'TUBU1212', discount: 50_000 });
/** XANH1212: đơn 600.000đ giảm 12% = 72.000đ nhưng trần 60.000đ. */
export const XANH1212_CAPPED = make('w112-xanh1212-cap', 'Mã XANH1212 chạm trần', [{ unit: 150_000, qty: 4 }], { code: 'XANH1212', discount: 60_000 });
/** XANH1212 dưới trần: đơn 300.000đ giảm 12% = 36.000đ. */
export const XANH1212_UNDER_CAP = make('w112-xanh1212', 'Mã XANH1212 dưới trần', [{ unit: 100_000, qty: 3 }], { code: 'XANH1212', discount: 36_000 });
/** Không mã, đủ freeship: 250.000đ, phí giao 0đ. */
export const FREESHIP_ONLY = make('w112-freeship', 'Đủ freeship, không mã', [{ unit: 125_000, qty: 2 }], null);
/** Dưới ngưỡng freeship: 150.000đ, phí giao 19.000đ. */
export const BELOW_FREESHIP = make('w112-below-freeship', 'Dưới ngưỡng freeship', [{ unit: 75_000, qty: 2 }], null);

export const SCENARIOS: Scenario[] = [TUBU1212, XANH1212_CAPPED, XANH1212_UNDER_CAP, FREESHIP_ONLY, BELOW_FREESHIP];
