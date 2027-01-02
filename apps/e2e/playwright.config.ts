import { readFileSync } from 'fs';
import path from 'path';
import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

/**
 * Playwright E2E Configuration — Tubu Tree
 *
 * Ports:
 *   API       → PORT trong apps/api/.env (dev local: 3001 — cũng là mặc định mà miniapp
 *               src/services/api.ts và web next.config.mjs gọi tới; CI e2e.yml ghi PORT=3111).
 *               Ghi đè bằng E2E_API_PORT nếu cần.
 *   Web Admin / Web Customer → http://localhost:3112 (Next.js, apps/web/package.json)
 *   Mini App  → http://localhost:3113 (Vite / ZMA, apps/miniapp/package.json)
 *   Ghi đè bằng E2E_WEB_PORT / E2E_MINIAPP_PORT khi máy dùng chung và cổng mặc định đang bị
 *   chương trình khác giữ (reuseExistingServer sẽ dùng nhầm server lạ).
 *
 * Phạm vi chạy:
 *   - Mặc định: cả 4 project (API, Web Admin, Web Customer, Zalo Mini App) + 3 webServer.
 *     Cần Docker DB (pnpm dev:infra: Postgres :5434, Redis :6381).
 *   - Chỉ web (E2E_SCOPE=web): project "Web Admin", "Web Customer", "Web Customer Mobile" + webServer API
 *     và web, không Vite. Cổng đổi bằng E2E_WEB_PORT / E2E_MINIAPP_PORT / E2E_API_PORT. Chạy qua
 *     scripts/web-gate.sh (DB + Redis tạm).
 *   - Chỉ miniapp (E2E_SCOPE=miniapp, hoặc `pnpm --filter @tubutree/e2e test:miniapp`):
 *     chỉ project "Zalo Mini App" + chỉ webServer Vite. Các spec miniapp mock toàn bộ API
 *     (tests/support/mock-api.ts) nên KHÔNG cần API/DB. Project API / Web Admin bị bỏ hẳn
 *     (trước đây chỉ bỏ server nên api.spec/admin.spec vẫn chạy và fail connection-refused).
 *   - Chỉ web admin (E2E_SCOPE=web-admin): chỉ project "Web Admin" + chỉ webServer Next. Các spec admin mock mọi lệnh gọi /api/ nên KHÔNG cần API/DB.
 *
 * webServer: Local reuseExistingServer=true → dùng lại `pnpm dev` đang chạy nếu có; CI tự spawn
 * rồi chờ health trước khi chạy test.
 */

/** Đọc PORT từ apps/api/.env (cùng file global-setup.ts đọc JWT secret). */
function apiPortFromEnvFile(): string | undefined {
  try {
    const content = readFileSync(path.resolve(__dirname, '../api/.env'), 'utf-8');
    const m = /^\s*PORT\s*=\s*["']?(\d+)["']?\s*$/m.exec(content);
    return m?.[1];
  } catch {
    return undefined;
  }
}

const API_PORT = process.env.E2E_API_PORT ?? apiPortFromEnvFile() ?? '3001';
process.env.E2E_API_PORT = API_PORT;
const API_URL = `http://localhost:${API_PORT}`;
const WEB_PORT = process.env.E2E_WEB_PORT ?? '3112';
const MINIAPP_PORT = process.env.E2E_MINIAPP_PORT ?? '3113';
const WEB_URL = `http://localhost:${WEB_PORT}`;
const MINIAPP_URL = `http://localhost:${MINIAPP_PORT}`;
// Cổng mặc định nằm trong script `dev` của từng app: chỉ khi ghi đè cổng mới gọi thẳng bộ dựng với cổng mới.
// E2E_WEB_PROD=1 (web-gate.sh): bản build + `next start`. `next dev` dịch từng trang lúc chạy, với nhiều worker song song thì chết giữa chừng (mọi goto sau đó ERR_CONNECTION_REFUSED).
const WEB_PROD = process.env.E2E_WEB_PROD === '1';
const WEB_COMMAND = WEB_PROD
  ? `pnpm --filter @tubutree/web exec next build && pnpm --filter @tubutree/web exec next start -H 0.0.0.0 -p ${WEB_PORT}`
  : process.env.E2E_WEB_PORT
    ? `pnpm --filter @tubutree/web exec next dev -H 0.0.0.0 -p ${WEB_PORT}`
    : 'pnpm --filter @tubutree/web dev';
// E2E_LOG_DIR: ghi stdout/stderr của máy chủ API và web ra file để còn log khi máy chủ chết giữa lần chạy.
const LOG_DIR = process.env.E2E_LOG_DIR;
const withLog = (command: string, name: string) => (LOG_DIR ? `mkdir -p "${LOG_DIR}" && { ${command} ; } > "${LOG_DIR}/webserver-${name}.log" 2>&1` : command);
const MINIAPP_COMMAND = process.env.E2E_MINIAPP_PORT ? `pnpm --filter @tubutree/miniapp exec vite --host 0.0.0.0 --port ${MINIAPP_PORT}` : 'pnpm --filter @tubutree/miniapp dev';

// `test:miniapp` (package.json) không cần cross-env: npm/pnpm đặt npm_lifecycle_event = tên script.
const miniappOnly =
  process.env.E2E_SCOPE === 'miniapp' || process.env.npm_lifecycle_event === 'test:miniapp';

// E2E_SCOPE=web: chỉ API + web (khách, admin), không dựng Vite Mini App. Dùng trong web-gate.sh.
const webOnly = process.env.E2E_SCOPE === 'web';
const webAdminOnly = process.env.E2E_SCOPE === 'web-admin';

type WebServer = NonNullable<Exclude<PlaywrightTestConfig['webServer'], unknown[]>>;

const apiServer: WebServer = {
  command: withLog('pnpm --filter @tubutree/api dev', 'api'),
  url: `${API_URL}/api/health`,
  cwd: '../..',
  // PORT truyền thẳng: main.ts đọc process.env.PORT → server Playwright spawn nghe đúng cổng đang chờ.
  // Khoá Checkout SDK giả: thiếu khoá thì API từ chối mọi đơn có tiền của Mini App. Không khớp Mini App thật nào nên Zalo không nhận được gì.
  env: { PORT: API_PORT, ZALO_CHECKOUT_PRIVATE_KEY: 'e2e-fake-checkout-key', ZALO_MINIAPP_ID: '2222222222' },
  timeout: 180_000,
  // scripts/web-gate.sh tự bật API và chờ nó trả dữ liệu trước (E2E_API_PREBOOTED=1) để `next build` của webServer dưới không dựng trang ISR
  // khi API chưa lên; dùng lại API đó thay vì báo cổng đã bận.
  reuseExistingServer: !process.env.CI || process.env.E2E_API_PREBOOTED === '1',
};
const webServer: WebServer = {
  command: withLog(WEB_COMMAND, 'web'),
  url: WEB_URL,
  cwd: '../..',
  // Web admin gọi đúng API vừa start (mặc định next.config.mjs là :3001). NEXT_PUBLIC_* được nhúng lúc build nên phải có sẵn ở đây.
  // NODE_ENV=production: web-gate.sh export NODE_ENV=test cho API, `next build` không chạy đúng với giá trị đó.
  // NEXT_PUBLIC_ZALO_APP_ID: id giả không bí mật (như web-gate.sh, docker-build.yml) để bản build E2E có nút Zalo như PROD; CI trước đây build thiếu nên
  // spec "Zalo là nút chính" đỏ ở CI mà xanh ở gate máy. Không trang Zalo thật nào nhận id này; phía API ZALO_APP_ID vẫn rỗng.
  env: {
    NEXT_PUBLIC_API_BASE_URL: `${API_URL}/api`,
    API_BASE_URL: `${API_URL}/api`,
    NEXT_PUBLIC_ZALO_APP_ID: process.env.NEXT_PUBLIC_ZALO_APP_ID || '1111111111',
    ...(WEB_PROD ? { NODE_ENV: 'production' } : {}),
  },
  timeout: WEB_PROD ? 600_000 : 180_000,
  reuseExistingServer: !process.env.CI,
};
const miniappServer: WebServer = {
  command: MINIAPP_COMMAND,
  url: MINIAPP_URL,
  cwd: '../..',
  timeout: 180_000,
  reuseExistingServer: !process.env.CI,
};

// Spec tham quan chỉ để chụp ảnh so giao diện: không đưa vào CI làm ca skipped.
const VISUAL_TOUR = process.env.VISUAL_DIR ? [] : [/visual-tour\./];
// Spec ghi dữ liệu dùng chung vào DB tạm, chạy ở project riêng sau khi hai project web khách xong, và nối tiếp nhau:
// - gieo đợt Giờ vàng thật: trong lúc đợt còn (và 60 giây cache fetch của Next sau đó) mọi trang server dựng, Trang chủ trước hết, đều nhúng khối Giờ vàng
//   mà spec khác mock là rỗng ở trình duyệt, nên bố cục nhảy;
// - gán ảnh tạm cho mọi sản phẩm chưa có ảnh: Trang chủ, PDP, hub server dựng đều đổi ảnh.
// Chạy riêng một tệp: thêm `--project="<tên project>" --no-deps`, nếu không Playwright chạy cả hai project web khách trước.
const FLASH_DB_SPEC = /pdp-flash-cls\.web\.spec\.ts/;
const THUMBS_DB_SPEC = /lcp-priority-db\.web\.spec\.ts/;
// - gieo thương hiệu, ảnh, Giờ vàng, vòng quay cho Trang chủ. Đứng SAU tệp LCP: API nhớ danh sách sản phẩm 10-30 giây, tệp này vừa trả ảnh xong mà ca LCP dựng lại `/`
//   ngay thì nhận danh sách cũ không ảnh.
const RAILS_DB_SPEC = /home-brand-rails-db\.web\.spec\.ts/;
// W181: gieo ảnh/video/ảnh phân loại vào một sản phẩm (từ vị trí 20 của danh sách) để E2E thư viện media PDP bằng dữ liệu API thật; trả lại sau spec.
const MEDIA_DB_SPEC = /w181-pdp-media-db\.web\.spec\.ts/;
// Q-T67: vòng quay Giáng Sinh trên API thật; cần E2E_WHEEL_ON=1 (web-gate.sh bật cờ event_wheel.enabled trong DB tạm), ghi người dùng, đơn, quà vào DB tạm.
const WHEEL_DB_SPEC = /event-wheel-real-api\.web\.spec\.ts/;
// Thẻ Đổi xanh ở PDP: bật hai cờ eco và gieo một sự thật Giảm nhựa đã duyệt vào DB tạm, trả lại sau spec.
const ECO_SWAP_DB_SPEC = /eco-swap-pdp-db\.web\.spec\.ts/;
// Chốt chặn đường doanh thu (khách vãng lai, đăng nhập, ba kiện Tubu/Chợ Deli/Hoa, mã giảm, quà vòng quay, huỷ đơn) trên API thật: tự gieo thế giới mẫu
// và tự bật cờ qua PUT /admin/config nên chạy được ở job `db` của CI mà không cần cờ lúc khởi động; đổi cờ khu dùng chung nên đứng cuối chuỗi.
const REVENUE_DB_SPEC = /revenue-guard-real-api\.web\.spec\.ts/;
// Trường API tính ra tới trang món (điểm đánh giá cho Google, lời mời Đặt định kỳ của gian khu): dùng lại thế giới mẫu và cờ của chốt chặn doanh thu.
const SERVED_FIELDS_DB_SPEC = /pdp-served-fields-db\.web\.spec\.ts/;
const DB_SPECS = [FLASH_DB_SPEC, THUMBS_DB_SPEC, RAILS_DB_SPEC, MEDIA_DB_SPEC, WHEEL_DB_SPEC, ECO_SWAP_DB_SPEC, REVENUE_DB_SPEC, SERVED_FIELDS_DB_SPEC];
// Soát khu Thực phẩm/Hoa với danh mục cỡ thật (793 món + 637 hoa): chỉ chạy khi web-gate dựng DB tạm cỡ thật (E2E_ZONES_ON=1 E2E_ZONES_BULK=1), không nằm trong lượt web thường.
const ZONES_BULK_AUDIT = process.env.E2E_ZONES_BULK === '1' ? [] : [/zones-live-audit\.web\.spec\.ts/];
// Bật cờ b2b.gifting_enabled giữa lượt nên không được chạy cùng spec khác: chỉ chạy riêng với E2E_B2B_ON=1.
const B2B_FLAG_FLIP = process.env.E2E_B2B_ON === '1' ? [] : [/corporate-gifts-real-api\.web\.spec\.ts/];
// Cờ "Gợi ý theo món vừa xem" BẬT trên API thật: chỉ chạy ở lượt riêng của web-env-gate.sh (E2E_ZONES_ON=1 E2E_PERSONAL_FEED_ON=1), vì cờ bật đổi lưới Gợi ý của mọi spec Trang chủ.
const PERSONAL_FEED_ON = process.env.E2E_PERSONAL_FEED_ON === '1' ? [] : [/personal-feed-real-api\.(web|miniapp)\.spec\.ts/];
// Trang /tet BẬT trên API thật: chỉ chạy ở lượt riêng (E2E_TET_ON=1); spec chờ ISR thật hai lần nên không nằm trong lượt web thường.
const TET_LANDING_SPEC = /tet-landing(-entry)?-real-api\.web\.spec\.ts/;
const TET_LANDING_ON = process.env.E2E_TET_ON === '1' ? [] : [TET_LANDING_SPEC];
// Luồng lõi của khách ở đúng hai khổ chuẩn 390×844 và 1440×900: "Web Customer Mobile" là Pixel 7 (412px), "Web Customer" là 1280px.
// Tên tệp không đuôi .web.spec.ts nên chỉ chạy ở hai project dưới.
const CORE_VIEWPORT_SPEC = /(core-flows|legal-compliance)\.viewport\.spec\.ts/;
// Spec tự đặt khổ màn nên một project web là đủ: chạy thêm ở project kia chỉ sinh ca bỏ qua, vượt mốc của cổng pw-skips.
const WEBKIT_WEB_SPEC = /(home-tap-prefetch|sticky-bar-grow)\.web\.spec\.ts/;
const MOBILE_ONLY_WEB = [/mobile-flow-audit-360-393\.web\.spec\.ts/, /wheel-entry\.web\.spec\.ts/, /login-guest-buy\.web\.spec\.ts/, /gio-khach-zalo-tab-moi\.web\.spec\.ts/, WEBKIT_WEB_SPEC];
const DESKTOP_ONLY_WEB = [/mobile-nav-safe-area\.web\.spec\.ts/, /pdp-variation-link\.web\.spec\.ts/, /luot-hoi-truoc-api\.web\.spec\.ts/, /bang-thu-bo-sung\.web\.spec\.ts/, /bang-thu-duong\.web\.spec\.ts/];

const allProjects: NonNullable<PlaywrightTestConfig['projects']> = [
  {
    name: 'API',
    // Dấu "/" cuối: request.get('health') → /api/health (path tương đối, KHÔNG bắt đầu bằng "/").
    use: { baseURL: `${API_URL}/api/` },
    testMatch: /.*api\.spec\.ts/,
  },
  {
    name: 'Web Admin',
    use: { ...devices['Desktop Chrome'], baseURL: WEB_URL },
    // Mảng: "admin.spec.ts" (spec gốc) + "admin-analytics.spec.ts" (Task 21) — regex đơn trước đây
    // chỉ khớp đúng "admin.spec.ts" nên file spec admin mới thứ 2 bị bỏ sót hoàn toàn (không match
    // project nào cả → CI `playwright test` không chạy, không báo lỗi).
    testMatch: [/.*admin\.spec\.ts/, /.*admin-analytics\.spec\.ts/, /.*admin-customer-refunds\.spec\.ts/, /.*admin-external-claims\.spec\.ts/, /.*admin-external-stalls\.spec\.ts/, /.*admin-waste\.spec\.ts/, /.*admin-support-chat\.spec\.ts/, /.*admin-all-tabs\.spec\.ts/, /.*admin-category-tree\.spec\.ts/, /.*admin-campaign-health\.spec\.ts/, /.*admin-uat-1440\.spec\.ts/, /.*admin-uat-r2\.spec\.ts/, /.*admin-uat-r3\.spec\.ts/, /.*admin-reviews-paging\.spec\.ts/, /.*admin-discount-split\.spec\.ts/, /.*admin-launch-watch\.spec\.ts/, /.*admin-growth-hub\.spec\.ts/, /.*admin-ops-desk\.spec\.ts/, /.*admin-refill-pairs\.spec\.ts/, /.*admin-eco-facts\.spec\.ts/, /.*admin-gio-g-handover\.spec\.ts/, /.*admin-health-compact\.spec\.ts/,/.*admin-noel\.spec\.ts/, /.*admin-entry-r70\.spec\.ts/, /.*admin-w297-new-screens-375\.spec\.ts/, /.*admin-partner-b2c-failed-orders\.spec\.ts/, /.*admin-flag-groups-21-12\.spec\.ts/, /.*admin-promo-roi\.spec\.ts/, /.*admin-article-quality\.spec\.ts/, /.*admin-article-links\.spec\.ts/, /.*admin-article-brief\.spec\.ts/, /.*admin-reminder-preview\.spec\.ts/, /.*admin-weekly-report\.spec\.ts/, /.*admin-seller-links\.spec\.ts/],
    // Spec admin UAT seed đơn đã trả vào DB tạm dùng chung rồi so doanh thu toàn cục với ảnh chụp đầu tệp. Chạy song song thì
    // đơn E2EW13-A/B của admin-uat-r3 (1.500.000 + 2.000.000) lọt vào khoảng 30 ngày của admin-uat-r2 và ca Báo cáo lệch +3.500.000.
    workers: 1,
  },
  {
    name: 'Web Customer',
    use: { ...devices['Desktop Chrome'], baseURL: WEB_URL },
    testMatch: /.*\.web\.spec\.ts/,
    testIgnore: [...VISUAL_TOUR, ...DB_SPECS, ...ZONES_BULK_AUDIT, ...PERSONAL_FEED_ON, ...B2B_FLAG_FLIP, ...TET_LANDING_ON, ...MOBILE_ONLY_WEB],
  },
  {
    name: 'Web Customer Mobile',
    use: { ...devices['Pixel 7'], baseURL: WEB_URL },
    // ds-parity.shop.spec.ts chạy ở project này và ở "Zalo Mini App": mỗi bên đo trang của mình so với bảng chuẩn chung (support/ds-parity.ts).
    // mua-ngay-lai.shop.spec.ts cũng chạy ở cả hai: cùng một thao tác của khách trên hai app.
    testMatch: [/.*\.web\.spec\.ts/, /.*(ds-parity|mua-ngay-lai)\.shop\.spec\.ts/],
    testIgnore: [...VISUAL_TOUR, ...DB_SPECS, ...ZONES_BULK_AUDIT, ...PERSONAL_FEED_ON, TET_LANDING_SPEC, ...DESKTOP_ONLY_WEB, /corporate-gifts-real-api\.web\.spec\.ts/],
  },
  {
    // Trang web trên iPhone: chỉ spec dựa vào thứ mỗi trình duyệt làm một kiểu, vì WebKit chạy lâu gấp đôi Chromium. Spec đó vẫn chạy ở "Web Customer Mobile".
    name: 'Web Customer WebKit',
    use: { ...devices['iPhone 12'], baseURL: WEB_URL },
    testMatch: WEBKIT_WEB_SPEC,
  },
  {
    // Chỉ chạy khi ba project trên đã xong (và xanh): không trang web khách nào khác được dựng trong lúc đợt Giờ vàng gieo còn sống.
    name: 'Web Customer Flash DB',
    use: { ...devices['Desktop Chrome'], baseURL: WEB_URL },
    testMatch: FLASH_DB_SPEC,
    dependencies: ['Web Customer', 'Web Customer Mobile', 'Web Customer WebKit'],
  },
  {
    // Sau project Giờ vàng (không chồng nhau: đợt gieo dùng sản phẩm thật, ảnh gán tạm đổi PDP của nó). Khổ điện thoại như project Mobile.
    name: 'Web Customer Thumbs DB',
    use: { ...devices['Pixel 7'], baseURL: WEB_URL },
    testMatch: THUMBS_DB_SPEC,
    dependencies: ['Web Customer Flash DB'],
  },
  {
    // Sau project Ảnh gán tạm: cùng ghi cột ảnh sản phẩm và cùng dựng lại Trang chủ nên không chạy chồng nhau.
    name: 'Web Customer Rails DB',
    use: { ...devices['Pixel 7'], baseURL: WEB_URL },
    testMatch: RAILS_DB_SPEC,
    dependencies: ['Web Customer Thumbs DB'],
  },
  {
    // Sau project dải thương hiệu (không chồng nhau: spec này ghi ảnh/video của một sản phẩm vào DB tạm).
    name: 'Web Customer Media DB',
    use: { ...devices['Desktop Chrome'], baseURL: WEB_URL },
    testMatch: MEDIA_DB_SPEC,
    dependencies: ['Web Customer Rails DB'],
  },
  {
    // Sau project media (không chồng nhau): spec này tạo khách, giỏ, đơn và đổi tồn trong DB tạm.
    name: 'Web Customer Wheel DB',
    use: { ...devices['Desktop Chrome'], baseURL: WEB_URL },
    testMatch: WHEEL_DB_SPEC,
    dependencies: ['Web Customer Media DB'],
  },
  {
    // Sau project vòng quay (không chồng nhau): spec này bật hai cờ eco toàn cục và ghi một sự thật Giảm nhựa vào DB tạm.
    name: 'Web Customer Eco Swap DB',
    use: { ...devices['Desktop Chrome'], baseURL: WEB_URL },
    testMatch: ECO_SWAP_DB_SPEC,
    dependencies: ['Web Customer Wheel DB'],
  },
  {
    // Cuối chuỗi: spec này đổi cờ khu dùng chung.
    name: 'Web Customer Revenue DB',
    use: { ...devices['Desktop Chrome'], baseURL: WEB_URL },
    testMatch: REVENUE_DB_SPEC,
    dependencies: ['Web Customer Eco Swap DB'],
  },
  {
    // Sau chốt chặn doanh thu (không chồng nhau): cùng thế giới mẫu, cùng cờ khu.
    name: 'Web Customer Served Fields DB',
    use: { ...devices['Desktop Chrome'], baseURL: WEB_URL },
    testMatch: SERVED_FIELDS_DB_SPEC,
    dependencies: ['Web Customer Revenue DB'],
  },
  {
    name: 'Web Core 390',
    use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, baseURL: WEB_URL },
    testMatch: CORE_VIEWPORT_SPEC,
  },
  {
    name: 'Web Core 1440',
    use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, baseURL: WEB_URL },
    testMatch: CORE_VIEWPORT_SPEC,
  },
  {
    name: 'Zalo Mini App',
    use: { ...devices['iPhone 12'], baseURL: MINIAPP_URL },
    testMatch: [/.*miniapp\.spec\.ts/, /.*(ds-parity|mua-ngay-lai)\.shop\.spec\.ts/],
    testIgnore: [...VISUAL_TOUR, ...PERSONAL_FEED_ON],
  },
];

// CI chia việc (e2e.yml): ba nhóm rời nhau, hợp lại đủ mọi project. E2E_SPLIT=mini chỉ Mini App, E2E_SPLIT=web mọi project còn lại trừ chuỗi ghi DB:
// `--shard` chia theo SỐ ca, mà ca Mini (WebKit) chạy lâu gấp đôi ca web, nên để chung thì ba mảnh cuối toàn ca Mini và nặng gấp đôi.
// E2E_SPLIT=db chạy riêng chuỗi ghi DB trên runner và DB của nó, nên không cần dependencies (để nguyên thì shard nào dính project DB sẽ chạy lại
// toàn bộ web khách trước).
const isDbProject = (p: { testMatch?: unknown }) => DB_SPECS.includes(p.testMatch as RegExp);
// Vòng quay trên API thật chỉ chạy khi web-gate đã bật cờ trong DB tạm (E2E_WHEEL_ON=1); không có cờ thì cả 7 ca chỉ bỏ qua, làm lệch mốc ca bỏ qua.
// Project đứng sau nó trong chuỗi ghi DB thì nối thẳng vào project media: phụ thuộc vào project đã bỏ làm Playwright không nạp được cấu hình.
const enabledProjects =
  process.env.E2E_WHEEL_ON === '1'
    ? allProjects
    : allProjects
        .filter((p) => p.testMatch !== WHEEL_DB_SPEC)
        .map((p) => (p.dependencies?.includes('Web Customer Wheel DB') ? { ...p, dependencies: ['Web Customer Media DB'] } : p));
const isMiniProject = (p: { name?: string }) => p.name === 'Zalo Mini App';
const SPLITS: Record<string, NonNullable<PlaywrightTestConfig['projects']>> = {
  web: enabledProjects.filter((p) => !isDbProject(p) && !isMiniProject(p)),
  mini: enabledProjects.filter(isMiniProject),
  db: enabledProjects.filter(isDbProject).map((p) => ({ ...p, dependencies: [] })),
};
const SPLIT = process.env.E2E_SPLIT;
const splitProjects = SPLIT ? SPLITS[SPLIT] : enabledProjects;
if (!splitProjects) throw new Error(`E2E_SPLIT="${SPLIT}" không hợp lệ, chỉ nhận: ${Object.keys(SPLITS).join(', ')}`);

export default defineConfig({
  testDir: './tests',
  // Project nào tự đặt testIgnore thì thay hẳn dòng này, nên các project đó gộp VISUAL_TOUR vào danh sách của mình.
  testIgnore: VISUAL_TOUR,
  globalSetup: './global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  workers: process.env.CI ? 1 : undefined,
  // CI cần dòng lỗi trong log: chỉ 'html' thì job bị huỷ hoặc đỏ không để lại tên ca nào.
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }], ['./scripts/bang-thu-reporter.mjs']] : 'html',
  use: {
    baseURL: WEB_URL, // Web Admin là default base
    trace: 'on-first-retry',
    // Ảnh của ca hỏng đi vào bảng thử website tự sinh.
    screenshot: 'only-on-failure',
  },
  // Tự khởi động server cần thiết rồi CHỜ tới khi sẵn sàng. cwd = repo root (../..).
  webServer: miniappOnly
    ? [miniappServer]
    : webOnly
      ? [apiServer, webServer]
      : webAdminOnly
        ? [{ ...webServer, url: `${WEB_URL}/admin` }]
        : [apiServer, webServer, miniappServer],
  projects: miniappOnly
    ? allProjects.filter((p) => p.name === 'Zalo Mini App')
    : webOnly
      ? splitProjects.filter((p) => p.name?.startsWith('Web '))
      : webAdminOnly
        ? allProjects.filter((p) => p.name === 'Web Admin')
        : splitProjects,
});
