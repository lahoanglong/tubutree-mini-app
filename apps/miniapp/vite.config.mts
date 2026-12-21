import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import zaloMiniApp from 'zmp-vite-plugin';
import { restructureCssPlugin } from './src/build-css-restructure';
import { dropOverriddenRootVarsPlugin } from './src/build-css-root-vars';
import { dropDemoStoryPresetsPlugin } from './src/build-demo-story-presets';
import { assertMiniappBuildEnv } from './src/build-env';
import { hoistRepeatedStringsPlugin } from './src/build-hoist-strings';
import { PREACT_ALIASES } from './src/build-preact-alias';
import { unaliasModuleNamesPlugin } from './src/build-import-names';
import { preloadTrim } from './src/build-preload-trim';
import { shortChunkNamesPlugin } from './src/build-short-chunk-names';
import { stripTestIdsPlugin } from './src/build-strip-testids';
import { vendorShimsPlugin } from './src/build-vendor-shims';
import { pruneUnusedZauiCssPlugin } from './src/build-zaui-prune';

/**
 * Mở sẵn kết nối tới API trong lúc JS còn tải: lệnh gọi đầu (cấu hình công khai, Trang chủ) không phải chờ DNS + TLS. Hai thẻ vì `fetch` của Mini App không gửi
 * cookie (nhóm kết nối ẩn danh, cần `crossorigin`), còn ảnh sản phẩm (`<img>` qua `/api/img` cùng máy chủ) dùng nhóm kết nối thường.
 */
function apiPreconnect(apiBase: string | undefined): Plugin {
  return {
    name: 'tubu-api-preconnect',
    apply: 'build',
    transformIndexHtml() {
      let origin: string;
      try {
        origin = new URL(apiBase ?? '').origin;
      } catch {
        return [];
      }
      return [
        { tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: '' }, injectTo: 'head-prepend' },
        { tag: 'link', attrs: { rel: 'preconnect', href: origin }, injectTo: 'head-prepend' },
      ];
    },
  };
}

// Các mô-đun shared-types chỉ màn lười dùng nhưng dựng bảng bằng lời gọi hàm ở cấp cao nhất: Rollup không chứng minh được chúng không có tác dụng phụ nên giữ
// chúng ở chỗ barrel `index.ts` được nạp (entry), dù entry không dùng export nào. Khai báo không tác dụng phụ để chúng chỉ nằm ở chunk thật sự dùng chúng.
// Chỉ thêm tệp mà cấp cao nhất chỉ khai báo hằng/bảng (không ghi biến toàn cục, không đăng ký gì).
const PURE_LAZY_MODULES = /\/packages\/shared-types\/src\/product-copy-fallback\.ts$/;
const SHOP_COPY_MODULE = /[\\/]packages[\\/]app-core[\\/]src[\\/]shop-copy\.ts$/;

// Cấu hình Vite cho Zalo Mini App.
// Layout chuẩn zmp: index.html ở gốc project (zmp-cli/extension yêu cầu), entry src/app.tsx.
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'VITE_');
  // Chỉ chặn lúc build: dev vẫn dùng mặc định localhost của services/api.ts.
  if (command === 'build') {
    assertMiniappBuildEnv(mode, env);
  }
  const trim = preloadTrim();
  return {
    root: '.',
    base: '',
    // Ba bước cuối chỉ đổi byte đã nén, không đổi hành vi: gom chuỗi lặp của từng chunk vào hằng đầu chunk (build-hoist-strings.ts, −86 KB thô,
    // gzip +10 KB; phải chạy trước bước kế vì nó đặt lại tên biến), bỏ ` as x` ở chỗ nối giữa các chunk (build-import-names.ts, ~24 KB) và bỏ
    // khai báo `:root` bị ghi đè trong cùng tệp CSS (build-css-root-vars.ts, ~3 KB). Bước cuối đổi tên chunk dùng chung sang 4 ký tự (build-short-chunk-names.ts).
    plugins: [
      zaloMiniApp(),
      react(),
      pruneUnusedZauiCssPlugin(),
      vendorShimsPlugin(),
      dropDemoStoryPresetsPlugin(),
      stripTestIdsPlugin(fileURLToPath(new URL('../..', import.meta.url))),
      trim.plugin,
      apiPreconnect(env.VITE_API_BASE_URL),
      hoistRepeatedStringsPlugin(),
      unaliasModuleNamesPlugin(),
      dropOverriddenRootVarsPlugin(),
      restructureCssPlugin(),
      shortChunkNamesPlugin(),
    ],
    // Hai bản Preact trong một bundle làm hook null: ép một bản duy nhất.
    // shared-types phát hành CJS (dist); Vite gói sẵn CJS nên tên export qua `export *` không thấy được ("Importing binding name ... is not found")
    // khi Mini App lấy giá trị chạy thật (không chỉ kiểu). Trỏ thẳng vào mã nguồn TS như jest của API.
    // react/react-dom trỏ về preact/compat ở cả dev và build (src/build-preact-alias.ts).
    resolve: {
      dedupe: ['preact'],
      alias: [
        { find: '@tubutree/shared-types', replacement: fileURLToPath(new URL('../../packages/shared-types/src/index.ts', import.meta.url)) },
        { find: 'resize-observer-polyfill', replacement: fileURLToPath(new URL('./src/build-resize-observer.ts', import.meta.url)) },
        ...PREACT_ALIASES,
      ],
    },
    esbuild: {
      legalComments: 'none',
    },
    build: {
      target: ['es2020', 'safari13.1'],
      // Dấu logo 60x90 (3,2 KB) nhúng base64 thành 4,3 KB nằm trong entry (gói khởi động) và nặng hơn tệp thật 1,1 KB. Xuất tệp riêng: entry nhẹ đi, tổng nhẹ đi.
      // Các ảnh khác giữ ngưỡng mặc định (undefined).
      assetsInlineLimit: (file) => (file.endsWith('/assets/tubu-logo-mark.png') ? false : undefined),
      // Zalo cân tổng dung lượng thô của bản build. terser (đã có trong lockfile qua peer của vite) nén JS gọn hơn esbuild ~16 KB;
      // `module: true` vì mọi chunk là ES module nên đổi tên được cả biến cấp cao nhất.
      // Bản đồ preload không ghi lại chunk khởi động (đã chạy xong trước mọi import động): xem build-preload-trim.ts.
      // Không chèn polyfill modulepreload (703 byte trong entry): chunk khởi động là import tĩnh nên polyfill không giúp lúc mở app, và trình duyệt
      // không hỗ trợ modulepreload (WebKit trước iOS 17) thì hàm preload của Vite tự dùng rel="preload" as="script", phụ thuộc vẫn tải song song.
      modulePreload: { polyfill: false, resolveDependencies: trim.resolveDependencies },
      minify: 'terser',
      terserOptions: { ecma: 2020, module: true, compress: { drop_console: ['log'], passes: 8, pure_getters: true, keep_fargs: false, unsafe_arrows: true, unsafe_methods: true, hoist_props: true }, format: { comments: false } },
      rollupOptions: {
        treeshake: { moduleSideEffects: (id) => !PURE_LAZY_MODULES.test(id) },
        output: {
          // Tổng bản build là cái Zalo cân, và mỗi chunk nhỏ mang theo import/export + một mục trong bản đồ preload. Gộp chunk dưới 2 KB (hook, api, icon lucide):
          // 2478 → 2464 KB, 244 → 183 tệp, gói khởi động đổi +0.4 KB gzip. KHÔNG nâng ngưỡng: từ 4 KB Rollup nhét cả mô-đun chỉ-lazy
          // (waste-copy, brand-origins…) vào entry, gói khởi động phình +4,6 KB gzip ở 4 KB và +38 KB raw ở 20 KB.
          // 07/12: giữ 2_000. Từ 2_040 Rollup nhét chunk chung chỉ-lazy (progress-bar + use-idempotency-key) vào entry (+856 B), ở 2_300 là 4 chunk (entry +2.442 B, gzip +1.026 B)
          // dù tổng nhẹ hơn ~4 KB: trần entry của mini-entry-baseline.json là số cứng. Tổng nằm sát trần 2385 KiB; cần thêm chỗ thì cắt mã/CSS chết, đừng nâng ngưỡng này.
          experimentalMinChunkSize: 2_000,
          // Rollup mặc định chèn `import"./x.js"` rỗng cho mọi phụ thuộc bắc cầu của từng chunk lười chỉ để trình duyệt tải sớm; bản đồ preload của Vite
          // (`__vite__mapDeps`) đã liệt kê đủ các phụ thuộc đó cho mỗi import động, nên 345 import rỗng ấy chỉ thêm byte (−15 KB tổng, thứ tự chạy mô-đun không đổi).
          hoistTransitiveImports: false,
          // Giữ mẫu tên của zmp-vite-plugin (đuôi `.module.js`), chỉ rút mã băm từ 8 xuống 7 ký tự base64url (42 bit, vẫn hơn 8 ký tự hex = 32 bit):
          // tên chunk lặp lại ở mọi lệnh import và bản đồ preload (~1 600 lần), mỗi lần ngắn 1 byte.
          entryFileNames: 'assets/[name].[hash:7].module.js',
          // Chunk chứa bảng chữ gian hàng luôn mang tên `shop-copy` để scripts/ci/mini-lazy-chunks.cjs dò được nó: Rollup đặt tên chunk theo một
          // mô-đun trong đó, và khi gộp mô-đun nhỏ dùng chung (vd. app-core/api/subscriptions) vào cùng chunk thì tên đổi theo mô-đun kia.
          // `manualChunks` không dùng được ở đây: nó kéo cả bảng chữ gói đầu (phụ thuộc của shop-copy) vào chunk, và entry phải import tĩnh chunk đó.
          chunkFileNames: (chunk) => `assets/${chunk.moduleIds.some((id) => SHOP_COPY_MODULE.test(id)) ? 'shop-copy' : '[name]'}.[hash:7].module.js`,
          assetFileNames: 'assets/[name]-[hash:7][extname]',
          // Tách thư viện nền (React + Router, ZMP SDK, React Query + Zustand) khỏi entry để gói khởi động gọn dưới ngưỡng entry của scripts/ci/bundle-budget.cjs;
          // KHÔNG gộp zmp-ui hay lucide-react vào vendor chung để giữ nguyên các chunk lazy (Sheet, icon trang quản trị).
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            // Chunk giữ tên vendor-react (scripts CI dò theo tên) dù React DOM đã đổi sang Preact (src/build-preact-alias.ts).
            if (/\/node_modules\/(preact|react-router|react-router-dom|@remix-run\/router)\//.test(id)) {
              return 'vendor-react';
            }
            if (id.includes('/node_modules/zmp-sdk/')) {
              return 'vendor-zmp-sdk';
            }
            if (id.includes('/node_modules/@tanstack/') || id.includes('/node_modules/zustand/')) {
              return 'vendor-state';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      port: 3113,
      host: '0.0.0.0',
      proxy: {
        '/api': {
          // Mặc định là API chạy local; muốn gọi API thật phải đặt VITE_API_TARGET rõ ràng (dev chạy nhầm sẽ ghi vào PROD).
          target: process.env.VITE_API_TARGET || 'http://localhost:3001',
          changeOrigin: true,
          secure: false,
        },
      },
    },
  };
});

