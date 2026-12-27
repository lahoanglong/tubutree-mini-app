import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildCatalogRedirects } from './src/lib/catalog-redirects.mjs';
import { sentryOrigin } from './src/lib/sentry-origin.mjs';
import { buildCsp } from './src/lib/csp.mjs';
import { buildMiniappRedirects } from './src/lib/miniapp-redirects.mjs';
import { NOT_PREVIEW_SOURCE, PREVIEW_SOURCES, previewFrameAncestors } from './src/lib/preview-frame-ancestors.mjs';

const require = createRequire(import.meta.url);
const { HTML_LIMITED_BOT_UA_RE } = require('next/dist/shared/lib/router/utils/html-bots.js');
const routeMap = require('@tubutree/app-core/route-map.json');

const dirname = path.dirname(fileURLToPath(import.meta.url));

// Chỉ bật standalone khi build Docker (NEXT_STANDALONE=1) — Next standalone dùng
// symlink, fail EPERM trên Windows local `next build`. Docker (Linux) đặt env này.
const standalone = process.env.NEXT_STANDALONE === '1';

const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api';

const sentryConnect = sentryOrigin(process.env.NEXT_PUBLIC_SENTRY_DSN);

/**
 * CSP ở chế độ BÁO CÁO trước, chưa chặn.
 *
 * Refresh token của web đã chuyển sang cookie HttpOnly (xem lib/client-api.ts) nên không còn lấy
 * được qua XSS, nhưng access token vẫn giữ trong bộ nhớ JS runtime, và trang này lại render nhiều
 * URL do người dùng khác nhập (logo nhãn hàng, ảnh bìa gian hàng, video trong Content Kit) — vẫn
 * còn bề mặt để một lỗ XSS đánh cắp access token hoặc mạo danh hành động trong phiên đang mở.
 * CSP là lớp phòng thủ thứ hai chặn bớt việc nhúng mã ngoài, bất kể refresh token nằm ở đâu.
 *
 * Đặt Report-Only vì chính sách này chưa được kiểm chứng trên trình duyệt thật: bật chặn ngay
 * mà thiếu một host nào đó là trang trắng cho khách. Việc đổi sang 'Content-Security-Policy'
 * (bật chặn thật) cần soi báo cáo vi phạm trên môi trường thật trước — chưa làm ở đây, để
 * nguyên Report-Only cho tới khi có quyết định đó.
 *
 * `'unsafe-inline'` cho script là điều Next cần khi chưa dựng nonce qua middleware — nó vẫn
 * chặn được script từ host lạ, tức chặn đường nhúng mã bên ngoài. Báo cáo vi phạm gửi về API (POST /api/csp-report), xem src/lib/csp.mjs.
 */
const csp = buildCsp({ apiBaseUrl, sentryConnect, dev: process.env.NODE_ENV !== 'production' });

/**
 * Trang xem trước nội dung nháp MSS (`/san-pham/_preview`, hợp đồng mục 1.5) là trang DUY NHẤT nhúng được trong iframe, và chỉ từ các origin
 * khai ở biến build MSS_PREVIEW_FRAME_ANCESTORS (rỗng hoặc sai thì `'none'`). Chặn bằng CSP `frame-ancestors` thật (không Report-Only).
 */
const previewAncestors = previewFrameAncestors(process.env.MSS_PREVIEW_FRAME_ANCESTORS, { production: process.env.NODE_ENV === 'production' });
const previewCsp = buildCsp({ apiBaseUrl, sentryConnect, dev: process.env.NODE_ENV !== 'production', frameAncestors: previewAncestors });

/** Header bảo mật chung của mọi trang (trừ chính sách khung, khác nhau giữa trang thường và trang xem trước). */
const commonSecurityHeaders = (policy) => [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
  { key: 'Content-Security-Policy-Report-Only', value: policy.policy },
  ...(policy.reportingEndpoints ? [{ key: 'Reporting-Endpoints', value: policy.reportingEndpoints }] : []),
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // shared-types phát hành CJS (dist/index.js gọi `__exportStar(require(...))` cho cả 33 tệp): webpack không lắc được CJS nên mọi trang tải nguyên
  // barrel (~60 KB thô, ~20 KB gzip) dù chỉ dùng vài hằng. Trỏ vào mã nguồn ESM như Mini App (vite.config.mts) và jest của API; cùng mã nguồn mà dist
  // dựng ra, chỉ khác định dạng mô-đun. Dấu `$` chỉ khớp đúng tên gói (không có đường dẫn con).
  webpack(config, { isServer, nextRuntime, dev }) {
    config.resolve.alias = {
      ...config.resolve.alias,
      '@tubutree/shared-types$': path.join(dirname, '../../packages/shared-types/src/index.ts'),
    };
    // Chỉ gói trình duyệt bản phát hành: máy chủ tra bảng chữ tại chỗ, `next dev` giữ nguyên để sửa chữ là thấy ngay.
    if (!isServer && !nextRuntime && !dev) {
      config.module.rules.push({
        test: /\.tsx?$/,
        include: [path.join(dirname, 'src'), path.join(dirname, '../../packages/app-core/src')],
        enforce: 'pre',
        loader: path.join(dirname, 'inline-copy-loader.cjs'),
      });
    }
    // Bộ định tuyến của Next làm React dựng lại khung trang liên tục khi trang còn đợi mã: lý do nằm trong tệp loader.
    if (!isServer && !nextRuntime) {
      config.module.rules.push({ test: require('./next-defer-loader.cjs').ROUTER_FILES, enforce: 'pre', loader: path.join(dirname, 'next-defer-loader.cjs') });
    }
    // Next đặt minSize 20.000 B cho chunk chung phía trình duyệt. Layout và mỗi trang là điểm vào riêng: nhóm mô-đun dùng chung (cấu hình công khai,
    // chữ hỗ trợ, nav-depth, guest-ui...) nhỏ hơn mức đó thì không được tách mà bị chép vào từng điểm vào, và chỉ cần một trang đổi import là nhóm
    // vỡ, mỗi route khách nặng thêm 2–4 KB gzip. Đo 19/12 trên cùng một cây: 10.000 B làm JS tải lần đầu nhẹ hơn 7–10 KB gzip ở cả sáu route của
    // scripts/ci/web-budget.json, thêm 3–5 tệp mỗi route; 5.000 B nhiều tệp hơn mà nén kém hơn, 30.000 B nặng hơn mặc định.
    if (!isServer && !nextRuntime && !dev && config.optimization?.splitChunks) {
      const { splitChunks } = config.optimization;
      splitChunks.minSize = 10_000;
      // Layout gốc có mặt ở mọi trang: mã của nó nằm trong một chunk riêng thì trang và mã tải lười dùng lại, không chép thêm bản nào, dù nhóm nhỏ hơn
      // minSize. Đo 24/12 trên cùng một cây: sáu route của web-budget.json nhẹ 16–33 KB gzip, ít hơn 6–13 tệp mỗi route.
      splitChunks.cacheGroups = {
        ...splitChunks.cacheGroups,
        shell: {
          name: 'shell',
          chunks: 'all',
          enforce: true,
          priority: 30,
          test(module, { chunkGraph }) {
            const file = module.nameForCondition?.();
            if (!file || /node_modules/.test(file) || !/\.[cm]?[jt]sx?$/.test(file)) return false;
            // Trang lỗi gốc phải chạy được cả khi tệp `shell` không tải nổi, nên mã của nó không nằm trong `shell`.
            const entries = [...chunkGraph.getModuleChunksIterable(module)].map((chunk) => chunk.name);
            return entries.includes('app/layout') && !entries.includes('app/global-error');
          },
        },
      };
    }
    return config;
  },
  reactStrictMode: true,
  poweredByHeader: false, // ẩn header X-Powered-By: Next.js (info-disclosure nhỏ, không cần thiết)
  // Next mặc định bỏ dấu `/` cuối bằng 308 TRƯỚC middleware, nên URL WordPress `/product/<slug>/` đi hai chặng (308 rồi 301). Tắt luật đó để
  // middleware.ts tự xử lý: URL WordPress cũ 301 thẳng tới đích, đường dẫn khác vẫn 308 về dạng không có `/` cuối như trước.
  skipTrailingSlashRedirect: true,
  experimental: {
    webpackBuildWorker: false,
  },
  // Trang động trả metadata theo luồng (sau phần thân) cho mọi UA không nằm trong danh sách này; bot xem trước của Zalo và Cốc Cốc không chạy JS
  // nên cần thẻ meta ngay trong <head>. "Zalo" cũng khớp trình duyệt trong app Zalo của người dùng thật: họ chỉ phải chờ metadata trước khi
  // thấy thân trang ở route động, chấp nhận được. Googlebot có chạy JS nhưng đọc robots/canonical theo HTML đầu: metadata rơi vào <body> khi
  // generateMetadata về sau phần thân (nhãn/danh mục lạ ở /san-pham) thì noindex và canonical bị bỏ qua. Giữ nguyên regex mặc định của Next rồi nối thêm.
  htmlLimitedBots: new RegExp(`${HTML_LIMITED_BOT_UA_RE.source}|Googlebot|Zalo|coccocbot`, 'i'),
  // Không lưu trang 404 của slug lạ vào cache ISR (đầy đĩa khi bot quét): xem isr-cache-handler.mjs. Next tự chép file này vào bản standalone.
  cacheHandler: path.join(dirname, 'isr-cache-handler.mjs'),
  // Mặc định một năm, Next ghi thành `stale-while-revalidate=31535940` trên mọi trang dựng sẵn và RSC của chúng. Trình duyệt hiểu là được dùng ngay bản
  // trong máy rồi mới hỏi lại, nên lần mở đầu sau khi lên bản khách nhận RSC (Safari: cả HTML) trỏ tới chunk đã mất. 0 bỏ chỉ thị đó: trình duyệt hỏi
  // máy chủ trước khi dùng (HTML chưa đổi thì 304, RSC không có ETag nên tải lại đủ). Next chỉ dùng số này để viết header, cache ISR phía máy chủ vẫn theo `revalidate` của từng trang.
  expireTime: 0,
  // SDK Node vá module lúc chạy: để Node tự require thay vì gói vào bundle server.
  serverExternalPackages: ['@sentry/node'],
  // Ảnh chia sẻ gian hàng đọc font và ảnh mặc định bằng readFile lúc chạy (app/s/[slug]/og-render.tsx). Next chỉ chép vào bản
  // standalone những tệp nó thấy qua import, nên hai tệp này phải khai ở đây, nếu không route ảnh trả ảnh nhúng 1x1 trên Docker.
  // Khoá dùng `*` thay `[slug]` vì picomatch hiểu `[slug]` là tập ký tự.
  outputFileTracingIncludes: {
    '/s/*/opengraph-image': ['./src/assets/fonts/BeVietnamPro-SemiBold.ttf', './src/assets/og-default.png'],
    '/gio/*/opengraph-image': ['./src/assets/fonts/BeVietnamPro-SemiBold.ttf', './src/assets/og-default.png'],
    '/quay-qua/anh-chia-se': ['./src/assets/fonts/BeVietnamPro-SemiBold.ttf', './src/assets/og-default.png'],
  },
  ...(standalone ? { outputFileTracingRoot: path.join(dirname, '../../') } : {}),
  ...(standalone ? { output: 'standalone' } : {}),
  // Giữ tắt tối ưu ảnh dù đã lên Next 15.5.x (đã vá lỗ /_next/image): ảnh đã là PNG nhỏ import tĩnh, ảnh khác đến từ host tuỳ ý nên vốn
  // không qua optimizer. Bật lại là một việc riêng (cần remotePatterns + đo tải).
  images: { unoptimized: true },
  transpilePackages: ['@tubutree/shared-types', '@tubutree/app-core'],
  env: {
    NEXT_PUBLIC_API_BASE_URL: process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3001/api',
  },
  // Link cũ/đường dẫn Mini App dán lên web đi tới route web tương ứng (307, Next giữ query của đường vào).
  async redirects() {
    // Danh mục sản phẩm đã chuyển từ "/" sang /san-pham: link cũ "/?q|category|brand" đi theo (xem catalog-redirects.mjs).
    return [
      ...buildCatalogRedirects(),
      ...buildMiniappRedirects(routeMap.routes),
      // Bảng xếp hạng cộng đồng đã bỏ cả ở Mini App; link web cũ đã chia sẻ đi về bảng tin, vĩnh viễn.
      { source: '/cong-dong/xep-hang', destination: '/cong-dong', permanent: true },
      // Link xem đơn rút gọn trong tin Zalo/email của đơn tài khoản (cờ API `notify.short_order_links`): /d/<mã> -> trang đơn của tôi (cần đăng nhập đúng chủ đơn, như link dài).
      // Chỉ mã có ký tự an toàn; mã lạ không khớp nên đi tiếp và ra 404. 307 (không vĩnh viễn) để đổi đích sau này không mắc kẹt trong cache của khách.
      { source: '/d/:code([A-Za-z0-9_-]{1,40})', destination: '/tai-khoan/don-hang/:code', permanent: false },
      // Khu Hoa & Quà tặng: địa chỉ ngắn /hoa về trang thật /hoa-tuoi (cờ zones.flower_enabled tắt thì trang đó 404). 307 để đổi đích sau này không mắc kẹt trong cache.
      { source: '/hoa', destination: '/hoa-tuoi', permanent: false },
      // Ba trang vòng quay cũ của quản trị nay là tab của một trang; `?su-kien=` trên link cũ được Next giữ lại. Tên tab khớp WHEEL_TABS (wheel-admin.tsx).
      { source: '/admin/su-kien-quay-qua/nhiem-vu', destination: '/admin/su-kien-quay-qua?tab=nhiem-vu', permanent: false },
      { source: '/admin/chien-dich-vong-quay', destination: '/admin/su-kien-quay-qua?tab=ti-le', permanent: false },
      { source: '/admin/hieu-qua-khuyen-mai', destination: '/admin/su-kien-quay-qua?tab=lai-lo', permanent: false },
      // Hai màn đã bỏ, link cũ còn lưu: bài hỏi "Chọn đồ sạch" (trùng Chọn Chuẩn Xanh) và trang theo dõi đợt 12.12 đã qua (người mở link cũ vào Báo cáo).
      { source: '/chon-do-sach', destination: '/vuon-xanh/chon-chuan-xanh', permanent: false },
      { source: '/admin/theo-doi-1212', destination: '/admin?tab=reports', permanent: false },
    ];
  },
  // API đã có `helmet()` (apps/api/src/main.ts) nhưng web (trang khách hàng/admin thấy
  // trực tiếp) trước giờ không có header bảo mật nào — Caddy chỉ reverse-proxy thuần,
  // không thêm header. Áp cho mọi route; riêng trang xem trước MSS bỏ X-Frame-Options DENY (header này không có
  // dạng "cho phép origin X") và thay bằng CSP frame-ancestors. Hai `source` bù trừ nhau: xem preview-frame-ancestors.mjs và spec của nó.
  async headers() {
    return [
      {
        source: NOT_PREVIEW_SOURCE,
        headers: [{ key: 'X-Frame-Options', value: 'DENY' }, ...commonSecurityHeaders(csp)],
      },
      ...PREVIEW_SOURCES.map((source) => ({
        source,
        headers: [
          ...commonSecurityHeaders(previewCsp),
          { key: 'Content-Security-Policy', value: `frame-ancestors ${previewAncestors}` },
          { key: 'Cache-Control', value: 'no-store' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      })),
    ];
  },
};

export default nextConfig;
