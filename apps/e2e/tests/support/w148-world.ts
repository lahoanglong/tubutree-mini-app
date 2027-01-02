import type { OrderDTO } from '@tubutree/shared-types';
import type { CartSummary } from '../../../miniapp/src/services/shop-api';
import { makeOrder, reply, type MockApi } from './mock-api';
import { CHECKOUT_ADDRESS, CHECKOUT_LOYALTY, CHECKOUT_WALLET, BANK_QR, ORDER_CODE_BANK, ORDER_CODE_COD } from './checkout-mocks';
import { CATALOG, mockDiscovery } from './discovery-mocks';

/**
 * W148: máy chủ giả CÓ TRẠNG THÁI cho luồng mua 12.12 (giỏ, mã XANH1212, báo giá, đơn đã đặt, mua lại), dùng chung cho spec Mini và spec web.
 * Số tiền theo mẫu mã 12.12 của `campaign-1212-tet.ts`: XANH1212 giảm 12% đơn từ 299.000đ, tối đa 60.000đ; freeship từ 199.000đ (phí giao 19.000đ).
 * Lưu ý: KHÔNG gọi `mockSession` sau `mockDiscovery` ở đây: ghi đè người dùng của mockDiscovery làm hub Danh mục rơi về bốn phân khúc mặc định.
 */
const FREESHIP_FROM = 199_000;
const SHIP_FEE = 19_000;
const POINT_VND = 1_000;
export const money = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

export interface Line {
  id: string;
  variationId: string;
  slug: string;
  name: string;
  unit: number;
  qty: number;
}

/** Máy chủ giả có trạng thái: giỏ, mã, điểm đang dùng và đơn đã đặt. */
export class World {
  lines: Line[] = [];
  coupon: string | null = null;
  orders: OrderDTO[] = [];
  placedBodies: Record<string, unknown>[] = [];
  repurchased: unknown[] = [];

  /** Như API thật: không gửi `itemIds` thì tính cả giỏ. */
  selected = (itemIds?: string[]) => (itemIds?.length ? this.lines.filter((l) => itemIds.includes(l.id)) : this.lines);
  subtotal = (lines = this.lines) => lines.reduce((s, l) => s + l.unit * l.qty, 0);
  /** XANH1212: 12% của đơn từ 299.000đ, tối đa 60.000đ. */
  discount = (lines = this.lines) => (this.coupon === 'XANH1212' && this.subtotal(lines) >= 299_000 ? Math.min(Math.round(this.subtotal(lines) * 0.12), 60_000) : 0);
  shipping = (lines = this.lines) => (this.subtotal(lines) - this.discount(lines) >= FREESHIP_FROM ? 0 : SHIP_FEE);

  cart(): CartSummary {
    const subtotal = this.subtotal();
    return {
      items: this.lines.map((l) => ({
        id: l.id, variationId: l.variationId, slug: l.slug, productName: l.name, variationName: 'Mặc định', thumbnail: null,
        unitPrice: l.unit, quantity: l.qty, stock: 20, weight: 600, total: l.unit * l.qty,
      })),
      couponCode: this.discount() > 0 ? this.coupon : null,
      subtotal,
      discount: this.discount(),
      freeship: subtotal - this.discount() >= FREESHIP_FROM,
      freeshipThreshold: FREESHIP_FROM,
      itemCount: this.lines.reduce((s, l) => s + l.qty, 0),
    };
  }

  quote(pointsToUse = 0, itemIds?: string[]) {
    const lines = this.selected(itemIds);
    const subtotal = this.subtotal(lines);
    const discount = this.discount(lines);
    const pointsUsed = Math.min(Math.max(0, pointsToUse), 100);
    const pointsDiscount = pointsUsed * POINT_VND;
    const shippingFee = this.shipping(lines);
    return {
      subtotal, discount, comboDiscount: 0, tierDiscount: 0, pointsUsed, pointsUsedConverted: 0, pointsDiscount,
      pointsMax: 100, shippingFee, total: subtotal - discount - pointsDiscount + shippingFee, pointsEarned: Math.floor(subtotal / 10_000), pointsBalance: 100,
    };
  }
}

export function install(api: MockApi, w: World): void {
  mockDiscovery(api);
  api.get('/cart', () => w.cart());
  api.post('/cart/items', ({ call }) => {
    const b = (call.body ?? {}) as { variationId: string; quantity: number };
    const item = CATALOG.find((c) => `var-${c.id}` === b.variationId);
    if (!item) return reply(404, { statusCode: 404, message: 'Không tìm thấy biến thể.' });
    const found = w.lines.find((l) => l.variationId === b.variationId);
    const unit = item.salePrice ?? item.basePrice;
    if (found) found.qty += b.quantity;
    else w.lines.push({ id: `cart-${item.id}`, variationId: b.variationId, slug: item.slug, name: item.name, unit, qty: b.quantity });
    return w.cart();
  });
  api.patch('/cart/items/:id', ({ params, call }) => {
    const l = w.lines.find((x) => x.id === params.id);
    if (l) l.qty = ((call.body ?? {}) as { quantity: number }).quantity;
    return w.cart();
  });
  api.post('/cart/coupon', ({ call }) => {
    const code = String(((call.body ?? {}) as { code?: string }).code ?? '').trim().toUpperCase();
    if (code !== 'XANH1212') return reply(400, { statusCode: 400, message: 'Mã giảm giá không tồn tại.' });
    if (w.subtotal() < 299_000) return reply(400, { statusCode: 400, message: 'Đơn tối thiểu 299.000đ để dùng mã này.' });
    w.coupon = code;
    return w.cart();
  });
  api.delete('/cart/coupon', () => {
    w.coupon = null;
    return w.cart();
  });
  api.get('/me/coupons', []);
  api.get('/me/addresses', [CHECKOUT_ADDRESS]);
  api.get('/me/loyalty', CHECKOUT_LOYALTY);
  api.get('/me/wallet', CHECKOUT_WALLET);
  api.post('/checkout/quote', ({ call }) => {
    const b = (call.body ?? {}) as { pointsToUse?: number; itemIds?: string[] };
    return w.quote(b.pointsToUse ?? 0, b.itemIds);
  });
  api.post('/checkout/place-order', ({ call }) => {
    const body = (call.body ?? {}) as Record<string, unknown>;
    w.placedBodies.push(body);
    const bank = body.paymentMethod === 'BANK_TRANSFER';
    const ordered = w.selected(body.itemIds as string[] | undefined);
    const q = w.quote(Number(body.pointsToUse ?? 0), body.itemIds as string[] | undefined);
    const order = makeOrder({
      code: bank ? ORDER_CODE_BANK : ORDER_CODE_COD,
      // Đơn có tiền của Mini App chờ khách xác nhận trong Zalo.
      status: bank || call.headers['x-client-platform'] === 'miniapp' ? 'PENDING_PAYMENT' : 'CONFIRMED',
      paymentMethod: bank ? 'BANK_TRANSFER' : 'COD',
      paymentStatus: 'UNPAID',
      fulfiller: 'TUBU',
      subtotal: q.subtotal,
      discount: q.discount,
      pointsUsed: q.pointsUsed,
      shippingFee: q.shippingFee,
      total: q.total,
      items: ordered.map((l, i) => ({
        id: `oi-${i + 1}`, variationId: l.variationId, productName: l.name, productSlug: l.slug, variationName: 'Mặc định', unitPrice: l.unit,
        quantity: l.qty, backorderedQty: 0, total: l.unit * l.qty, reviewId: null, reviewable: false,
      })),
    });
    w.orders.unshift(order);
    w.lines = w.lines.filter((l) => !ordered.includes(l));
    w.coupon = null;
    return order;
  });
  api.get('/payments/bank-qr/:code', ({ params }) => ({ ...BANK_QR, orderCode: params.code!, memo: params.code! }));
  // Chỉ Mini gọi: Zalo ghi nhận xong thì đơn chờ vào xử lý.
  api.post('/payments/zalo-checkout/sync', ({ call }) => {
    const code = (call.body as { orderCode: string }).orderCode;
    w.orders = w.orders.map((o) => (o.code === code ? { ...o, status: 'CONFIRMED' } : o));
    return { status: 'CONFIRMED' };
  });
  api.get('/orders', () => ({ data: w.orders, meta: { page: 1, limit: 20, total: w.orders.length } }));
  api.get('/orders/:code', ({ params }) => w.orders.find((o) => o.code === params.code) ?? reply(404, { statusCode: 404, message: 'Không tìm thấy đơn.' }));
  api.post('/orders/:code/repurchase', ({ params, call }) => {
    const order = w.orders.find((o) => o.code === params.code);
    const body = (call.body ?? {}) as { items?: { orderItemId: string; quantity: number }[] };
    w.repurchased.push(body);
    const results = (body.items ?? []).map((it) => {
      const oi = order?.items.find((x) => x.id === it.orderItemId);
      if (oi) {
        const found = w.lines.find((l) => l.variationId === oi.variationId);
        if (found) found.qty += it.quantity;
        else w.lines.push({ id: `cart-${oi.variationId}`, variationId: oi.variationId, slug: oi.productSlug ?? '', name: oi.productName, unit: oi.unitPrice, qty: it.quantity });
      }
      return { orderItemId: it.orderItemId, status: 'added', addedQuantity: it.quantity };
    });
    return { ...w.cart(), cart: w.cart(), results };
  });
  api.allowUnmocked('GET /coupons/available', 'GET /me/vouchers');
}

