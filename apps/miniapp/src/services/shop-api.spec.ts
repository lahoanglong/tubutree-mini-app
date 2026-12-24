import { describe, it, expect, expectTypeOf, vi, beforeEach, afterEach } from 'vitest';

const loadTouch = vi.hoisted(() => vi.fn());
vi.mock('./first-touch', () => ({ loadFirstTouch: loadTouch }));
vi.mock('./api', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../store/storefront-context', () => ({ useStorefrontContext: { getState: vi.fn(() => ({ kind: 'ctv', slug: null })) } }));

import { api } from './api';
import { HttpError } from './http';
import { useStorefrontContext } from '../store/storefront-context';
import { armHomeFeed, disarmHomeFeed } from './home-feed';
import {
  addToCart,
  cancelOrder,
  applyCoupon,
  getCart,
  catalogParams,
  createReview,
  fetchCatalog,
  fetchCategories,
  fetchForYou,
  fetchHasAnyOrder,
  fetchOrders,
  fetchPurchasedItems,
  fetchReviews,
  normalizeRepurchaseResponse,
  placeOrder,
  repurchaseOrder,
  type CartSummary,
} from './shop-api';

const get = api.get as unknown as ReturnType<typeof vi.fn>;
const post = api.post as unknown as ReturnType<typeof vi.fn>;
const CART: CartSummary = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 200000, itemCount: 0 };

describe('shop-api — buy-flow 4a', () => {
  beforeEach(() => vi.clearAllMocks());

  it('normalizeRepurchaseResponse: API v2 (giỏ top-level + results) → { cart, results }', () => {
    const results = [{ orderItemId: 'i1', status: 'added' as const, addedQuantity: 1 }];
    expect(normalizeRepurchaseResponse({ ...CART, results })).toEqual({ cart: CART, results, legacy: false });
  });

  it('normalizeRepurchaseResponse: API v2 thật ({...giỏ, cart, results}) → cart đúng bằng giỏ, không lồng khoá cart', () => {
    const results = [{ orderItemId: 'i1', status: 'added' as const, addedQuantity: 1 }];
    const r = normalizeRepurchaseResponse({ ...CART, cart: CART, results } as CartSummary & { results: typeof results });
    expect(r.cart).toEqual(CART);
    expect(r.cart).not.toHaveProperty('cart');
    expect(r).toEqual({ cart: CART, results, legacy: false });
  });

  it('normalizeRepurchaseResponse: API cũ (chỉ giỏ) → legacy=true, results rỗng', () => {
    expect(normalizeRepurchaseResponse(CART)).toEqual({ cart: CART, results: [], legacy: true });
  });

  it('repurchaseOrder gửi body items + addSource', async () => {
    post.mockResolvedValue({ data: { ...CART, cart: CART, results: [] } });
    const r = await repurchaseOrder('TUBU1', { items: [{ orderItemId: 'i1', quantity: 2 }], addSource: 'repurchase' });
    expect(r).toEqual({ cart: CART, results: [], legacy: false });
    expect(post).toHaveBeenCalledWith('/orders/TUBU1/repurchase', { items: [{ orderItemId: 'i1', quantity: 2 }], addSource: 'repurchase' });
  });

  it('addToCart chỉ gửi addSource khi có', async () => {
    post.mockResolvedValue({ data: CART });
    await addToCart('v1', 1);
    expect(post).toHaveBeenLastCalledWith('/cart/items', { variationId: 'v1', quantity: 1 }, {});
    await addToCart('v1', 2, 'repurchase');
    expect(post).toHaveBeenLastCalledWith('/cart/items', { variationId: 'v1', quantity: 2, addSource: 'repurchase' }, {});
  });

  describe('fetchHasAnyOrder (quà khách mới của tài khoản khách)', () => {
    afterEach(() => {
      disarmHomeFeed();
      get.mockReset();
    });

    it('Trang chủ đang mở và /home/me có hasOrders: lấy từ đó, không gọi /orders', async () => {
      get.mockImplementation(async (path: string) => (path === '/home/me' ? { data: { hasOrders: true } } : { data: {} }));
      armHomeFeed(() => 'u1:g');
      expect(await fetchHasAnyOrder()).toBe(true);
      expect(get.mock.calls.map((c) => c[0])).toEqual(['/home/me']);
    });

    it('hasOrders=false vẫn là câu trả lời (không lùi về /orders)', async () => {
      get.mockImplementation(async (path: string) => (path === '/home/me' ? { data: { hasOrders: false } } : { data: {} }));
      armHomeFeed(() => 'u1:g');
      expect(await fetchHasAnyOrder()).toBe(false);
      expect(get.mock.calls.map((c) => c[0])).toEqual(['/home/me']);
    });

    it('API cũ không có hasOrders, hay Trang chủ chưa mở: lùi về GET /orders trang đầu limit 1 như trước', async () => {
      get.mockImplementation(async (path: string) => (path === '/home/me' ? { data: { forYou: [] } } : { data: { data: [{ code: 'T1' }], meta: { page: 1, limit: 1, total: 1 } } }));
      armHomeFeed(() => 'u1:g');
      expect(await fetchHasAnyOrder()).toBe(true);
      expect(get).toHaveBeenLastCalledWith('/orders', { params: { page: 1, limit: 1 } });
      disarmHomeFeed();
      get.mockReset().mockResolvedValue({ data: { data: [], meta: { page: 1, limit: 1, total: 0 } } });
      expect(await fetchHasAnyOrder()).toBe(false);
      expect(get).toHaveBeenCalledWith('/orders', { params: { page: 1, limit: 1 } });
    });
  });

  it('fetchOrders đơn đang giao trang đầu limit 1 (Trang chủ, chat): gọi thẳng /orders, không đợi khối /home/me', async () => {
    get.mockResolvedValue({ data: { data: [], meta: { page: 1, limit: 1, total: 0 } } });
    await fetchOrders({ status: 'SHIPPING' }, 1, 1);
    expect(get).toHaveBeenLastCalledWith('/orders', { params: { status: 'SHIPPING', page: 1, limit: 1 } });
  });

  it('fetchOrders: status thắng group; không lọc → chỉ page/limit', async () => {
    get.mockResolvedValue({ data: { data: [], meta: { page: 1, limit: 20, total: 0 } } });
    await fetchOrders({ group: 'processing' }, 1, 20);
    expect(get).toHaveBeenLastCalledWith('/orders', { params: { group: 'processing', page: 1, limit: 20 } });
    await fetchOrders({ status: 'SHIPPING', group: 'closed' }, 2, 10);
    expect(get).toHaveBeenLastCalledWith('/orders', { params: { status: 'SHIPPING', page: 2, limit: 10 } });
    await fetchOrders();
    expect(get).toHaveBeenLastCalledWith('/orders', { params: { page: 1, limit: 20 } });
  });

  it('fetchOrders: q cắt khoảng trắng đi cùng bộ lọc; chuỗi trắng bị bỏ', async () => {
    get.mockResolvedValue({ data: { data: [], meta: { page: 1, limit: 20, total: 0 } } });
    await fetchOrders({ status: 'DELIVERED', q: ' dau goi ' }, 1, 20);
    expect(get).toHaveBeenLastCalledWith('/orders', { params: { status: 'DELIVERED', q: 'dau goi', page: 1, limit: 20 } });
    await fetchOrders({ group: 'closed', q: '   ' }, 1, 20);
    expect(get).toHaveBeenLastCalledWith('/orders', { params: { group: 'closed', page: 1, limit: 20 } });
  });

  it('fetchPurchasedItems chuyển params', async () => {
    get.mockResolvedValue({ data: { items: [], nextCursor: null } });
    await fetchPurchasedItems({ variationId: 'v1', limit: 1 });
    expect(get).toHaveBeenCalledWith('/me/purchased-items', { params: { variationId: 'v1', limit: 1 } });
  });
});

describe('shop-api — buy-flow 4b', () => {
  beforeEach(() => vi.clearAllMocks());
  const PAGE = { data: [], meta: { page: 1, limit: 30, total: 0 } };
  const badRequest = () => Object.assign(new Error('400'), { isHttpError: true, response: { status: 400 } });

  it('catalogParams (W131): use/scent là tham số mở rộng, chỉ gửi khi có', () => {
    expect(catalogParams({ page: 1, limit: 20, use: 'giat,rua-tay', scent: 'cam' })).toEqual({ page: 1, limit: 20, use: 'giat,rua-tay', scent: 'cam' });
    expect(catalogParams({ page: 1, limit: 20 })).toEqual({ page: 1, limit: 20 });
  });

  it('catalogParams: chỉ gửi tham số có giá trị; q được trim; inStock=true; không gửi inStock=false', () => {
    expect(catalogParams({ page: 1, limit: 30 })).toEqual({ page: 1, limit: 30 });
    expect(catalogParams({ page: 2, limit: 30, q: '  nước ', sort: 'best_seller', brand: 'Tubu', category: 'cat-a', segment: 'eco', minPrice: 0, maxPrice: 200000, inStock: true, minRating: 4 })).toEqual({
      page: 2, limit: 30, q: 'nước', sort: 'best_seller', brand: 'Tubu', category: 'cat-a', segment: 'eco', minPrice: 0, maxPrice: 200000, inStock: 'true', minRating: 4,
    });
    expect(catalogParams({ page: 1, limit: 30, q: '   ', inStock: false })).toEqual({ page: 1, limit: 30 });
  });

  it('fetchCatalog: thành công → filtersIgnored=false', async () => {
    get.mockResolvedValue({ data: PAGE });
    await expect(fetchCatalog({ page: 1, limit: 30, minPrice: 100000 })).resolves.toEqual({ ...PAGE, filtersIgnored: false });
    expect(get).toHaveBeenCalledWith('/products', { params: { page: 1, limit: 30, minPrice: 100000 } });
  });

  it('fetchCatalog: API cũ trả 400 vì tham số mới → gọi lại KHÔNG có minPrice/maxPrice/inStock/minRating, filtersIgnored=true', async () => {
    get.mockRejectedValueOnce(badRequest()).mockResolvedValueOnce({ data: PAGE });
    const r = await fetchCatalog({ page: 1, limit: 30, q: 'nuoc', sort: 'best_seller', minPrice: 1, maxPrice: 2, inStock: true, minRating: 4 });
    expect(r.filtersIgnored).toBe(true);
    expect(get).toHaveBeenLastCalledWith('/products', { params: { page: 1, limit: 30, q: 'nuoc', sort: 'best_seller' } });
  });

  it('fetchCatalog: 400 khi KHÔNG có tham số mới → ném lỗi thật (không nuốt)', async () => {
    get.mockRejectedValueOnce(badRequest());
    await expect(fetchCatalog({ page: 1, limit: 30, q: 'nuoc' })).rejects.toThrow('400');
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('fetchCatalog: 500 khi có tham số mới → ném lỗi (chỉ 400 mới lùi)', async () => {
    get.mockRejectedValueOnce(Object.assign(new Error('500'), { isHttpError: true, response: { status: 500 } }));
    await expect(fetchCatalog({ page: 1, limit: 30, inStock: true })).rejects.toThrow('500');
  });

  it('catalogParams gửi onSale/hasRefill ("Đang ưu đãi", "Có bản Refill") khi bật; API cũ trả 400 thì gọi lại không kèm chúng', async () => {
    expect(catalogParams({ page: 1, limit: 20, onSale: true, hasRefill: true })).toEqual({ page: 1, limit: 20, onSale: 'true', hasRefill: 'true' });
    expect(catalogParams({ page: 1, limit: 20, onSale: false, hasRefill: false })).toEqual({ page: 1, limit: 20 });
    get.mockRejectedValueOnce(badRequest()).mockResolvedValueOnce({ data: PAGE });
    const r = await fetchCatalog({ page: 1, limit: 20, onSale: true, hasRefill: true, brand: 'Tubu' });
    expect(r.filtersIgnored).toBe(true);
    expect(get).toHaveBeenLastCalledWith('/products', { params: { page: 1, limit: 20, brand: 'Tubu' } });
  });

  it('catalogParams gửi seed (ngày VN) khi có; fetchCatalog gặp 400 thì gọi lại không kèm seed', async () => {
    expect(catalogParams({ page: 1, limit: 20, seed: '20261101' })).toEqual({ page: 1, limit: 20, seed: '20261101' });
    get.mockRejectedValueOnce(badRequest()).mockResolvedValueOnce({ data: PAGE });
    const r = await fetchCatalog({ page: 1, limit: 20, seed: '20261101', category: 'cat-a' });
    expect(r.filtersIgnored).toBe(true);
    expect(get).toHaveBeenNthCalledWith(1, '/products', { params: { page: 1, limit: 20, category: 'cat-a', seed: '20261101' } });
    expect(get).toHaveBeenLastCalledWith('/products', { params: { page: 1, limit: 20, category: 'cat-a' } });
  });

  it('fetchForYou: gửi seed; API cũ trả 400 thì gọi lại không kèm seed; không seed thì không gửi gì', async () => {
    get.mockResolvedValueOnce({ data: [] });
    await fetchForYou({ seed: '20261101' });
    expect(get).toHaveBeenLastCalledWith('/products/for-you', { params: { seed: '20261101' } });
    get.mockRejectedValueOnce(badRequest()).mockResolvedValueOnce({ data: [{ id: 'p' }] });
    await expect(fetchForYou({ seed: '20261101' })).resolves.toEqual([{ id: 'p' }]);
    expect(get).toHaveBeenLastCalledWith('/products/for-you');
    get.mockResolvedValueOnce({ data: [] });
    await fetchForYou();
    expect(get).toHaveBeenLastCalledWith('/products/for-you');
  });

  it('fetchForYou: lỗi khác 400 vẫn ném ra', async () => {
    get.mockRejectedValueOnce(Object.assign(new Error('500'), { isHttpError: true, response: { status: 500 } }));
    await expect(fetchForYou({ seed: '20261101' })).rejects.toThrow('500');
  });

  it('fetchCategories gọi GET /categories', async () => {
    get.mockResolvedValue({ data: [{ id: 'cat-a', parentId: null, name: 'A', slug: 'a', image: null, sortOrder: 1, productCount: 3 }] });
    await expect(fetchCategories()).resolves.toHaveLength(1);
    expect(get).toHaveBeenCalledWith('/categories');
  });
});

// PF-6b: POST /products/:slug/reviews trả `{ ...dòng Review, updated }`; pointsEarned là cột của dòng Review nên có thể là 0.
describe('shop-api — createReview', () => {
  beforeEach(() => vi.clearAllMocks());

  it('kiểu trả về khai pointsEarned và updated, khớp response thật (kiểm bằng tsc, không cần ép kiểu ở nơi gọi)', () => {
    type Created = Awaited<ReturnType<typeof createReview>>;
    expectTypeOf<Created['pointsEarned']>().toEqualTypeOf<number | undefined>();
    expectTypeOf<Created['updated']>().toEqualTypeOf<boolean | undefined>();
  });

  it('đánh giá luôn gửi kèm đơn: thiếu orderId là lỗi kiểu (máy chủ hiểu lần gửi không kèm đơn là sửa đánh giá mới nhất)', () => {
    expectTypeOf<Parameters<typeof createReview>[1]['orderId']>().toEqualTypeOf<string>();
  });

  it('gửi POST tới /products/:slug/reviews và trả nguyên dữ liệu, pointsEarned = 0 không bị đổi thành thiếu', async () => {
    const data = { id: 'r1', rating: 4, comment: null, images: [], videoUrl: null, createdAt: '2026-10-01T00:00:00.000Z', pointsEarned: 0, updated: false };
    post.mockResolvedValue({ data });
    const r = await createReview('nuoc-rua-chen', { rating: 4, orderId: 'o1' });
    expect(post).toHaveBeenCalledWith('/products/nuoc-rua-chen/reviews', { rating: 4, orderId: 'o1' }, undefined);
    expect(r.pointsEarned).toBe(0);
    expect(r.updated).toBe(false);
  });
});

describe('shop-api — fetchReviews', () => {
  beforeEach(() => vi.clearAllMocks());

  it('gửi bộ lọc của chip cho máy chủ và luôn hỏi lại máy chủ (no-cache) để đánh giá vừa viết hiện ngay', async () => {
    get.mockResolvedValue({ data: { average: 0, count: 0, items: [] } });
    await fetchReviews('nuoc-rua-chen');
    await fetchReviews('nuoc-rua-chen', 1);
    await fetchReviews('nuoc-rua-chen', 'video');
    await fetchReviews('nuoc-rua-chen', 'video', 'MTc2|r99');
    await fetchReviews('nuoc-rua-chen', 'all', 'abc');
    expect(get.mock.calls).toEqual([
      ['/products/nuoc-rua-chen/reviews', { cache: 'no-cache' }],
      ['/products/nuoc-rua-chen/reviews?rating=1', { cache: 'no-cache' }],
      ['/products/nuoc-rua-chen/reviews?hasVideo=true', { cache: 'no-cache' }],
      ['/products/nuoc-rua-chen/reviews?hasVideo=true&cursor=MTc2%7Cr99', { cache: 'no-cache' }],
      ['/products/nuoc-rua-chen/reviews?cursor=abc', { cache: 'no-cache' }],
    ]);
  });
});

describe('shop-api — giỏ gửi gian hàng CTV đang ghi công để máy chủ trừ combo', () => {
  const ctx = useStorefrontContext.getState as unknown as ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.clearAllMocks();
    get.mockResolvedValue({ data: CART });
    post.mockResolvedValue({ data: CART });
  });

  it('gian hàng CTV: getCart và đường trả giỏ kèm storefrontSlug', async () => {
    ctx.mockReturnValue({ kind: 'ctv', slug: 'shop-a' });
    await getCart();
    expect(get).toHaveBeenLastCalledWith('/cart', { params: { storefrontSlug: 'shop-a' } });
    await applyCoupon('XANH10');
    expect(post).toHaveBeenLastCalledWith('/cart/coupon', { code: 'XANH10' }, { params: { storefrontSlug: 'shop-a' } });
  });

  it('trang nhãn hàng hoặc không có gian hàng: không gửi slug (như cũ)', async () => {
    ctx.mockReturnValue({ kind: 'brand', slug: 'visante' });
    await getCart();
    expect(get).toHaveBeenLastCalledWith('/cart', {});
    ctx.mockReturnValue({ kind: 'ctv', slug: null });
    await getCart();
    expect(get).toHaveBeenLastCalledWith('/cart', {});
  });
});

describe('placeOrder — đơn mang nguồn chạm đầu của máy', () => {
  const body = { addressId: 'ad1', paymentMethod: 'COD' };
  const firstTouch = { source: 'facebook', at: '2026-12-23T00:00:00.000Z' };
  const headers = { 'Idempotency-Key': 'k1' };
  beforeEach(() => {
    post.mockReset().mockResolvedValue({ data: { code: 'TB1' } });
    loadTouch.mockReset().mockResolvedValue(firstTouch);
  });

  it('có nguồn: gửi kèm lệnh đặt đơn; không có thì gửi thân như cũ', async () => {
    await placeOrder(body, 'k1');
    expect(post).toHaveBeenLastCalledWith('/checkout/place-order', { ...body, firstTouch }, { headers });
    loadTouch.mockResolvedValue(undefined);
    await placeOrder(body, 'k1');
    expect(post).toHaveBeenLastCalledWith('/checkout/place-order', body, { headers });
  });

  it('API cũ từ chối trường firstTouch: gửi lại một lần không kèm, cùng khoá; lỗi khác thì báo nguyên lỗi', async () => {
    const refused = (message: string) => new HttpError(message, undefined, { status: 400, data: { message } } as never);
    post.mockRejectedValueOnce(refused('Không nhận trường «firstTouch»'));
    await expect(placeOrder(body, 'k1')).resolves.toEqual({ code: 'TB1' });
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith('/checkout/place-order', body, { headers });
    post.mockReset().mockRejectedValue(refused('Hết hàng'));
    await expect(placeOrder(body, 'k1')).rejects.toThrow('Hết hàng');
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('cancelOrder — API cũ chưa nhận lý do huỷ', () => {
  beforeEach(() => vi.clearAllMocks());
  const reason = { cancelReasonCode: 'CHANGED_MIND' } as never;

  it('400 «Không nhận trường cancelReasonCode» → gửi lại một lần không kèm lý do', async () => {
    post
      .mockRejectedValueOnce(new HttpError('x', undefined, { status: 400, data: { message: 'Không nhận trường «cancelReasonCode».' } }))
      .mockResolvedValueOnce({ data: { code: 'T1' } });
    await expect(cancelOrder('T1', { refundMethod: 'WALLET' }, reason)).resolves.toEqual({ code: 'T1' });
    expect(post).toHaveBeenNthCalledWith(1, '/orders/T1/cancel', { refundMethod: 'WALLET', cancelReasonCode: 'CHANGED_MIND' });
    expect(post).toHaveBeenNthCalledWith(2, '/orders/T1/cancel', { refundMethod: 'WALLET' });
  });

  it('400 với message là MẢNG (dạng thật của bộ kiểm tra dữ liệu API) → vẫn gửi lại không kèm lý do', async () => {
    post
      .mockRejectedValueOnce(new HttpError('x', undefined, { status: 400, data: { message: ['Không nhận trường «cancelReasonCode».'] } }))
      .mockResolvedValueOnce({ data: { code: 'T1' } });
    await expect(cancelOrder('T1', undefined, reason)).resolves.toEqual({ code: 'T1' });
    expect(post).toHaveBeenNthCalledWith(2, '/orders/T1/cancel', {});
  });

  it('lỗi 400 khác, hoặc không có lý do → không gửi lại', async () => {
    post.mockRejectedValue(new HttpError('x', undefined, { status: 400, data: { message: 'Đơn đã giao.' } }));
    await expect(cancelOrder('T1', undefined, reason)).rejects.toBeInstanceOf(HttpError);
    expect(post).toHaveBeenCalledTimes(1);
    post.mockClear();
    post.mockRejectedValue(new HttpError('x', undefined, { status: 400, data: { message: 'Không nhận trường «cancelReasonCode».' } }));
    await expect(cancelOrder('T1')).rejects.toBeInstanceOf(HttpError);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
