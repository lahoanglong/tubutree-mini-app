import type { APIRequestContext, Page } from '@playwright/test';
import { makeOrder, publicConfig, reply, type MockApi } from './mock-api';
import { mockWebCheckoutExtras } from './checkout-mocks';
import { assertProductOnCi, singleVariationProduct } from './pdp-product';
import { install, World } from './w148-world';

/**
 * Cửa hàng giả có trạng thái cho cả khách chưa đăng nhập lẫn đã đăng nhập. Báo giá và đơn tính trên MỌI dòng nhận được: trang gửi thừa hay thiếu món
 * thì tổng và đơn lệch ngay, khác với mock chỉ đọc `lines[0]`.
 */
export interface Mon {
  variationId: string;
  slug: string;
  name: string;
  price: number;
  store: 'TUBU' | 'CHODELI';
  detail: object;
}

type Dong = { variationId: string; quantity: number };
type Detail = {
  id: string;
  slug: string;
  name: string;
  variations: { id: string; name: string; stock: number; retailPrice: number; salePrice: number | null }[];
};

export const PHI_GIAO = 19_000;
export const TINH = { code: '84_VN79', name: 'TP. Hồ Chí Minh' };
export const PHUONG = { code: '84_VN7901', name: 'Phường Bến Thành' };
const GUEST_CART_KEY = 'tubu.guestCart.v1';
const STORES = {
  TUBU: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' },
  CHODELI: { kind: 'MERCHANT', storefrontId: 'sf-cho-deli', name: 'Chợ Deli' },
} as const;

/** Món thật của DB e2e (trang sản phẩm dựng ở máy chủ) và hai món bịa: một của Tubu, một của Chợ Deli. Null khi DB chưa có món dùng được. */
export async function baMon(request: APIRequestContext): Promise<{ mua: Mon; cu: Mon; choDeli: Mon } | null> {
  const found = await singleVariationProduct(request, 50, 1);
  assertProductOnCi(found, 'sản phẩm một phân loại còn hàng');
  if (!found) return null;
  const d = found as unknown as Detail;
  const v = d.variations[0]!;
  const fake = (key: string, name: string, price: number, store: Mon['store']): Mon => {
    const variation = { ...v, id: `var-${key}`, name: 'Mặc định', stock: 20, retailPrice: price, salePrice: null };
    const fulfiller = { kind: STORES[store].kind, name: STORES[store].name, shippingFee: null, freeShipFrom: null };
    const detail = { ...d, id: key, slug: key, name, thumbnail: null, images: [], fulfilment: STORES[store].kind, fulfiller, variations: [variation] };
    return { variationId: variation.id, slug: key, name, price, store, detail };
  };
  return {
    mua: { variationId: v.id, slug: d.slug, name: d.name, price: v.salePrice ?? v.retailPrice, store: 'TUBU', detail: d },
    cu: fake('mon-co-san', 'Nước lau sàn có sẵn trong giỏ', 61_000, 'TUBU'),
    choDeli: fake('mon-cho-deli', 'Gà ta Chợ Deli', 83_000, 'CHODELI'),
  };
}

/** Bản sao của một món bịa với mã, tên, giá, tồn riêng. */
export function bienThe(goc: Mon, key: string, name: string, price: number, stock = 20): Mon {
  const d = goc.detail as { variations: object[] };
  const variation = { ...d.variations[0], id: `var-${key}`, stock, retailPrice: price, salePrice: null };
  return { variationId: `var-${key}`, slug: key, name, price, store: goc.store, detail: { ...d, id: key, slug: key, name, variations: [variation] } };
}

export interface CuaHang {
  /** Món còn trong giỏ, theo thứ tự thêm. */
  gio: () => Promise<string[]>;
  /** Các dòng của lệnh đặt đơn đã gửi, kèm tổng khách đã thấy; null khi chưa đặt. */
  don: () => { mon: string[]; tong: number; tongKhachThay: number } | null;
}

export async function moCuaHang(page: Page, api: MockApi, mon: readonly Mon[], coSan: readonly Mon[], dangNhap: boolean): Promise<CuaHang> {
  const of = (variationId: string) => {
    const m = mon.find((x) => x.variationId === variationId);
    if (!m) throw new Error(`Trang gửi món lạ: ${variationId}`);
    return m;
  };
  const price = (lines: readonly Dong[]) => {
    const stores = [...new Set(lines.map((l) => of(l.variationId).store))];
    const sum = (ls: readonly Dong[]) => ls.reduce((s, l) => s + of(l.variationId).price * l.quantity, 0);
    const subtotal = sum(lines);
    const shipments = stores.map((store) => {
      const own = lines.filter((l) => of(l.variationId).store === store);
      return {
        key: store,
        fulfiller: STORES[store],
        itemIds: own.map((l) => `dong-${l.variationId}`),
        subtotal: sum(own),
        discount: 0,
        shippingFee: PHI_GIAO,
        total: sum(own) + PHI_GIAO,
      };
    });
    const shippingFee = PHI_GIAO * stores.length;
    return { subtotal, discount: 0, comboDiscount: 0, shippingFee, total: subtotal + shippingFee, blockedPaymentMethods: {}, shipments };
  };
  const line = (l: Dong) => {
    const m = of(l.variationId);
    return {
      id: `dong-${l.variationId}`, variationId: l.variationId, slug: m.slug, productName: m.name, variationName: 'Mặc định', thumbnail: null,
      unitPrice: m.price, quantity: l.quantity, stock: 20, weight: 300, total: m.price * l.quantity, fulfiller: STORES[m.store],
    };
  };

  let cart: Dong[] = dangNhap ? coSan.map((m) => ({ variationId: m.variationId, quantity: 1 })) : [];
  let placed: ReturnType<CuaHang['don']> = null;
  const place = (lines: Dong[], seen: unknown) => {
    const q = price(lines);
    placed = { mon: lines.map((l) => of(l.variationId).name), tong: q.total, tongKhachThay: Number(seen) };
    return q;
  };

  install(api, new World());
  mockWebCheckoutExtras(api);
  api.get('/config/public', { ...publicConfig(), freeshipThreshold: 9_000_000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true });
  api.get('/geo/provinces', [TINH]);
  api.get('/geo/communes', [PHUONG]);
  for (const m of mon) api.get(`/products/${m.slug}`, m.detail);
  api.allowUnmocked('GET /products/:slug/reviews/can-review', 'POST /coupons/preview', 'GET /flash-sales/me/allowance', 'GET /affiliate/me', 'POST /affiliate/touch', 'POST /events', 'GET /me/wishlist/ids', 'GET /dang-nhap');

  const summary = () => {
    const items = cart.map(line);
    return { items, couponCode: null, subtotal: items.reduce((s, i) => s + i.total, 0), discount: 0, freeship: false, freeshipThreshold: 9_000_000, itemCount: cart.reduce((s, l) => s + l.quantity, 0) };
  };
  const picked = (itemIds?: string[]) => (itemIds ? cart.filter((l) => itemIds.includes(`dong-${l.variationId}`)) : cart);
  api.get('/cart', summary);
  api.post('/cart/items', ({ call }) => {
    const b = call.body as Dong;
    const had = cart.find((l) => l.variationId === b.variationId);
    if (had) had.quantity += b.quantity;
    else cart.push({ variationId: b.variationId, quantity: b.quantity });
    return summary();
  });
  api.post('/checkout/quote', ({ call }) => ({
    ...price(picked((call.body as { itemIds?: string[] }).itemIds)),
    pointsUsed: 0, pointsDiscount: 0, pointsMax: 0, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0,
  }));
  api.post('/checkout/place-order', ({ call }) => {
    const b = call.body as { itemIds?: string[]; expectedTotal?: number };
    const lines = picked(b.itemIds);
    const q = place(lines, b.expectedTotal);
    cart = cart.filter((l) => !lines.includes(l));
    return makeOrder({ code: 'TUBU-THU-1', status: 'CONFIRMED', paymentMethod: 'COD', paymentStatus: 'UNPAID', fulfiller: 'TUBU', subtotal: q.subtotal, discount: 0, shippingFee: q.shippingFee, total: q.total });
  });

  api.post('/checkout/guest/quote', ({ call }) => {
    const { lines } = call.body as { lines: Dong[] };
    return { ...price(lines), flashNotice: false, codMax: 500_000, items: lines.map(line) };
  });
  api.post('/checkout/guest/orders', ({ call }) => {
    const b = call.body as { lines: Dong[]; expectedTotal: number };
    const q = place(b.lines, b.expectedTotal);
    return { code: 'TUBU-THU-1', status: 'CONFIRMED', paymentMethod: 'COD', total: q.total, codes: ['TUBU-THU-1'], keyAccepted: true };
  });
  api.get('/checkout/guest/orders/:code', reply(404, { statusCode: 404, message: 'Không tìm thấy đơn hàng.' }));

  if (dangNhap) {
    await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  } else {
    const lines = coSan.map((m, i) => ({ variationId: m.variationId, slug: m.slug, quantity: 1, addedAt: i + 1 }));
    // Script này chạy lại ở mỗi lần tải trang: chỉ gieo một lần để không trả lại món khách vừa mua xong.
    await page.addInitScript(
      ([k, value]) => {
        if (sessionStorage.getItem('gieo-gio')) return;
        sessionStorage.setItem('gieo-gio', '1');
        localStorage.setItem(k!, value!);
      },
      [GUEST_CART_KEY, JSON.stringify(lines)],
    );
    await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
  }

  return {
    don: () => placed,
    gio: async () => {
      const ids = dangNhap
        ? cart.map((l) => l.variationId)
        : await page.evaluate((k) => (JSON.parse(localStorage.getItem(k) ?? '[]') as Dong[]).map((l) => l.variationId), GUEST_CART_KEY);
      return ids.map((id) => of(id).name);
    },
  };
}
