import { collectRoutes, type RouteRow } from './authz-matrix.testkit';

/**
 * Quét giới hạn tốc độ của route công khai (P-T-262). Trần chung toàn app: 300 request/phút mỗi route (AppThrottlerGuard, khoá theo userId hoặc IP).
 * Route nhạy cảm (đăng nhập, OTP, gửi form, tra đơn, tạo đơn khách, AI tốn phí) phải có @Throttle riêng chặt hơn; @SkipThrottle chỉ dành cho
 * máy chủ-máy chủ có secret/chữ ký riêng. Mọi danh sách dưới là bản chụp đã duyệt: thêm route công khai mới mà không khai trần sẽ làm test đỏ.
 */

/** Route @SkipThrottle (không đếm): webhook và cầu nội bộ, đều tự xác thực bằng secret/chữ ký trong handler hoặc guard riêng. */
const SKIP_THROTTLE_ALLOWED = [
  'POST /integrations/mss/admin-command/order.confirm_payment',
  'POST /integrations/mss/admin-command/order.staff_note',
  'POST /integrations/mss/admin-command/order.status',
  'GET /integrations/mss/customer-orders',
  'POST /integrations/mss/catalog-changed',
  'POST /integrations/mss/internal/mss/catalog-sync',
  'POST /integrations/mss/order-event-results',
  'POST /integrations/mss/order-status',
  'POST /internal/zalo-bridge/events',
  'POST /webhooks/accesstrade',
  'POST /webhooks/cashback/:provider',
  'POST /webhooks/gomdon',
  'POST /webhooks/gomdon/:token',
  'POST /webhooks/pancake',
  'POST /webhooks/zalo-checkout',
  'POST /webhooks/zalo-checkout/notify',
  'POST /webhooks/zalo-miniapp',
  'POST /webhooks/zalo-oa',
  'POST /webhooks/zalopay',
];

/** Route ghi (không phải GET) công khai chỉ chịu trần chung 300/phút. */
const WRITE_ON_GLOBAL_ONLY: string[] = [];

/** Route GET công khai chỉ chịu trần chung 300/phút (đọc dữ liệu công khai, tìm kiếm, ảnh): bản chụp đã duyệt. */
const GET_ON_GLOBAL_ONLY = [
  'GET /articles',
  'GET /articles/:slug',
  'GET /articles/:slug/comments',
  'GET /articles/comments/counts',
  'GET /articles/for-product/:productSlug',
  'GET /articles/public-redirects',
  'GET /articles/public-slugs',
  'GET /articles/topics',
  'GET /articles/topics/:topicSlug',
  'GET /brand/public/:slug',
  'GET /brand/public/:slug/products',
  'GET /brand/public/:slug/reviews',
  'GET /brands',
  'GET /bundles/combos',
  'GET /bundles/gift-landing',
  'GET /bundles/green-box',
  'GET /bundles/tet-gift-sets',
  'GET /campaigns',
  'GET /campaigns/:slug',
  'GET /campaigns/:slug/products',
  'GET /campaigns/public-slugs',
  'GET /campaigns/sale-1212',
  'GET /campaigns/holiday-landing',
  'GET /campaigns/tet-landing',
  'GET /cashback/merchants',
  'GET /catalog/refill-pairs',
  'GET /catalog/refill-pairs/landing',
  'GET /categories',
  'GET /clips',
  'GET /clips/:id',
  'GET /clips/home',
  'GET /clips/public-ids',
  'GET /config/legal/:loai',
  'GET /config/public',
  'GET /config/time',
  'GET /event-quests/:slug',
  'GET /eco-home-quiz',
  'GET /event-wheel/active',
  'GET /event-wheel/events/:slug',
  'GET /faqs',
  'GET /feed/public-preview',
  'GET /flash-sales/active',
  'GET /flash-sales/slots',
  'GET /flash-sales/slots/:id/items',
  'GET /flash-sales/upcoming',
  'GET /game/leaderboard',
  'GET /game/matcher',
  'GET /game/matcher/status',
  'GET /game/mini/today',
  'GET /game/season',
  'GET /game/season/leaderboard',
  'GET /geo/communes',
  'GET /geo/provinces',
  'GET /green-corner',
  'GET /group-buy',
  'GET /group-buy/:id',
  'GET /health',
  'GET /home',
  'GET /products',
  'GET /products/:productId/marketplace-links',
  'GET /products/:slug',
  'GET /products/:slug/bought-together',
  'GET /products/:slug/bundles',
  'GET /products/:slug/compare',
  'GET /products/:slug/questions',
  'GET /products/:slug/related',
  'GET /products/:slug/reviews',
  'GET /products/facets',
  'GET /products/merchant-feed',
  'GET /products/viewed-picks',
  'GET /products/refill-shelf',
  'GET /restock-alerts',
  'GET /returns/:id/images/:index',
  'GET /reviews/:id/images/:index',
  'GET /search/discover',
  'GET /search/popular',
  'GET /search/suggest',
  'GET /storefront/by-host',
  'GET /storefront/public-list',
  'GET /storefront/public/:slug',
  'GET /meal-kits',
  'GET /upsell/freeship',
  'GET /waste/catalogue',
  'GET /waste/rules',
  'GET /waste/warehouses',
];

const key = (r: RouteRow) => `${r.httpMethod} ${r.path}`;
const perMinute = (r: RouteRow): number | null => {
  const t = r.throttle.default;
  return t && t.limit !== null && t.ttl !== null ? (t.limit * 60_000) / t.ttl : null;
};

let pub: RouteRow[] = [];
beforeAll(async () => {
  pub = (await collectRoutes()).rows.filter((r) => r.access === 'PUBLIC');
}, 600_000);

describe('quét giới hạn tốc độ route công khai', () => {
  it('route @SkipThrottle công khai khớp bản chụp (chỉ webhook và cầu nội bộ)', () => {
    expect([...new Set(pub.filter((r) => r.skipThrottle.includes('default')).map(key))].sort()).toEqual([...SKIP_THROTTLE_ALLOWED].sort());
  });

  it('route ghi công khai chỉ chịu trần chung khớp bản chụp (hiện không còn route nào: đăng xuất đã có trần riêng)', () => {
    const now = pub.filter((r) => r.httpMethod !== 'GET' && !r.throttle.default && !r.skipThrottle.includes('default')).map(key);
    expect([...new Set(now)].sort()).toEqual([...WRITE_ON_GLOBAL_ONLY].sort());
  });

  it('route GET công khai chỉ chịu trần chung khớp bản chụp', () => {
    const now = pub.filter((r) => r.httpMethod === 'GET' && !r.throttle.default && !r.skipThrottle.includes('default')).map(key);
    expect([...new Set(now)].sort()).toEqual([...GET_ON_GLOBAL_ONLY].sort());
  });

  it('mọi route ghi công khai có trần riêng không quá 60 lần/phút (trừ webhook SkipThrottle và đăng xuất)', () => {
    const over = pub.filter((r) => r.httpMethod !== 'GET' && r.throttle.default).filter((r) => (perMinute(r) ?? Infinity) > 60);
    expect(over.map((r) => `${key(r)} ${perMinute(r)}/phút`)).toEqual([]);
  });

  it('đăng nhập, refresh và OTP (/auth/*): @AuthThrottle, tối đa 10 lần/phút theo định danh và 30 lần/phút theo IP', () => {
    const auth = pub.filter((r) => r.httpMethod === 'POST' && r.path.startsWith('/auth/') && r.path !== '/auth/logout');
    expect(auth.length).toBeGreaterThanOrEqual(9);
    for (const r of auth) {
      expect(`${key(r)} ${r.customThrottle.join(',')}`).toContain('AuthThrottle');
      expect(perMinute(r)).toBeLessThanOrEqual(10);
      expect(r.throttle.authIp?.limit).toBeLessThanOrEqual(30);
    }
  });

  it.each(['lookup', 'cancel'])('tra và huỷ đơn khách bằng SĐT (%s): thêm trần theo SĐT 10 lần mỗi 15 phút dùng chung mọi IP', (route) => {
    const lookup = pub.find((r) => key(r) === `POST /checkout/guest/${route}`)!;
    expect(lookup.customThrottle).toEqual(expect.arrayContaining(['AuthThrottle', 'LookupThrottle']));
    expect(lookup.throttle.lookupPhone).toEqual({ limit: 10, ttl: 900_000 });
  });

  it('đặt đơn khách vãng lai và AI gợi ý quà (tốn phí) có trần chặt', () => {
    const find = (k: string) => pub.find((r) => key(r) === k)!;
    expect(perMinute(find('POST /checkout/guest/orders'))).toBeLessThanOrEqual(10);
    expect(perMinute(find('POST /restock-alerts/guest'))).toBeLessThanOrEqual(6);
    expect(perMinute(find('POST /cart-shares'))).toBeLessThanOrEqual(10);
    expect(perMinute(find('POST /bundles/ai-gift-combo'))).toBeLessThanOrEqual(20);
    expect(perMinute(find('POST /checkout/guest/orders/:code/switch-to-cod'))).toBeLessThanOrEqual(10);
    expect(perMinute(find('POST /checkout/guest/orders/:code/reviews'))).toBeLessThanOrEqual(10);
    expect(perMinute(find('POST /checkout/guest/orders/:code/invite'))).toBeLessThanOrEqual(10);
  });

  it('nhận báo cáo CSP và sự kiện phân tích công khai có trần riêng, không chỉ trần chung', () => {
    for (const k of ['POST /csp-report', 'POST /events/web', 'POST /events/web/beacon', 'POST /content-events', 'POST /affiliate/click']) {
      const r = pub.find((x) => key(x) === k)!;
      expect(perMinute(r)).toBeLessThanOrEqual(60);
    }
  });
});
