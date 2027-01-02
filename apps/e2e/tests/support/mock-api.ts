import { test as base, expect, type Request, type Route } from '@playwright/test';
import { waitForHydrationAfterGoto } from './hydrate';
import { settleBeforeNavigation } from './settle-navigation';
import { installZaloSdkFake } from './zalo-sdk-fake';
import { captureByPathname, installVisualMode, recordTourUnmocked } from './visual';
import { RECYCLE_FUNNEL_STEPS } from '@tubutree/shared-types';
import type { AuthUser, CampaignReadinessDto, CustomerRetentionDto, AdminExternalPhotoClaimListResponse, ExternalClaimFunnel, GoodwillCreditList, LaunchWatchDTO, LaunchWatchWindowDTO, LoginResponse, OrderDTO, WasteMeDTO, ZonesReadinessDto } from '@tubutree/shared-types';
import type { MeProfile, NewCustomerOffer } from '../../../miniapp/src/services/account-api';
import type { CartSummary, PublicConfig } from '../../../miniapp/src/services/shop-api';

/**
 * Mock API cho các spec Zalo Mini App (`*.miniapp.spec.ts`) — KHÔNG cần API/DB thật.
 *
 * Vì sao không dùng `page.route('**\/api/xxx*')` rải rác như trước:
 *   - Glob `*` không khớp dấu `/` → `'**\/api/me*'` KHÔNG bắt `/api/me/wallet`; mock sai đường
 *     (vd `/account/loyalty` — route không tồn tại trong NestJS) im lặng không bao giờ khớp.
 *   - Request không có mock rò ra mạng thật: miniapp mặc định gọi http://localhost:3001/api (cổng
 *     API dev local — xem apps/miniapp/src/services/api.ts). API dev trả 401 cho token giả →
 *     interceptor refresh thất bại → store/auth.ts xoá phiên → màn hình kẹt, test chập chờn.
 *   - `route.continue()` cho method không mock cũng gửi thẳng request ra API thật.
 *
 * Ở đây MỌI request có pathname bắt đầu bằng `/api/` (bất kể host: :3001, proxy /api của Vite
 * :3113 → API local, …) đi qua MỘT bộ định tuyến:
 *   - Khớp mock (method + path kiểu NestJS `/orders/:code`, KHÔNG gồm tiền tố /api) → trả mock.
 *   - Không khớp → trả 404 `E2E_UNMOCKED` (không phải 401: 401 kích hoạt refresh + xoá phiên) và
 *     ghi lại. Cuối test, fixture FAIL nếu có lời gọi chưa mock mà spec không khai báo
 *     `api.allowUnmocked(...)` — mock sai đường sẽ lộ ngay thay vì âm thầm pass.
 * Request ra host ngoài (Google Fonts, ảnh VietQR, Zalo…) bị abort để test không phụ thuộc mạng.
 *
 * Mọi path mock phải khớp route thật trong apps/api/src/modules/** (global prefix 'api', main.ts)
 * và service tương ứng trong apps/miniapp/src/services/**.
 */

export interface MockCall {
  method: string;
  /** Path KHÔNG gồm tiền tố /api, vd `/checkout/place-order`. */
  path: string;
  query: URLSearchParams;
  /** Body JSON đã parse (hoặc chuỗi thô nếu không phải JSON; undefined nếu không có body). */
  body: unknown;
  headers: Record<string, string>;
}

export interface MockContext {
  call: MockCall;
  /** Tham số path, vd `{ code: 'TUBU-1' }` cho `/orders/:code`. */
  params: Record<string, string>;
  request: Request;
}

const REPLY = Symbol('mock-reply');
export interface MockReply {
  [REPLY]: true;
  status: number;
  json: unknown;
  empty?: boolean;
}

/** Thân rỗng 200 như Nest khi handler trả null: client phải coi là null, không vỡ vì JSON.parse. */
export function replyEmptyBody(status = 200): MockReply {
  return { [REPLY]: true, status, json: null, empty: true };
}

/** Trả status khác 200 (vd lỗi nghiệp vụ 400 với message tiếng Việt như NestJS). */
export function reply(status: number, json?: unknown): MockReply {
  return { [REPLY]: true, status, json: json ?? null };
}

function isReply(v: unknown): v is MockReply {
  return typeof v === 'object' && v !== null && (v as Record<symbol, unknown>)[REPLY] === true;
}

type HandlerFn = (ctx: MockContext) => unknown;
/** Giá trị JSON (200) | reply(status, json) | hàm (ctx) => một trong hai (có thể async). */
export type MockHandler = HandlerFn | object | string | number | boolean | null;

interface RouteDef {
  method: string;
  pattern: string;
  regex: RegExp;
  keys: string[];
  /** Số đoạn path cố định (không phải `:param`) — route cụ thể hơn thắng route có `:param` cùng dạng path. */
  literals: number;
  handler: MockHandler;
}

function compile(pattern: string): { regex: RegExp; keys: string[] } {
  if (!pattern.startsWith('/')) throw new Error(`Path mock phải bắt đầu bằng "/": ${pattern}`);
  if (pattern.startsWith('/api/')) throw new Error(`Path mock KHÔNG gồm tiền tố /api: ${pattern}`);
  const keys: string[] = [];
  const src = pattern
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        keys.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { regex: new RegExp(`^${src}/?$`), keys };
}

/** Số đoạn path cố định (không phải `:param`) của path mẫu. */
function literalCount(pattern: string): number {
  return pattern.split('/').filter((seg) => seg !== '' && !seg.startsWith(':')).length;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0']);

export class MockApi {
  private readonly routes: RouteDef[] = [];
  private readonly allowed = new Set<string>();
  private readonly waiters: { method: string; regex: RegExp; resolve: (c: MockCall) => void }[] = [];
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  /** Độ cụ thể (số đoạn cố định) của route ĐÃ trả lời mỗi lời gọi — để callsTo không đếm nhầm. */
  private readonly servedLiterals = new WeakMap<MockCall, number>();
  /** Mọi lời gọi ĐÃ được mock trả lời (theo thứ tự). */
  readonly calls: MockCall[] = [];
  /** Lời gọi không có mock (đã trả 404 E2E_UNMOCKED), dạng "GET /path". */
  readonly unmocked: string[] = [];
  /** Lỗi ném ra từ chính hàm mock (bug của spec) — fixture fail nếu khác rỗng. */
  readonly handlerErrors: string[] = [];

  /**
   * Đăng ký mock. Route CỤ THỂ HƠN thắng (nhiều đoạn path cố định hơn: `/orders/active-count` thắng
   * `/orders/:code` dù đăng ký trước hay sau); cùng độ cụ thể thì đăng ký SAU thắng (ghi đè mặc định
   * của beforeEach trong từng test).
   */
  on(method: string, pattern: string, handler: MockHandler): this {
    const { regex, keys } = compile(pattern);
    const literals = literalCount(pattern);
    this.routes.push({ method: method.toUpperCase(), pattern, regex, keys, literals, handler });
    return this;
  }
  get(pattern: string, handler: MockHandler): this {
    return this.on('GET', pattern, handler);
  }

  /**
   * Mock mặc định yếu nhất: chỉ trả lời khi không có route nào khác cùng độ cụ thể, dù route kia đăng ký trước hay sau.
   * Dùng cho mặc định của mockSession mà spec có thể đã đăng ký từ beforeEach rồi mới gọi lại mockSession.
   */
  fallback(method: string, pattern: string, handler: MockHandler): this {
    const { regex, keys } = compile(pattern);
    this.routes.unshift({ method: method.toUpperCase(), pattern, regex, keys, literals: literalCount(pattern), handler });
    return this;
  }
  post(pattern: string, handler: MockHandler): this {
    return this.on('POST', pattern, handler);
  }
  put(pattern: string, handler: MockHandler): this {
    return this.on('PUT', pattern, handler);
  }
  patch(pattern: string, handler: MockHandler): this {
    return this.on('PATCH', pattern, handler);
  }
  delete(pattern: string, handler: MockHandler): this {
    return this.on('DELETE', pattern, handler);
  }

  /**
   * Khai báo lời gọi mà trang CÓ gọi nhưng spec cố ý để 404 (không liên quan tới luồng đang test).
   * Dạng "GET /flash-sales/active" (path mẫu như on()). Chỉ để các lời gọi này không làm fail test.
   */
  allowUnmocked(...specs: string[]): this {
    for (const s of specs) this.allowed.add(s);
    return this;
  }

  /**
   * Các lời gọi đã mock khớp method + path mẫu (vd `callsTo('POST', '/orders/:code/cancel')`).
   * Lời gọi do route CỤ THỂ HƠN trả lời (vd `/orders/active-count` so với `/orders/:code`) không tính.
   */
  callsTo(method: string, pattern: string): MockCall[] {
    const { regex } = compile(pattern);
    const m = method.toUpperCase();
    const literals = literalCount(pattern);
    return this.calls.filter((c) => c.method === m && regex.test(c.path) && (this.servedLiterals.get(c) ?? 0) <= literals);
  }

  /**
   * Chờ lời gọi (đã mock) kế tiếp khớp method + path — gọi TRƯỚC thao tác kích hoạt nó.
   * Nếu đã có lời gọi khớp từ trước thì KHÔNG tính (chỉ lời gọi mới).
   */
  waitForCall(method: string, pattern: string, timeoutMs = 10_000): Promise<MockCall> {
    const { regex } = compile(pattern);
    const m = method.toUpperCase();
    const p = new Promise<MockCall>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Hết ${timeoutMs}ms mà chưa thấy ${m} ${pattern}. Đã gọi: ${this.describeCalls()}`)),
        timeoutMs,
      );
      this.timers.add(timer);
      this.waiters.push({
        method: m,
        regex,
        resolve: (c) => {
          clearTimeout(timer);
          this.timers.delete(timer);
          resolve(c);
        },
      });
    });
    // Test fail TRƯỚC khi kịp await (vd click lỗi) → không để reject muộn thành unhandled rejection.
    p.catch(() => undefined);
    return p;
  }

  /** Huỷ các waitForCall còn treo (fixture gọi khi test kết thúc). */
  dispose(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.waiters.length = 0;
  }

  /** Lời gọi chưa mock mà spec không khai báo allowUnmocked — fixture sẽ fail nếu khác rỗng. */
  unexpectedUnmocked(): string[] {
    const allowed = [...this.allowed].map((s) => {
      const [method = '', pattern = ''] = s.split(' ');
      return { method: method.toUpperCase(), regex: compile(pattern).regex };
    });
    return [...new Set(this.unmocked)].filter((u) => {
      const [method = '', path = ''] = u.split(' ');
      return !allowed.some((a) => a.method === method && a.regex.test(path));
    });
  }

  describeCalls(): string {
    return this.calls.map((c) => `${c.method} ${c.path}`).join(', ') || '(chưa có)';
  }

  /**
   * Đọc thân phản hồi mà mock đang trả cho `method path`, không tính là một lời gọi (không vào `calls`). Dùng cho mock gộp như
   * `/me/summary`, dựng từ các mock lẻ mà spec đã khai (số đơn, tin chưa đọc...). Không có mock thì `undefined`.
   */
  async peek(method: string, path: string): Promise<unknown> {
    const best = this.pickRoute(method.toUpperCase(), path);
    if (!best) return undefined;
    const params: Record<string, string> = {};
    best.route.keys.forEach((k, idx) => {
      params[k] = decodeURIComponent(best.match[idx + 1] ?? '');
    });
    const call: MockCall = { method: method.toUpperCase(), path, query: new URLSearchParams(), body: undefined, headers: {} };
    const out = typeof best.route.handler === 'function' ? await (best.route.handler as HandlerFn)({ call, params, request: undefined as never }) : best.route.handler;
    return isReply(out) ? out.json : out;
  }

  /** Route khớp method + path: nhiều đoạn cố định nhất, hoà thì đăng ký sau cùng. */
  private pickRoute(method: string, path: string): { route: RouteDef; match: RegExpExecArray } | undefined {
    let best: { route: RouteDef; match: RegExpExecArray } | undefined;
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const match = r.regex.exec(path);
      if (match && (!best || r.literals >= best.route.literals)) best = { route: r, match };
    }
    return best;
  }

  async handle(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method().toUpperCase();
    const headers = request.headers();
    const cors = corsHeaders(headers);

    // Preflight CORS (miniapp :3113 gọi API :3001 kèm Authorization / Idempotency-Key).
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }

    const path = url.pathname.replace(/^\/api(?=\/)/, '');
    let body: unknown;
    const raw = request.postData();
    if (raw != null && raw !== '') {
      try {
        body = JSON.parse(raw) as unknown;
      } catch {
        body = raw;
      }
    }
    const call: MockCall = { method, path, query: url.searchParams, body, headers };

    const best = this.pickRoute(method, path);
    if (best) {
      const { route: r, match } = best;
      const params: Record<string, string> = {};
      r.keys.forEach((k, idx) => {
        params[k] = decodeURIComponent(match[idx + 1] ?? '');
      });
      let out: unknown;
      try {
        out = typeof r.handler === 'function' ? await (r.handler as HandlerFn)({ call, params, request }) : r.handler;
      } catch (err) {
        // Không throw trong route handler (thành unhandled rejection) — ghi lại để fixture fail rõ ràng.
        this.handlerErrors.push(`${method} ${r.pattern}: ${String(err)}`);
        await route.fulfill({
          status: 500,
          headers: { ...cors, 'content-type': 'application/json' },
          body: JSON.stringify({ message: `[E2E] mock ${method} ${r.pattern} lỗi: ${String(err)}` }),
        });
        return;
      }
      const res = isReply(out) ? out : { status: 200, json: out };
      this.calls.push(call);
      this.servedLiterals.set(call, r.literals);
      for (let w = this.waiters.length - 1; w >= 0; w--) {
        const waiter = this.waiters[w]!;
        if (waiter.method === method && waiter.regex.test(path)) {
          this.waiters.splice(w, 1);
          waiter.resolve(call);
        }
      }
      await route.fulfill({
        status: res.status,
        headers: { ...cors, 'content-type': 'application/json; charset=utf-8' },
        body: 'empty' in res && res.empty ? '' : JSON.stringify(res.json ?? null),
      });
      return;
    }

    this.unmocked.push(`${method} ${path}`);
    await route.fulfill({
      status: 404,
      headers: { ...cors, 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ statusCode: 404, error: 'E2E_UNMOCKED', message: `[E2E] Chưa mock ${method} ${path}` }),
    });
  }
}

function corsHeaders(reqHeaders: Record<string, string>): Record<string, string> {
  const origin = reqHeaders['origin'];
  if (!origin) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    // Phải liệt kê rõ (wildcard "*" không phủ header Authorization).
    'access-control-allow-headers':
      reqHeaders['access-control-request-headers'] ?? 'authorization,content-type,idempotency-key',
    vary: 'Origin',
  };
}

/**
 * `test` dùng cho MỌI spec miniapp. Fixture `api` là auto: kể cả test không nhận `api`, bộ chặn
 * /api/** và host ngoài vẫn được cài trước khi trang mở.
 */
export const test = base.extend<{ api: MockApi; visualCapture: void }>({
  // Web: page.goto trả về sau khi React đã gắn xong, để thao tác đầu tiên không bị nuốt (Mini App là SPA Vite, không có dấu này).
  page: async ({ page }, use, testInfo) => {
    if (testInfo.project.name.startsWith('Web ')) waitForHydrationAfterGoto(page);
    else if (testInfo.project.name === 'Zalo Mini App') {
      settleBeforeNavigation(page, {
        onTimeout: (urls) => testInfo.annotations.push({ type: 'chờ trang lặng chạm trần', description: urls.slice(0, 5).join(' ') || 'không còn request dở, trang gọi lắt nhắt' }),
      });
    }
    await use(page);
  },
  visualCapture: [
    async ({ page }, use, testInfo) => {
      const dir = process.env.VISUAL_DIR;
      if (!dir) {
        await use();
        return;
      }
      const app = testInfo.project.name.includes('Mini App') ? 'miniapp' : 'web';
      await installVisualMode(page);
      // Spec tham quan tự chụp theo khoá cặp; chụp theo pathname ở đó chỉ gây nhiễu và chậm.
      if (testInfo.file.includes('visual-tour')) {
        await use();
        return;
      }
      let chain: Promise<void> = Promise.resolve();
      page.on('framenavigated', (frame) => {
        if (frame !== page.mainFrame()) return;
        const url = frame.url();
        chain = chain.then(() => captureByPathname(page, dir, app, url, testInfo.title));
      });
      await use();
      await chain.catch(() => {});
    },
    { auto: true },
  ],
  api: [
    async ({ page }, use, testInfo) => {
      const api = new MockApi();
      // Trang chủ thử GET /home + /home/me trước; 404 (như API cũ) làm nó lùi về từng request lẻ — đúng
      // luồng mà các spec Home/Browse hiện có đã mock. Spec muốn kiểm đường gộp thì api.get('/home', ...).
      api.allowUnmocked('GET /home', 'GET /home/me');
      // Phí giao ước tính (giỏ, Thanh toán chưa có địa chỉ) chỉ là dòng thêm: không trả lời được thì màn giữ cách hiện cũ. Spec kiểm dòng phí tự mock
      // (support/shipping-estimate-mocks.ts).
      api.allowUnmocked('GET /checkout/shipping-estimate');
      // Trang thương hiệu đọc thêm đánh giá của nhãn: không trả lời được thì khối đánh giá tự ẩn (spec không phải về đánh giá không cần mock).
      api.allowUnmocked('GET /brand/public/:slug/reviews');
      // Giỏ (web và Mini App) đọc sẵn sổ địa chỉ khi nút Thanh toán bấm được, để Thanh toán mở là hỏi báo giá ngay (tubu-w32-04). Đọc sẵn hỏng
      // thì Thanh toán tự đọc lại như cũ, nên spec giỏ không cần mock; spec Thanh toán vẫn tự mock sổ địa chỉ.
      api.allowUnmocked('GET /me/addresses');
      // Khối đếm ngược giờ chốt khu đo giờ máy chủ. Để 404: app giữ giờ trình duyệt, tức giờ giả spec đặt bằng page.clock. Mock trả giờ thật sẽ kéo lệch giờ giả.
      api.allowUnmocked('GET /config/time');
      // Mọi khách đăng nhập hỏi số yêu cầu đổi rác đang mở khi chương trình tạm dừng (mặc định của publicConfig); mặc định không còn yêu cầu nào.
      api.fallback('GET', '/waste/me/open-count', { count: 0 });
      // Cờ mới đều tắt như PROD: xuất dữ liệu, tra mã đóng gói và ảnh đóng gói trả 404; danh sách rỗng ở nơi API trả mảng.
      api.fallback('GET', '/me/data-export', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/cart-shares/:param', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/me/subscriptions/boxes', []);
      api.fallback('GET', '/meal-kits', reply(404, { statusCode: 404, message: 'Not Found' }));
      // Lượt quay thêm (nhiệm vụ, đố vui, Phân loại rác): mặc định như PROD khi cờ event_quests.enabled tắt.
      api.fallback('GET', '/event-quests/:slug', { enabled: false });
      api.fallback('GET', '/event-quests/:slug/quiz', reply(404, { statusCode: 404, message: 'Sự kiện chưa mở hoặc đã kết thúc.' }));
      api.fallback('GET', '/admin/event-quests/events/:id', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/staff/packing/lookup', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/staff/packing/photos', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/admin/short-links', []);
      api.fallback('POST', '/admin/screen-views', replyEmptyBody(204));
      api.fallback('GET', '/admin/screen-views', { days: 30, from: '2026-11-25', since: null, screens: [] });
      api.fallback('GET', '/admin/product-list-edits', []);
      api.fallback('GET', '/admin/product-list-edits/:id/lines', []);
      // Quét dữ liệu sản phẩm (tab Kiểm tra catalog): như PROD khi chưa quét lần nào.
      api.fallback('GET', '/admin/catalog-quality/hygiene', {
        lastScan: null,
        running: false,
        counts: { total: 0, byZone: { tubu: 0, food: 0, flower: 0, partner: 0 }, byKind: { zero_price: 0, no_variation: 0, broken_image: 0, short_description: 0 } },
        issues: [],
        nextCursor: null,
      });
      api.fallback('GET', '/admin/partner-sync', { enabled: false, sources: [], run: null });
      api.fallback('GET', '/admin/b2b-inquiries', { data: [], meta: { page: 1, limit: 30, total: 0 } });
      // Vòng quay quà sự kiện: mặc định như PROD khi cờ event_wheel.enabled tắt.
      api.fallback('GET', '/event-wheel/active', { slug: null });
      // Gợi ý theo món vừa xem ở Trang chủ (cờ home.personal_feed_enabled): cờ tắt thì API trả mảng rỗng.
      api.fallback('GET', '/products/viewed-picks', []);
      api.fallback('GET', '/event-wheel/gifts', { gifts: [] });
      api.fallback('GET', '/event-wheel/cart-gift', { gift: null, suggestions: [] });
      api.fallback('GET', '/event-wheel/events/:slug', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/admin/event-wheel/events', []);
      api.fallback('GET', '/admin/event-wheel/gift-products', { sellableCount: 0, items: [] });
      api.fallback('GET', '/admin/event-wheel/events/:id', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/admin/event-wheel/events/:id/stats', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/admin/event-wheel/events/:id/history', { items: [], nextCursor: null });
      api.fallback('GET', '/admin/event-wheel/events/:id/campaign', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/admin/winback-preview', { enabled: false, cap: null, eligible: 0, blockedByCap: false, days: 60, amount: 50000 });
      api.fallback('GET', '/admin/subscriptions/mrr', {
        generatedAt: '2026-12-18T00:00:00.000Z',
        rows: ['refill', 'food', 'flower'].map((group) => ({ group, active: 0, paused: 0, mrr: 0, new30d: 0, cancelled30d: 0 })),
        totalMrr: 0,
        totalActive: 0,
      });
      // Ngăn chi tiết Admin > Gian hàng hỏi số liệu đổi chủ khi bấm "Giao gian hàng": mặc định sạch, không chặn, chưa có chủ và tài khoản.
      api.fallback('GET', '/admin/storefronts/:param/owner-change', {
        storefrontId: '',
        title: '',
        currentOwner: null,
        blockers: { openOrders: 0, consignmentOrders: 0, settlementLines: 0, activeLinks: 0, pendingPayouts: 0, pendingReturns: 0, unreceivedReturns: 0, wastePoint: false },
        blockedReason: null,
        bank: null,
      });
      api.fallback('GET', '/admin/external-claims/funnel-daily', { from: '', to: '', days: [] });
      // Web quản trị đọc quyền tiền lương ở màn Lương; env STAFF_SUPER_ADMIN_PHONES trống thì không hạn chế.
      api.fallback('GET', '/admin/payroll/capabilities', { restricted: false, isSuperAdmin: true });
      api.fallback('GET', '/admin/pricing-preview/changes', []);
      // Đầu và chân trang web đọc cờ Đổi rác ở MỌI trang; spec nào cần cờ bật thì tự mock /config/public.
      api.fallback('GET', '/config/public', {});
      // Tab "Xếp hạng" của trang CTV (w76-02) chỉ đọc khi mở tab hoặc ?tab=rank; mặc định tháng chưa có CTV nào có đơn giao. Spec của tab tự mock bảng có dòng.
      api.fallback('GET', '/affiliate/leaderboard', {
        period: 'current',
        monthKey: '2026-12',
        totalRanked: 0,
        minOrderValue: 100_000,
        rows: [],
        me: { rank: null, deliveredOrders: 0, prizePoints: 0, ordersToEnter: 1, optIn: false, publicName: null, anonLabel: 'CTV #0000' },
        prizes: [],
      });
      // Ô KPI đầu tab Đơn hàng (admin) đọc số đếm vận hành ở mọi lần mở tab; spec kiểm ô KPI tự mock số khác 0.
      api.fallback('GET', '/admin/orders/ops-counts', { guestWeb: 0, guestWebUnmerged: 0, bankTransferPending: 0, bankTransferOverdue: 0, overdueCancelled: 0, ttlHours: 24 });
      // Nút xoá đơn đầu tab Đơn hàng đọc ở mọi lần mở tab; mặc định cờ tắt (không nút).
      api.fallback('GET', '/admin/order-deletions', { enabled: false, deletable: [], deleted: [] });
      // Khối "Tin Zalo gửi khách" ở chi tiết đơn (admin) chỉ đọc khi mở; mặc định đơn chưa có tin nào.
      api.fallback('GET', '/admin/orders/:param/zalo-messages', { orderCode: 'TBE2E', messages: [] });
      // Tab Đơn ngoài app (admin) đọc khối gian im và đơn đứng yên ở mọi lần mở; mặc định không có gì cần xem (khối tự ẩn).
      api.fallback('GET', '/admin/external-orders/stalls', { openDays: 3, returningDays: 10, open: 0, returning: 0, shops: [] });
      // Trang Hôm nay của ADMIN đọc thẻ "Điều phối hôm nay" ở mọi lần mở /admin; mặc định chưa có đơn, hàng sắp hết hay hoa hồng chờ chi.
      // Thẻ vận hành cùng trang đọc danh sách chiến dịch trước, chỉ hỏi số liệu khi có đợt đang chạy; mặc định không có đợt nào.
      api.fallback('GET', '/admin/campaigns', []);
      api.fallback('GET', '/admin/dashboard/campaign-ops', {
        generatedAt: '2026-11-24T01:00:00.000Z',
        hourly: Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0, amount: 0 })),
        hourlyTotal: { orders: 0, amount: 0 },
        peakHour: null,
        combos: { total: 0, items: [] },
        coupons: { monitored: 0, warnings: [] },
        stuckOrders: { thresholdMinutes: 120, total: 0, items: [] },
        lowStockThreshold: 5,
      });
      api.fallback('GET', '/admin/dashboard/command-center', {
        generatedAt: '2026-11-24T01:00:00.000Z',
        ordersToday: {
          total: 0,
          paid: { count: 0, amount: 0 },
          bankTransferUnpaid: { count: 0, amount: 0 },
          cod: { count: 0, amount: 0 },
          merchantCod: { count: 0, amount: 0 },
          cancelled: { count: 0, amount: 0 },
          pilot: { count: 0, amount: 0 },
          other: { count: 0, amount: 0 },
        },
        lowStock: { threshold: 5, count: 0, outOfStock: 0, items: [] },
        ctvPayouts: { approvedAmount: 0, approvedCtvs: 0, holdingAmount: 0, pendingAmount: 0, withdrawingAmount: 0, autoWalletTransfer: true },
      });
      // Tab Tổng quan chỉ số (admin) đọc thẻ "Sẵn sàng chiến dịch và AI" mỗi lần mở: mặc định chưa tạo mã/combo nào, không có giá lỗi, chưa có khoá AI.
      api.fallback('GET', '/admin/campaign-readiness', {
        generatedAt: '2026-12-02T03:00:00.000Z',
        coupons: [
          { code: 'TUBU1212', title: 'Mừng 12.12: giảm 50.000đ đơn từ 499.000đ', status: 'missing', startAt: '2026-12-09T17:00:00.000Z', endAt: '2026-12-12T16:59:59.000Z', usedCount: null, usageLimit: null },
          { code: 'XANH1212', title: 'Mừng 12.12: giảm 12% đơn từ 299.000đ', status: 'missing', startAt: '2026-12-09T17:00:00.000Z', endAt: '2026-12-12T16:59:59.000Z', usedCount: null, usageLimit: null },
        ],
        combos: [
          { title: 'Combo Tết An Khang', pct: 10, status: 'missing', startAt: null, endAt: '2027-02-05T16:45:00.000Z' },
          { title: 'Combo Tết Sum Vầy', pct: 5, status: 'missing', startAt: null, endAt: '2027-02-05T16:45:00.000Z' },
          { title: 'Combo Tết Đủ Đầy', pct: 10, status: 'missing', startAt: null, endAt: '2027-02-05T16:45:00.000Z' },
        ],
        priceAnomalies: { thresholdVnd: 1000, scanned: 0, flagged: 0, lowPrice: 0, invalidDiscount: 0, customerFacing: 0, publicProductsLowBasePrice: 0 },
        ai: { enabled: true, selectedProvider: null, providerInUse: null, providerOrder: [], model: null, keyConfigured: false, gatewayInUse: false, available: false },
      } satisfies CampaignReadinessDto);
      // Tab Tổng quan chỉ số (admin) đọc thẻ "Sẵn sàng mở bán Thực phẩm và Hoa" mỗi lần mở: mặc định chưa nạp danh sách phường, chưa có gian hàng.
      api.fallback('GET', '/admin/zones-readiness', {
        generatedAt: '2026-12-09T20:00:00.000Z',
        lights: [
          { key: 'wards', label: 'Danh sách phường loại trừ', ok: false, detail: 'Chưa có mã phường loại hợp lệ.' },
          { key: 'storefronts', label: 'Gian hàng Thực phẩm và Hoa', ok: false, detail: 'Chưa có gian hàng.' },
          { key: 'owners', label: 'Gian hàng có chủ vào được Cổng người bán', ok: false, detail: 'Chưa có gian hàng.' },
          { key: 'skus', label: 'Ít nhất 10 SKU mỗi khu', ok: false, detail: 'Chưa có số liệu.' },
          { key: 'checkout', label: 'Checkout đóng an toàn', ok: true, detail: 'Hàng rào đang BẬT.' },
        ],
        ready: false,
        flags: { zonesEnabled: false, foodEnabled: false, flowerEnabled: false, hcmOnlyEnabled: true, internalPreviewEnabled: false },
        internalPreviewUserCount: 0,
        excludedWardCount: 0,
        storefronts: [],
      } satisfies ZonesReadinessDto);
      // Tab Tổng quan chỉ số (admin) đọc thẻ "Giữ chân khách" mỗi lần mở và mỗi lần đổi kỳ xem: mặc định chưa có đơn nào.
      api.fallback('GET', '/admin/customer-retention', {
        generatedAt: '2026-12-08T03:00:00.000Z',
        days: 30,
        orders: { orders: 0, customers: 0, returningCustomers: 0, returningOrders: 0, returningOrdersWithVoucher: 0, newOrders: 0, newOrdersWithVoucher: 0, couponDiscountTotal: 0, truncated: false },
        memberPricing: { enabled: false, cartsWithAutoCoupon: 0 },
        refill: { remindersSent: 0, remindersReordered: 0, wasteCompleted: 0, wasteCompletedCustomers: 0, pointsAwarded: 0 },
        topVouchers: [],
      } satisfies CustomerRetentionDto);
      // Danh sách số đã che của khách để lại số, chỉ tải khi mở một dòng có khách chờ: mặc định rỗng.
      api.fallback('GET', '/admin/restock-planner/guest-waiters', { variationId: '', total: 0, items: [], nextCursor: null });
      api.fallback('GET', '/admin/restock-planner/guest-ready', { rows: [] });
      // Tab "Kế hoạch nhập hàng" ở /admin/doi-soat-kho?tab=nhap-hang đọc bảng đề xuất mỗi lần mở: mặc định chưa có biến thể nào cần nhập.
      api.fallback('GET', '/admin/restock-planner', {
        generatedAt: '2026-11-24T01:00:00.000Z',
        windowDays: 14,
        targetDays: 30,
        q: '',
        supplier: null,
        counts: { scanned: 0, needReorder: 0, outOfStock: 0, waiting: 0, units: 0 },
        suppliers: [],
        rows: [],
        truncated: false,
      });
      // Hồ sơ khách của ADMIN (ngăn kéo ở tab Đơn hàng, Người dùng, Chat CSKH) đọc hạn mức "Tặng thiện chí": mặc định chưa tặng lần nào hôm nay.
      api.fallback('GET', '/admin/users/:id/goodwill-credits', { perGrantMax: 200_000, dailyCap: 1_000_000, dailyUsed: 0, items: [] } satisfies GoodwillCreditList);
      // Tab Sản phẩm (admin) tra nguồn số đã bán khi gõ từ khoá: mặc định không có sản phẩm khớp.
      api.fallback('GET', '/admin/products/sold-sources', []);
      // Tab Đánh giá (admin) hiện phễu đánh giá: mặc định cờ admin.review_funnel_enabled tắt như PROD (thẻ không vẽ gì).
      api.fallback('GET', '/admin/reports/review-funnel', { enabled: false });
      // Tab Người dùng (admin, CSKH) đọc danh sách ca "Zalo đã thuộc tài khoản khác" cần gộp: mặc định chưa có ca nào (khối không vẽ gì).
      api.fallback('GET', '/admin/account-merge/cases', []);
      // Trang Admin của ADMIN đọc cả bảng cấu hình để biết mùa Noel (tab Noel, w58-02): mặc định chưa có dòng nào, tức mùa tắt.
      api.fallback('GET', '/admin/config', []);
      // Thanh đầu quản trị của ADMIN hỏi có nút Mở MSS không: mặc định cờ mss.staff_signin_enabled tắt như PROD.
      api.fallback('GET', '/admin/mss/staff-signin', { enabled: false });
      // Tab Phân tích (admin) có số liệu thì hỏi thêm cohort tháng và phễu theo ngày: mặc định chưa có dòng snapshot nào.
      api.fallback('GET', '/admin/analytics/cohort-repeat', []);
      api.fallback('GET', '/admin/notification-templates/preview', { items: [], summary: { total: 0, withProblems: 0 } });
      api.fallback('GET', '/admin/analytics/coupon-abuse', { days: 14, total: 0, truncated: false, blocked: 0, accounts: 0, byCoupon: [], byMatch: { phone: 0, address: 0, both: 0 }, recent: [] });
      api.fallback('GET', '/admin/pancake-reconcile/catalog-diff', { generatedAt: '2026-12-04T00:00:00.000Z', minDrift: 2, pancakeVariations: 0, webLinked: 0, counts: { withIssues: 0, REMOVED_ON_PANCAKE: 0, MISSING_ON_PANCAKE: 0, PRICE_DIFF: 0, OFF_ON_WEB: 0, MISSING_ON_WEB: 0, STOCK_DIFF: 0, HIDDEN_ON_PANCAKE: 0 }, rows: [], truncated: false });
      api.fallback('GET', '/admin/analytics/funnel-daily', []);
      // Trang Báo cáo tuần (admin): mặc định tuần chưa có số liệu.
      api.fallback('GET', '/admin/growth/weekly', {
        generatedAt: '2026-10-28T03:00:00.000Z',
        week: { from: '2026-10-19', to: '2026-10-25' },
        previousWeek: { from: '2026-10-12', to: '2026-10-18' },
        minSessions: 30,
        metrics: ['sessions', 'product_viewed', 'add_or_buy', 'checkout_started', 'orders', 'repeat_orders'].map((key) => ({ key, current: 0, previous: 0, changePct: null })),
        pendingOrders: 0,
        sources: [],
        unknownSourceSessions: 0,
        worstDrop: null,
        articles: [],
        zeroResults: [],
        cancelReasons: [],
      });
      // Trang Hiệu quả khuyến mãi (admin): mặc định chưa có sự kiện quay quà nào.
      api.fallback('GET', '/admin/analytics/promo-roi', {
        generatedAt: '2026-10-28T03:00:00.000Z',
        events: [],
        window: null,
        assumptions: { shipFeeVnd: 19000, vndPerPoint: 1, shopFreeThresholdVnd: 199000, marginPct: null },
        wheel: null,
        shop: null,
      });
      // Trang Khách tới lúc mua lại (admin): mặc định chưa có khách nào.
      api.fallback('GET', '/admin/repurchase-calls', { rows: [], total: 0 });
      // Trang Xem trước tin nhắc (admin): mặc định không có loại tin nào, số đếm bằng 0.
      api.fallback('GET', '/admin/notifications/reminder-previews', []);
      api.fallback('GET', '/admin/notifications/reminder-previews/:key/counts', {
        key: 'cart',
        countedAt: '2026-10-28T03:00:00.000Z',
        today: { eligible: 0, excluded: [] },
        last7Days: { eligible: 0, excluded: [] },
        zns: null,
        truncated: false,
        last7Truncated: false,
        problem: null,
      });
      // Tab Noel (admin) chỉ mở khi `theme.seasonal` = christmas; mặc định mùa tắt nên số liệu rỗng, đủ khối để vẽ không lỗi.
      api.fallback('GET', '/admin/analytics/noel', {
        generatedAt: '2026-10-28T03:00:00.000Z',
        days: 7,
        seasonalTheme: 'none',
        fromDayKey: '2026-10-22',
        toDayKey: '2026-10-28',
        claims: { users: 0, claims: 0, perDay: [], reachedStreak3: 0, reachedStreak7: 0 },
        advent: { year: 2026, phase: 'before', daysElapsed: 0, requiredDays: 0, opensByDay: [], openedAny: 0, completed: null, completionPct: null },
        ornaments: [],
        share: { users: 0, taps: 0 },
        snow: { on: { users: 0, taps: 0 }, off: { users: 0, taps: 0 }, offSharePct: null },
        games: [],
        economy: {
          caps: { miniWaterPerUserDay: 0, miniPointsPerUserDay: 0, miniGlobalPointsPerDay: 0 },
          current: { fromDayKey: '2026-10-22', toDayKey: '2026-10-28', miniUsers: 0, miniRewardedRounds: 0, miniWater: 0, miniPoints: 0, maxUserWaterInDay: 0, maxUserPointsInDay: 0, maxGlobalPointsInDay: 0, arcadeRewardedRuns: 0, arcadeWater: 0 },
          previous: { fromDayKey: '2026-10-15', toDayKey: '2026-10-21', miniUsers: 0, miniRewardedRounds: 0, miniWater: 0, miniPoints: 0, maxUserWaterInDay: 0, maxUserPointsInDay: 0, maxGlobalPointsInDay: 0, arcadeRewardedRuns: 0, arcadeWater: 0 },
        },
        retention: { cohortFromDayKey: '2026-10-20', cohortToDayKey: '2026-10-26', noel: { userDays: 0, returned: 0, ratePct: null }, other: { userDays: 0, returned: 0, ratePct: null } },
      });
      // Phễu đơn sàn → điểm → mua lại của tab "Tích điểm đơn sàn" (admin): mặc định kỳ 30 ngày chưa có lượt gửi mã nào.
      api.fallback('GET', '/admin/external-claims/funnel', {
        period: '30d',
        from: '2026-10-28T03:00:00.000Z',
        to: '2026-11-27T03:00:00.000Z',
        submissions: { total: 0, scan: 0, typed: 0 },
        matchedOrders: 0,
        phoneMismatch: { rejected: 0, review: 0 },
        noPhoneReview: { review: 0, waiting: 0 },
        weakConfirm: { review: 0, waiting: 0 },
        unmatched: 0,
        pending: { claims: 0, points: 0 },
        credited: { claims: 0, points: 0, users: 0 },
        converted: { users: 0, orders: 0, gmv: 0, rate: 0 },
      } satisfies ExternalClaimFunnel);
      // R52: khối "Ảnh đơn chờ duyệt" trong tab Tích điểm đơn sàn: mặc định chưa có yêu cầu nào (khối tự ẩn).
      api.fallback('GET', '/admin/external-photo-claims', {
        data: [],
        meta: { page: 1, limit: 20, total: 0 },
        reviewCount: 0,
        earnPct: 5,
        softCapPoints: 100_000,
        hardCapPoints: 200_000,
      } satisfies AdminExternalPhotoClaimListResponse);
      // Thẻ xem trước chuyển khoản ở thanh toán hỏi cờ checkout.transfer_preview_enabled khi khách chọn Chuyển khoản: mặc định cờ tắt như PROD.
      api.fallback('GET', '/payments/bank-preview', { enabled: false, bank: null });
      // Banner chiến dịch (Trang chủ, Ưu đãi) là công khai và tự ẩn khi không có: mặc định không có chiến dịch nào.
      api.fallback('GET', '/campaigns', []);
      api.fallback('GET', '/campaigns/sale-1212', { enabled: false, endsAt: null, coupon: null });
      // Trang kết quả tìm web hỏi trang /tet có mở không khi từ khoá là tìm quà: mặc định đóng như cờ seed.
      api.fallback('GET', '/campaigns/tet-landing', { enabled: false });
      // Cẩm nang (chỉ web): mặc định chưa có bài nào như PROD trước khi chuyển bài; bài lạ 404 như bài nháp.
      api.fallback('GET', '/articles', { data: [], meta: { page: 1, limit: 12, total: 0 } });
      api.fallback('GET', '/articles/:slug', reply(404, { statusCode: 404, message: 'Không tìm thấy bài viết' }));
      // Bình luận bài Cẩm nang: cờ articles.comments_enabled TẮT trên PROD, route khách trả 404; danh sách admin rỗng.
      api.fallback('GET', '/articles/:param/comments', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/articles/:param/comments/mine', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/articles/comments/counts', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('DELETE', '/articles/comments/:param', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/admin/article-comments', { page: 1, items: [] });
      // Dải chủ đề của Cẩm nang (web /cam-nang, Mini /guides) tự ẩn khi rỗng: mặc định chưa có chủ đề nào.
      api.fallback('GET', '/articles/topics', []);
      // Chủ đề lạ 404 như chủ đề đã tắt.
      api.fallback('GET', '/articles/topics/:slug', reply(404, { statusCode: 404, message: 'Không tìm thấy chủ đề' }));
      // Khối "Cẩm nang liên quan" ở trang sản phẩm tự ẩn khi rỗng: mặc định sản phẩm chưa có bài nào.
      api.fallback('GET', '/articles/for-product/:slug', []);
      api.fallback('GET', '/admin/articles', []);
      // Cổng chất lượng bài Cẩm nang: cờ articles.quality_gate_enabled TẮT mặc định.
      api.fallback('GET', '/admin/articles/quality-gate', { enabled: false });
      // Tab "Ý tưởng" ở /admin/cam-nang: mặc định hàng đợi trống như PROD trước lần nạp gợi ý đầu.
      api.fallback('GET', '/admin/article-ideas', { data: [], meta: { page: 1, limit: 20, total: 0 }, counts: { IDEA: 0, APPROVED: 0, WRITING: 0, PUBLISHED: 0, DROPPED: 0 }, clusters: [] });
      // Ô "Chủ đề" của form soạn bài và bảng Chủ đề ở /admin/cam-nang: mặc định chưa có chủ đề nào.
      api.fallback('GET', '/admin/article-topics', []);
      api.fallback('GET', '/admin/places', { data: [], meta: { page: 1, limit: 20, total: 0 }, dueCount: 0 });
      api.fallback('GET', '/admin/articles/:id', reply(404, { statusCode: 404, message: 'Không tìm thấy bài viết' }));
      // Video mẹo (web /cam-nang/video, Mini /clips, dải Trang chủ, thư viện PDP) tự ẩn khi rỗng: mặc định chưa có video nào như PROD trước khi nhập Shorts; video lạ 404 như video nháp.
      api.fallback('GET', '/admin/clips', []);
      api.fallback('GET', '/admin/content-stats', { from: '2026-11-02', to: '2026-12-01', items: [], totals: { views: 0, completes: 0, productTaps: 0, addToCarts: 0, orders: 0, revenue: 0 } });
      api.fallback('GET', '/admin/search-stats', { periods: [], period: null, lowCtrPct: 1, pages: null, queries: null });
      api.fallback('GET', '/admin/article-autopilot', { enabled: false, budgetUsd: 5, spentUsd: 0, perWeek: 2, notice: null, items: [] });
      api.fallback('GET', '/admin/article-health', { google: false, titleHelp: false, thresholds: { minImpressions: 100, lowCtrPct: 1, minViews: 50, nearZeroImpressions: 10 }, items: [] });
      // Đo lường Cẩm nang (POST công khai, 204): màn đọc bài/xem video gửi và bỏ qua kết quả.
      api.fallback('POST', '/content-events', replyEmptyBody(204));
      // Mini App gửi sự kiện đo lường mỗi 10 giây: không có mặc định thì spec chỉ đỏ khi máy chậm hơn mốc đó.
      api.fallback('POST', '/events', { accepted: 0 });
      api.fallback('GET', '/clips', { items: [], nextCursor: null });
      api.fallback('GET', '/clips/home', []);
      api.fallback('GET', '/clips/:id', reply(404, { statusCode: 404, message: 'Không tìm thấy video' }));
      // Dải "Khách hàng sống xanh" ở Trang chủ chỉ hỏi khi /config/public bật reviewGreenCorner; mặc định như PROD khi cờ reviews.green_corner_enabled tắt.
      api.fallback('GET', '/green-corner', { enabled: false, items: [] });
      // Số suất Giờ vàng khách còn mua được (đã trừ đơn trước) cho nút mua: mặc định chưa có số nào, UI giữ số theo danh sách Giờ vàng như API cũ.
      api.fallback('GET', '/flash-sales/me/allowance', { items: {} });
      // Kho mã công khai (khối Nhận mã ở Ưu đãi, trang Mã giảm giá) tự ẩn khi rỗng: mặc định chưa có mã nào để nhận.
      api.fallback('GET', '/coupons/collectable', []);
      // Phần riêng của khách trên kho (mã đã nhận, mã chỉ-khách-mới): mặc định khách chưa nhận mã nào và chưa có đơn.
      api.fallback('GET', '/coupons/collectable/mine', { claimed: [], newCustomerOnly: [] });
      // Mini App gắn một nhịp tải lại danh sách Giờ vàng ở gốc app (useFlashSalesPoller): mọi trang đều gọi; mặc định không có suất nào.
      api.fallback('GET', '/flash-sales/active', []);
      // Cờ catalog.search_popular_enabled tắt (mặc định) thì API trả `terms: []`: ô tìm trống không có hàng chip.
      api.fallback('GET', '/search/popular', { terms: [] });
      // Cờ catalog.discover_search_enabled tắt (mặc định) thì API trả kệ rỗng: trang kết quả tìm không có kệ liên khu.
      api.fallback('GET', '/search/discover', { intent: null, rails: [] });
      // Combo ưu đãi / Mua kèm (PDP) và kệ Combo tiết kiệm (Trang chủ) là công khai và tự ẩn khi rỗng: mặc định không có bộ nào.
      api.fallback('GET', '/bundles/combos', []);
      api.fallback('GET', '/products/facets', { facets: [] });
      // Kệ can 10L và Refill ở Trang chủ: mặc định không có món nên kệ ẩn.
      api.fallback('GET', '/products/refill-shelf', { items: [] });
      // Thẻ nhắc đánh giá trong hộp thông báo: cờ reviews.reminder_card_enabled tắt như trên PROD → không có thẻ.
      api.fallback('GET', '/me/review-reminder', { card: null });
      // Ảnh bó hoa thật ở Chi tiết đơn (đơn gian hàng đối tác tự giao) và khối ảnh ở thẻ đơn của gian hàng Hoa: chưa có ảnh nào như trên PROD.
      api.fallback('GET', '/orders/:code/flower-proof', { proofs: [], canDecide: false });
      api.fallback('GET', '/merchant/fulfil-orders/:id/flower-proof', []);
      // Thẻ giỏ đang chờ trong hộp thông báo: cờ cart.waiting_card_enabled tắt như trên PROD → không có thẻ.
      api.fallback('GET', '/cart/waiting', { card: null });
      api.fallback('GET', '/products/:slug/bundles', { combos: [], addons: [] });
      // Ngăn "Chọn nơi mua" và ô link sàn trong Quản trị: chưa có link riêng, chưa có gian TikTok.
      api.fallback('GET', '/products/:param/marketplace-links', { brand: 'Tubu Tree', links: [], tiktokShopUrl: '' });
      api.fallback('GET', '/admin/catalog-products/:param/marketplace-links', { links: [], clicks: {} });
      // Khối Hỏi đáp (PDP): cờ catalog.qa_enabled tắt (mặc định) thì API trả enabled:false và không có câu nào, khối ẩn.
      api.fallback('GET', '/products/:slug/questions', { enabled: false, total: 0, items: [] });
      // Trang sản phẩm: bảng So sánh như trên PROD khi cờ catalog.pdp_compare_enabled tắt (404 → khối ẩn), và khách chưa mua món nào (không có dòng Mua lại).
      api.fallback('GET', '/products/:slug/compare', reply(404, { statusCode: 404, message: 'Not Found' }));
      api.fallback('GET', '/me/purchased-items', { items: [], nextCursor: null });
      // Thẻ Mua lại hàng tiêu hao ở Cá nhân/Tài khoản và giỏ trống (Mini và web): mặc định như PROD khi cờ retention.repurchase_due_card_enabled tắt, không có thẻ.
      api.fallback('GET', '/me/repurchase-due', { item: null });
      // Thẻ gợi ý sau khi quét mã đơn sàn (Mini /points/scan, web /quet-ma) và thẻ Mua lại ở giỏ trống hỏi trang Tiết kiệm với Refill: mặc định cờ Refill tắt, không có hàng gói.
      api.fallback('GET', '/catalog/refill-pairs/landing', { enabled: false, pairs: [] });
      // PDP có phân loại hết hàng hỏi trạng thái "Báo tôi khi có hàng": mặc định như PROD khi cờ catalog.restock_alert_enabled tắt (nút xám "Tạm hết hàng").
      api.fallback('GET', '/restock-alerts', { enabled: false, variationIds: [] });
      // Trang Yêu thích (Mini và web) hỏi các đăng ký báo hàng về đang chờ khi danh sách có thẻ hết hàng: cùng mặc định cờ tắt (không chuông, không nhãn, không chip).
      api.fallback('GET', '/me/restock-alerts', { enabled: false, items: [] });
      // Sheet Mua lại và tab Định kỳ trên web hỏi gợi ý giao định kỳ theo nhịp mua: mặc định cờ subscriptions.smart_interval_enabled tắt như PROD.
      api.fallback('GET', '/me/subscriptions/suggestions', { enabled: false, items: [] });
      // Phiếu Đặt định kỳ của gian hàng đối tác hỏi gói mới còn được tặng Điểm Xanh chào gói không: mặc định khách chưa có đơn định kỳ nào.
      api.fallback('GET', '/me/subscriptions/program-welcome', { food: true, flower: true });
      // Trang Tiết kiệm với Refill (Mini /refill-deals, web /tiet-kiem-refill) hỏi gói định kỳ khi đã đăng nhập để vẽ thẻ "Kỳ Refill tới": mặc định chưa có gói nào.
      api.fallback('GET', '/me/subscriptions', []);
      // Sảnh mini game ở Vườn Xanh (Mini App và web) hỏi trạng thái kỷ lục và lượt thưởng khi đã đăng nhập; mặc định chưa chơi ván nào, ngoài khung giờ thưởng, chưa nhận quà Chẩn đoán.
      api.fallback('GET', '/game/arcade/status', {
        games: {
          dew_catcher: { bestScore: 0, plays: 0, used: 0, cap: 3 },
          refill_rush: { bestScore: 0, plays: 0, used: 0, cap: 3 },
        },
        window: null,
        windowBonus: false,
        nextWindowAt: null,
        quizClaimed: false,
      });
      // "Chơi hôm nay" ở Vườn Xanh (Mini App và web, cả khách) hỏi game mini đang bật; mặc định như PROD khi cờ game.mini.enabled tắt: 404, trang giữ bố cục cũ.
      api.fallback('GET', '/game/mini/today', reply(404, { statusCode: 404, code: 'GAME_DISABLED', message: 'Trò chơi đang tạm tắt' }));
      // Bấm Chơi ở sảnh mini game (Mini App và web, cả khách) xin mã ván; mặc định cấp một mã cố định hết hạn sau 10 phút.
      api.fallback('POST', '/game/arcade-start', {
        runId: 'r1.dew_catcher.1763190000000.e2e.sig',
        startedAt: '2026-11-15T10:00:00.000Z',
        expiresAt: '2026-11-15T10:10:00.000Z',
      });
      // Nhiệm vụ hằng ngày (thanh đáy ở mọi trang gốc, thẻ Nhiệm vụ của Vườn Xanh) và huy hiệu (Cá nhân) hỏi khi đã đăng nhập; mặc định cả hai cờ tắt như PROD,
      // nên màn vẽ như trước. Spec kiểm gói retention-daily tự mock (support/retention-daily.ts).
      api.fallback('GET', '/game/daily', {
        enabled: false,
        dayKey: null,
        missions: [],
        water: 0,
        bonusPoints: 0,
        bonusClaimed: false,
        pointsBlocked: false,
        waterLeft: 0,
        pointsLeft: 0,
        quizPending: false,
      });
      api.fallback('GET', '/game/badges', { enabled: false, badges: [] });
      // Hub /dai-ly hỏi doanh số tháng tới mốc bậc kế; mặc định đại lý chưa được gán bậc nên thẻ tổng quan không có thanh bậc.
      api.fallback('GET', '/dealer/tier-progress', {
        month: '11/2026',
        monthStart: '2026-10-31T17:00:00.000Z',
        monthEnd: '2026-11-30T17:00:00.000Z',
        volume: 0,
        pendingVolume: 0,
        currentTier: null,
        nextTier: null,
      });
      // Bảng giá đại lý có món trong giỏ hỏi thông tin xuất hoá đơn VAT đã lưu; mặc định chưa lưu và hồ sơ đăng ký trống.
      api.fallback('GET', '/dealer/invoice-profile', { taxCode: '', companyName: '', address: '', email: '', saved: false });
      // Tab Bảng giá của /dai-ly hỏi bản xem trước "Đặt lại đơn tháng trước"; mặc định tháng trước không có đơn nào nên không có nút đặt lại.
      api.fallback('GET', '/dealer/reorder-last-month', {
        month: '10/2026',
        orderCodes: [],
        lines: [],
        skipped: [],
        goodsTotal: 0,
        shippingFee: 0,
        total: 0,
        credit: { limit: 0, debt: 0, available: 0, after: 0 },
        quote: '00000000000000000000000000000000',
        block: { code: 'NO_ORDERS', message: 'Tháng 10/2026 bạn chưa có đơn sỉ nào đã nhận để đặt lại.' },
      });
      // Lối vào Chọn Chuẩn Xanh (Chơi hôm nay, Tư vấn, Trợ lý đang nghỉ, giỏ trống) hỏi cờ game.matcher_enabled; mặc định tắt như PROD nên màn vẽ như trước.
      api.fallback('GET', '/game/matcher/status', { enabled: false });
      // Bán chạy nhất nuôi dải Story của Trang chủ và dải gợi ý bù đơn của Giỏ; cả hai tự ẩn khi rỗng, nên mọi spec chạm Giỏ hay Trang chủ không phải khai riêng: mặc định không có món nào.
      api.fallback('GET', '/products', { data: [], meta: { page: 1, limit: 10, total: 0 }, basis: 'days30' });
      // Cá nhân, Trang chủ, thanh đáy và chuông web đọc mọi số đếm từ MỘT lời gọi /me/summary. Mock gộp này dựng từ các mock lẻ mà spec
      // đã khai (số đơn theo tab, đơn đang xử lý, tin chưa đọc, gói định kỳ), nên spec chỉ cần mô tả dữ liệu như trước; mặc định không có gì.
      api.fallback('GET', '/me/notifications/unread-count', { count: 0 });
      api.fallback('GET', '/me/notifications/promo-consent', { promo: true, confirmedAt: null, source: null, textVersion: null });
      api.fallback('GET', '/me/summary', async () => {
        const counts = ((await api.peek('GET', '/orders/status-counts')) ?? ZERO_ORDER_COUNTS) as typeof ZERO_ORDER_COUNTS;
        const active = ((await api.peek('GET', '/orders/active-count')) as { count?: number } | undefined)?.count ?? 0;
        const unread = ((await api.peek('GET', '/me/notifications/unread-count')) as { count?: number } | undefined)?.count ?? 0;
        const subs = ((await api.peek('GET', '/me/subscriptions')) as { status?: string }[] | undefined) ?? [];
        return {
          orders: { ...counts, active },
          unreadNotifications: unread,
          activeSubscriptions: subs.filter((x) => x.status === 'ACTIVE' || x.status === 'PAUSED').length,
        };
      });
      // Mini App chỉ đặt được đơn có tiền khi máy chủ có khoá Checkout SDK (COD xác nhận trong Zalo), nên mặc định bật như PROD; web giữ tắt nên không bày cách trả qua Zalo.
      // Phiên ký, gắn mã đơn Zalo và đồng bộ chỉ Mini gọi: mặc định cho spec đặt đơn rồi rời màn, spec cần kết quả khác thì tự mock.
      if (testInfo.project.name.startsWith('Web ')) {
        api.fallback('GET', '/payments/zalo-checkout/config', { enabled: false });
      } else {
        api.fallback('GET', '/payments/zalo-checkout/config', { enabled: true, methods: ['COD'] });
        api.fallback('POST', '/payments/zalo-checkout/session', {
          amount: 149000,
          desc: 'Đơn hàng Tubu Tree',
          item: [{ id: 'e2e-item', amount: 149000 }],
          extradata: '{}',
          method: '{"id":"COD"}',
          mac: 'e2e-mac',
        });
        api.fallback('POST', '/payments/zalo-checkout/bind', { bound: true });
        api.fallback('POST', '/payments/zalo-checkout/sync', { status: 'CONFIRMED' });
      }
      if (testInfo.project.name.startsWith('Web ')) shellDefaults(api);
      if (testInfo.project.name === 'Web Admin') adminShellDefaults(api);
      if (testInfo.project.name === 'Zalo Mini App') await installZaloSdkFake(page, (message) => api.handlerErrors.push(message));
      // Đăng ký TRƯỚC → ưu tiên THẤP NHẤT (Playwright chạy route đăng ký sau trước).
      await page.route(
        (url) => !LOCAL_HOSTS.has(url.hostname),
        (route) => route.abort('blockedbyclient'),
      );
      await page.route(
        (url) => url.pathname.startsWith('/api/'),
        (route) => api.handle(route),
      );
      await use(api);
      api.dispose();
      expect(api.handlerErrors, 'Hàm mock ném lỗi').toEqual([]);
      if (api.unmocked.length > 0) {
        await testInfo.attach('unmocked-api-calls.txt', {
          body: [...new Set(api.unmocked)].join('\n'),
          contentType: 'text/plain',
        });
      }
      if (testInfo.file.includes('visual-tour') || (testInfo.file.includes('w182-acceptance') && process.env.W182_SHOTS)) {
        // Tham quan chỉ chụp ảnh: lời gọi chưa mock được ghi lại để bổ sung mock, không làm đỏ test.
        recordTourUnmocked(testInfo.title, api.unexpectedUnmocked());
        return;
      }
      expect(
        api.unexpectedUnmocked(),
        'Có lời gọi API chưa mock (đã chặn, trả 404) — mock đúng route NestJS hoặc khai báo api.allowUnmocked()',
      ).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/**
 * Mặc định cho thẻ thành viên, tab Ưu đãi (chấm đỏ) và Cộng đồng ở Trang chủ: điểm 0, đã điểm danh hôm nay, không có mã giảm giá,
 * không có bài. Dùng fallback nên spec đã mock riêng thì thắng.
 */
export function loyaltyDefaults(api: MockApi): void {
  api.fallback('GET', '/me/loyalty', { tier: { name: 'Mầm Xanh' }, pointsBalance: 0, pointsConvertedBalance: 0, nextTier: null });
  api.fallback('GET', '/me/daily-check-in', {
    checkedInToday: true,
    streakDays: 1,
    currentCycleDay: 1,
    rewards: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, points: day, claimed: day === 1, isToday: day === 1 })),
  });
  api.fallback('GET', '/me/coupons', []);
  api.fallback('POST', '/checkout/coupon-previews', { coupons: [] });
  api.fallback('GET', '/me/referral', { referralCode: 'E2EREF', successCount: 0, earnedPoints: 0, milestones: [], nextMilestone: null });
  api.fallback('GET', '/feed', { posts: [], nextCursor: null });
  api.fallback('GET', '/feed/public-preview', { posts: [] });
}

const EMPTY_HOME_TODO = { pending: null, shipping: null, processing: null };
const ZERO_ORDER_COUNTS = { pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0 };

/**
 * Mặc định cho lời gọi của vỏ web (AppGates, huy hiệu đơn) chạy ở MỌI trang khi đã đăng nhập, kể cả /admin — Mini App cũng gọi
 * đúng ba endpoint này (CouponClaimGate/useCartCount, OnboardingGate, BottomNav). Dùng fallback: spec đã mock thì thắng.
 */
function shellDefaults(api: MockApi): void {
  loyaltyDefaults(api);
  // Thẻ "Đơn ERP bị từ chối" ở Sức khoẻ hệ thống (chỉ ADMIN): mặc định không có đơn nào.
  api.fallback('GET', '/admin/partner-b2c/failed-orders', { orders: [] });
  api.fallback('GET', '/cart', {
    items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 200000, itemCount: 0,
  });
  api.fallback('GET', '/me', {
    id: 'e2e-shell-user', fullName: null, email: null, avatarUrl: null, dob: null, onboarded: true, segments: [],
  });
  api.fallback('GET', '/orders/active-count', { count: 0 });
  api.fallback('GET', '/orders/status-counts', ZERO_ORDER_COUNTS);
  api.fallback('GET', '/orders/home-todo', EMPTY_HOME_TODO);
  // Menu tài khoản của nhân viên/đại lý hỏi điểm quầy để chỉ hiện "Nhận hàng tại điểm" khi có quầy; mặc định không có quầy nào.
  api.fallback('GET', '/waste/desk/points', []);
  api.fallback('GET', '/me/subscriptions', []);
  // Thẻ "Đơn này thế nào?" ở chi tiết đơn đã giao (chỉ hiện khi đơn mock có `csatAsk: true`): chạm 👍/👎 ghi câu trả lời.
  api.fallback('POST', '/orders/:code/csat', { recorded: true });
  // Chuông ở thanh đầu máy tính hỏi thông báo ở mọi trang khi đã đăng nhập.
  api.fallback('GET', '/me/notifications', []);
  // Web gửi sự kiện phễu mua ở mọi trang, kể cả khách chưa đăng nhập (lô thường mỗi 5 giây, beacon khi rời trang): mặc định nhận hết.
  api.fallback('POST', '/events/web', { accepted: 0 });
  api.fallback('POST', '/events/web/beacon', replyEmptyBody(204));
  // Giá thành viên: thẻ sản phẩm của khách đã đăng nhập hỏi gộp ở mọi trang có giá; mặc định chưa đủ điều kiện (không có giá riêng). Spec về giá thành viên tự khai đè.
  api.fallback('POST', '/me/member-prices', { eligible: false, items: [] });
}

/** Khung trang quản trị gọi hộp việc (huy hiệu menu) và cờ tích điểm tại quầy ở mọi tab; mặc định không có việc nào và quầy đang bật. */
/** Khung quản trị (hộp việc, thẻ thành viên ở thanh đầu). Spec khách nào mở /admin thì gọi trong beforeEach. */
export function adminShellDefaults(api: MockApi): void {
  api.fallback('GET', '/admin/ops/inbox', { generatedAt: '2026-10-28T03:00:00.000Z', items: [] });
  // Thẻ "Hệ thống cần xem" ở Hôm nay (chỉ ADMIN) hỏi Sức khoẻ; mặc định không có sự cố nên thẻ ẩn.
  api.fallback('GET', '/admin/ops/health', { generatedAt: '2026-10-28T03:00:00.000Z', problems: [], cronJobs: [] });
  // Hôm nay và Sức khoẻ (chỉ ADMIN) đọc số chống gian lận, Báo cáo đọc phễu Đổi rác; mặc định mọi số bằng 0, không có ô đỏ.
  api.fallback('GET', '/admin/analytics/launch-watch', EMPTY_LAUNCH_WATCH);
  api.fallback('GET', '/me/loyalty/member-card', { posCreditEnabled: true });
}

const EMPTY_LAUNCH_WINDOW: LaunchWatchWindowDTO = {
  funnel: { rows: RECYCLE_FUNNEL_STEPS.map((step) => ({ step, web: 0, miniapp: 0, total: 0 })), confirmedRequests: 0, confirmedUsers: 0 },
  fraud: {
    unverifiedPhone: { totalRequests: 0, requests: 0, users: 0, pointsAwarded: 0 },
    zeroGift: { attached: 0, accounts: 0, maxPerAccount: 0, ordersOverOne: 0, ordersBelowMin: 0, countedSince: '2026-10-28T03:00:00.000Z' },
    freeShipRecycle: { orders: 0, users: 0, totalOrders: 0, shareOfOrdersPct: 0, withConfirmedWaste: 0 },
  },
};
export const EMPTY_LAUNCH_WATCH: LaunchWatchDTO = {
  generatedAt: '2026-10-28T03:00:00.000Z',
  windows: { h72: EMPTY_LAUNCH_WINDOW, d7: EMPTY_LAUNCH_WINDOW, d30: EMPTY_LAUNCH_WINDOW },
  secondOrder: { windowDays: 14, matured: { customers: 0, withSecond: 0 }, pending: { customers: 0, withSecond: 0 } },
  webhookRejects: { thresholdPerHour: 10, sources: [] },
};

// ─────────────────────────── Dữ liệu mẫu dùng chung ───────────────────────────

export const E2E_TOKENS = { accessToken: 'e2e-access-token', refreshToken: 'e2e-refresh-token' } as const;

export function makeUser(over: Partial<AuthUser> & Pick<AuthUser, 'id'>): AuthUser {
  return {
    role: 'CUSTOMER',
    fullName: 'Khách E2E',
    phone: '0901234567',
    referralCode: 'E2EREF',
    pointsBalance: 0,
    pointsConvertedBalance: 0,
    walletBalance: 0,
    ...over,
  };
}

/**
 * Phiên đăng nhập giả: mọi đường restore() có thể đi (refresh token đã lưu, Zalo silent login,
 * guest fallback — xem apps/miniapp/src/store/auth.ts) đều ra CÙNG user, và GET /me trả
 * onboarded:true để OnboardingGate không che màn hình.
 */
export function mockSession(api: MockApi, user: AuthUser): AuthUser {
  const login: LoginResponse = { ...E2E_TOKENS, user };
  api.post('/auth/guest', login);
  api.post('/auth/zalo-mini-app', login);
  api.post('/auth/refresh', login);
  const me: MeProfile = {
    id: user.id,
    fullName: user.fullName ?? null,
    email: null,
    avatarUrl: null,
    dob: null,
    onboarded: true,
    segments: [],
  };
  api.get('/me', me);
  // Mặc định cho khối dùng chung toàn app (dự án 4a): badge tab Đơn hàng gọi ở MỌI trang gốc.
  // Spec cần số khác thì đăng ký lại SAU (đăng ký sau thắng) — và phải đăng ký SAU mọi mock
  // '/orders/:code' vì pattern đó cũng khớp '/orders/active-count'.
  api.get('/orders/active-count', { count: 0 });
  // Số đơn theo tab của trang Cá nhân (một lời gọi); mặc định không có đơn nào.
  api.get('/orders/status-counts', ZERO_ORDER_COUNTS);
  // Dải "Việc cần làm" ở Trang chủ (chỉ gọi khi badge > 0): mặc định không có việc.
  api.get('/orders/home-todo', EMPTY_HOME_TODO);
  // Cá nhân của nhân viên/đại lý hỏi điểm quầy để chỉ hiện "Nhận hàng tại điểm" khi có quầy; mặc định không có quầy nào.
  api.get('/waste/desk/points', []);
  // Kệ "Mua lại" (Home + tab Đơn hàng) — mặc định khách chưa mua gì.
  api.get('/me/purchased-items', { items: [], nextCursor: null });
  // Trang Danh mục/Tìm kiếm (dự án 4b) — mọi endpoint nó gọi, mặc định rỗng đúng shape để mở /browse
  // không rơi vào E2E_UNMOCKED. `/categories` + `/search/suggest` chưa spec nào mock; `/products`
  // (kể cả tham số lọc mới: sort, minPrice, inStock, rating…) và `/brands` bị spec ghi đè bằng
  // dữ liệu riêng (đăng ký sau thắng).
  api.get('/categories', []);
  api.get('/search/suggest', []);
  api.get('/brands', []);
  api.get('/products', { data: [], meta: { page: 1, limit: 30, total: 0 } });
  // Lưới "Gợi ý cho bạn" cuối Trang chủ (W47) hỏi gợi ý riêng mỗi lần khách đã đăng nhập cuộn tới: mặc định chưa có gợi ý riêng.
  api.get('/products/for-you', []);
  // Trang chủ (dự án 4b): dải "Đơn đang giao / kỳ định kỳ" gọi danh sách đơn (chỉ khi badge > 0) và
  // /me/subscriptions ở MỌI lần mở `/`. Mặc định: không có đơn, không có kỳ. Đăng ký '/orders' ở đây
  // (literal) không đè '/orders/:code' hay '/orders/active-count' — router ưu tiên mẫu cụ thể hơn.
  api.get('/orders', { data: [], meta: { page: 1, limit: 1, total: 0 } });
  api.get('/me/subscriptions', []);
  loyaltyDefaults(api);
  // Chi tiết đơn (dự án 4a/D2): usePublicConfig (cửa sổ đổi/trả, hotline) và khối "Hoàn tiền" (OrderRefunds)
  // chạy ở MỌI đơn. Mặc định: config công khai chuẩn, đơn không có khoản hoàn nào.
  api.get('/config/public', publicConfig());
  api.get('/orders/me/refunds', []);
  // Cổng nhận mã thẻ (?claim=) đọc số món trong giỏ ở MỌI trang; khối "Quà khách mới" gọi ở Trang chủ/Đơn hàng.
  // Mặc định: giỏ rỗng, khách không còn là khách mới (giữ bố cục Trang chủ cũ). Dùng fallback vì nhiều spec mock giỏ
  // trong beforeEach rồi mới gọi mockSession: mặc định không được đè giỏ của spec.
  const emptyCart: CartSummary = {
    items: [],
    couponCode: null,
    subtotal: 0,
    discount: 0,
    freeship: false,
    freeshipThreshold: 200000,
    itemCount: 0,
  };
  api.fallback('GET', '/cart', emptyCart);
  // Thử nghiệm nội bộ khu Thực phẩm/Hoa: PROD cờ tắt thì mọi người xem nhận không có quyền và không có khu nào.
  api.fallback('GET', '/zones/internal-preview', { eligible: false, zones: [] });
  api.fallback('GET', '/zones/internal-preview/:param/products', { data: [], page: 1, limit: 24, total: 0, totalPages: 0 });
  const offer: NewCustomerOffer = { isNewCustomer: false, welcomeVoucher: null };
  api.fallback('GET', '/me/new-customer-offer', offer);
  return user;
}

/** Cấu hình công khai của Mini App cộng cờ chỉ web đọc (tự mở Mini App trên web điện thoại W42, mời xác minh bằng Zalo W80-01). */
export type MockPublicConfig = PublicConfig & { mobileMiniappRedirectEnabled?: boolean; zaloLinkPublic?: boolean };

export function publicConfig(over: Partial<MockPublicConfig> = {}): MockPublicConfig {
  return {
    freeshipThreshold: 200000,
    subscribeDiscountPct: 0.12,
    affiliateWalletMultiplier: 1.5,
    cashbackHoldDays: 30,
    waste: { enabled: false, dropoff: false, mailin: false, pickup: false },
    mobileMiniappRedirectEnabled: false,
    // Như DB tạm của web-gate.sh / e2e.yml (seedSeasonalThemeNone): Trang chủ không có khối mùa lễ trừ khi spec bật.
    seasonalTheme: 'none',
    ...over,
  };
}

export function wasteMe(over: Partial<WasteMeDTO> = {}): WasteMeDTO {
  return {
    programmeEnabled: false,
    eligibility: 'OK',
    blocked: false,
    shipLockedAt: null,
    laneFlags: { dropoff: false, mailin: false, pickup: false },
    parcelLimits: { maxWeightKg: 20, maxEdgeCm: 50 },
    balance: { pointsBalance: 0, pointsConvertedBalance: 0, redeemablePoints: 0 },
    monthUsage: { capMonthKey: '2026-10', pointsUsed: 0, pointsCap: 60_000 },
    impactGrams: null,
    thresholds: { mailinMinPoints: 15_000, pickupMinPoints: 10_000, maxOpenRequests: 3 },
    items: [],
    openRequests: [],
    deskPoints: [],
    ...over,
  };
}

const NOW_ISO = '2026-09-20T08:00:00.000Z';

/**
 * OrderDTO đầy đủ field bắt buộc (packages/shared-types/src/order.ts) — ghi đè phần cần test. Dòng mặc định mang trạng
 * thái đánh giá như GET /orders/:code (mỗi lần mua một đánh giá): chưa đánh giá, viết được khi đơn lẻ đã giao.
 */
export function makeOrder(over: Partial<OrderDTO> & Pick<OrderDTO, 'code'>): OrderDTO {
  const reviewable = over.status === 'DELIVERED' && (over.type ?? 'RETAIL') === 'RETAIL';
  return {
    id: `id-${over.code}`,
    type: 'RETAIL',
    status: 'CONFIRMED',
    subtotal: 130000,
    discount: 0,
    shippingFee: 19000,
    total: 149000,
    pointsEarned: 14,
    pointsUsed: 0,
    paymentMethod: 'COD',
    paymentStatus: 'UNPAID',
    shippingAddress: {
      recipient: 'Nguyễn Văn A',
      phone: '0901234567',
      province: 'TP. Hồ Chí Minh',
      district: 'Quận 1',
      ward: 'Phường Bến Nghé',
      street: '123 Lê Lợi',
      provinceCode: '79',
      districtCode: '760',
      wardCode: '26734',
    },
    shippingPartner: null,
    shippingCode: null,
    shippingStatus: null,
    trackingLink: null,
    shippingHistory: [],
    hasRecyclingPickup: false,
    recyclingNote: null,
    gomdonOrderId: null,
    gomdonPartnerCode: null,
    gomdonStatus: null,
    gomdonCancelStatus: null,
    manualHandling: false,
    items: [
      {
        id: `item-${over.code}`,
        variationId: 'var-1',
        productName: 'Nước Rửa Chén Sinh Học Tubu 500ml',
        productSlug: 'nuoc-rua-chen-tubu',
        variationName: 'Hương Chanh Gừng',
        unitPrice: 65000,
        quantity: 2,
        backorderedQty: 0,
        total: 130000,
        reviewId: null,
        reviewable,
      },
    ],
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...over,
  };
}
