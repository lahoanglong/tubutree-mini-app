import { collectRoutes, type RouteRow } from './authz-matrix.testkit';

/**
 * Ma trận quyền API (P-T-256). Đọc metadata THẬT của mọi controller (không dựng app): @Public, @Roles, @AllowStaff, guard riêng.
 * JwtAuthGuard toàn app bắt đăng nhập mọi route không @Public; RolesGuard chỉ chặn khi route có @Roles.
 *
 * Route @Public KHÔNG có guard riêng đã được đọc tay: tự xác thực trong handler (Bearer secret của cầu Zalo, chữ ký/MAC của webhook,
 * khoá x-order-key của đơn khách vãng lai, mã phiên bản `v` của ảnh trả hàng). Danh sách dưới là bản chụp có chủ ý: thêm một route
 * @Public mới sẽ làm test đỏ cho tới khi người thêm đọc và thêm vào đây.
 */
const PUBLIC_ROUTES = [
  'GET /articles',
  'GET /articles/:slug',
  'GET /articles/:slug/comments',
  'GET /articles/comments/counts',
  'GET /articles/for-product/:productSlug',
  'GET /articles/public-redirects',
  'GET /articles/public-slugs',
  'GET /articles/topics',
  'GET /articles/topics/:topicSlug',
  'GET /auth/google/start',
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
  'GET /cart-shares/:code',
  'GET /cashback/merchants',
  'GET /catalog/refill-pairs',
  'GET /catalog/refill-pairs/landing',
  'GET /categories',
  'GET /checkout/guest/orders/:code',
  'GET /checkout/guest/orders/:code/bank-qr',
  'GET /checkout/guest/orders/:code/reorder',
  'GET /checkout/shipping-estimate',
  'GET /clips',
  'GET /clips/:id',
  'GET /clips/home',
  'GET /clips/public-ids',
  'GET /config/legal/:loai',
  'GET /config/public',
  'GET /config/time',
  'GET /coupons/collectable',
  'GET /event-quests/:slug',
  'GET /eco-home-quiz',
  'GET /event-wheel/active',
  'GET /event-wheel/events/:slug',
  'GET /event-wheel/events/:slug/share/:spinId',
  'GET /faqs',
  'GET /feed/posts/:id/images/:index',
  'GET /feed/public-preview',
  'GET /flash-sales/active',
  'GET /flash-sales/slots',
  'GET /flash-sales/slots/:id/items',
  'GET /flash-sales/upcoming',
  'GET /game/album',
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
  // Không JWT nhưng bắt buộc header x-health-token khớp HEALTH_DEEP_TOKEN; chưa đặt biến thì 404.
  'GET /health/deep',
  'GET /home',
  'GET /img',
  'GET /integrations/mss/customer-orders',
  'GET /loyalty/preview',
  'GET /products',
  'GET /products/:productId/marketplace-links',
  'POST /products/:productId/marketplace-clicks',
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
  'GET /public-image/:kind/:id/:slot',
  'GET /restock-alerts',
  'GET /returns/:id/images/:index',
  'GET /reviews/:id/images/:index',
  'GET /search/discover',
  'GET /search/popular',
  'GET /search/suggest',
  'GET /short-links/resolve/:code',
  'GET /storefront/by-host',
  'GET /storefront/image/:id/:kind',
  'GET /storefront/public-list',
  'GET /storefront/public/:slug',
  'GET /meal-kits',
  'GET /upsell/freeship',
  'GET /waste/catalogue',
  'GET /waste/rules',
  'GET /waste/warehouses',
  'POST /affiliate/click',
  'POST /ai-advisor/flower-pick',
  'POST /ai-advisor/meal-kit',
  'POST /auth/email-otp/request',
  'POST /auth/email-otp/verify',
  'POST /auth/google/callback',
  'POST /auth/guest',
  'POST /auth/logout',
  'POST /auth/phone-otp/request',
  'POST /auth/phone-otp/verify',
  'POST /auth/refresh',
  'POST /auth/zalo-mini-app',
  'POST /auth/zalo-oauth',
  'POST /b2b-gifting/inquiries',
  'POST /bundles/ai-gift-combo',
  'POST /cart-shares',
  'POST /checkout/guest/cancel',
  'POST /checkout/guest/lookup',
  'POST /checkout/guest/orders',
  'POST /checkout/guest/orders/:code/invite',
  'POST /checkout/guest/orders/:code/reviews',
  'POST /checkout/guest/orders/:code/switch-to-cod',
  'POST /checkout/guest/quote',
  'POST /content-events',
  'POST /csp-report',
  'POST /events/web',
  'POST /events/web/beacon',
  'POST /external-points/guest-claims',
  'POST /external-points/guest-photo-claims',
  'POST /game/album/review/start',
  'POST /game/album/review/submit',
  'POST /game/arcade-start',
  'POST /game/matcher/result',
  'POST /game/mini/:game/start',
  'POST /game/mini/:game/submit',
  'POST /integrations/mss/admin-command/order.confirm_payment',
  'POST /integrations/mss/admin-command/order.staff_note',
  'POST /integrations/mss/admin-command/order.status',
  'POST /integrations/mss/catalog-changed',
  'POST /integrations/mss/internal/mss/catalog-sync',
  'POST /integrations/mss/order-event-results',
  'POST /integrations/mss/order-status',
  'POST /internal/zalo-bridge/events',
  'POST /restock-alerts/guest',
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

/** Route tên admin/nội bộ nhưng cố ý @Public vì dùng chữ ký/secret riêng (không phải người dùng). */
const INTERNAL_PUBLIC_ALLOWED = new Set([
  'POST /integrations/mss/internal/mss/catalog-sync',
  'POST /internal/zalo-bridge/events',
  'POST /integrations/mss/admin-command/order.confirm_payment',
  'POST /integrations/mss/admin-command/order.staff_note',
  'POST /integrations/mss/admin-command/order.status',
]);

const key = (r: RouteRow) => `${r.httpMethod} ${r.path}`;
const ADMINISH = /(^|\/)(admin|ops|internal|staff|cron)(\/|$)/;
/** Tiền và dữ liệu khách: @Public chỉ khi nằm trong bản chụp đã duyệt ở trên. */
const SENSITIVE = /(^|\/)(wallet|orders|dealer|me|admin|cart|users|payments)(\/|$)/;

let rows: RouteRow[] = [];
let failed: { file: string; error: string }[] = [];
beforeAll(async () => {
  ({ rows, failed } = await collectRoutes());
}, 600_000);

describe('ma trận quyền API', () => {
  it('đọc được metadata của mọi file controller (không file nào lỗi khi nạp)', () => {
    expect(failed).toEqual([]);
    expect(rows.length).toBeGreaterThan(800);
  });

  it('mọi route thuộc đúng một nhóm: PUBLIC, ROLES (@Roles) hoặc AUTH_ONLY (chỉ cần đăng nhập)', () => {
    for (const r of rows) {
      expect(['PUBLIC', 'ROLES', 'AUTH_ONLY']).toContain(r.access);
      if (r.access === 'ROLES') expect(r.roles.length).toBeGreaterThan(0);
      if (r.access === 'PUBLIC') expect(r.roles).toEqual([]);
    }
  });

  it('@AllowStaff không bao giờ đứng một mình: không có @Roles thì RolesGuard bỏ qua và route mở cho mọi người đăng nhập', () => {
    expect(rows.filter((r) => r.allowStaff.length > 0 && r.roles.length === 0).map(key)).toEqual([]);
  });

  it('route admin/ops/nội bộ phải có @Roles; ngoại lệ duy nhất là các route máy chủ-máy chủ có secret/chữ ký riêng (cầu nối, catalog-sync, lệnh MSS HMAC)', () => {
    const bad = rows.filter((r) => (ADMINISH.test(r.path) || /admin|ops|staff|internal/i.test(r.controller)) && r.access !== 'ROLES' && !INTERNAL_PUBLIC_ALLOWED.has(key(r)));
    expect(bad.map(key)).toEqual([]);
  });

  it('route admin chỉ mở cho ADMIN/STAFF, không cho khách, CTV hay đại lý', () => {
    const bad = rows.filter((r) => /(^|\/)admin(\/|$)/.test(r.path) && r.roles.some((x) => x !== 'ADMIN' && x !== 'STAFF'));
    expect(bad.map((r) => `${key(r)} ${r.roles.join(',')}`)).toEqual([]);
  });

  it('danh sách @Public khớp bản chụp đã duyệt (thêm hay bớt route công khai đều phải sửa test có chủ ý)', () => {
    const now = [...new Set(rows.filter((r) => r.access === 'PUBLIC').map(key))].sort();
    expect(now).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('route @Public chạm nhóm tiền/dữ liệu khách chỉ là các route khách vãng lai đã duyệt', () => {
    const touching = rows.filter((r) => r.access === 'PUBLIC' && SENSITIVE.test(r.path)).map(key).sort();
    expect(touching).toEqual([
      'GET /checkout/guest/orders/:code',
      'GET /checkout/guest/orders/:code/bank-qr',
      'GET /checkout/guest/orders/:code/reorder',
      'POST /checkout/guest/orders',
      'POST /checkout/guest/orders/:code/invite',
      'POST /checkout/guest/orders/:code/reviews',
      'POST /checkout/guest/orders/:code/switch-to-cod',
    ]);
  });

  it('route ghi (POST/PUT/PATCH/DELETE) @Public không có guard riêng đều nằm trong bản chụp đã duyệt', () => {
    const unguarded = rows.filter((r) => r.access === 'PUBLIC' && r.guards.length === 0 && r.httpMethod !== 'GET');
    for (const r of unguarded) expect(PUBLIC_ROUTES).toContain(key(r));
  });

  it('không có hai route trùng phương thức và đường dẫn trong cùng một nhóm quyền khác nhau', () => {
    const seen = new Map<string, string>();
    for (const r of rows) {
      const k = key(r);
      const prev = seen.get(k);
      if (prev !== undefined && prev !== r.access) throw new Error(`Route ${k} có hai mức quyền: ${prev} và ${r.access}`);
      seen.set(k, r.access);
    }
  });
});
