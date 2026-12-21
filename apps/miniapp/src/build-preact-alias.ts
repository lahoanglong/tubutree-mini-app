import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * Mini App chạy Preact (preact/compat) thay React DOM ở dev, e2e và bản build: Zalo cân tổng dung lượng gói, và react-dom một mình nặng 133 KB trong khi
 * preact/compat cùng API chỉ ~12 KB (đo 21/12: tổng gói −123 KB). Mã app, zmp-ui, react-router, react-query, zustand, lucide vẫn nhập `react`/`react-dom`;
 * Vite trỏ các lệnh nhập đó về Preact. Kiểu TS vẫn là @types/react. Unit test (vitest.config.mts) vẫn chạy React; chỗ Preact khác React mà app dựa vào
 * được vá ở preact-parity.ts và kiểm bằng chính Preact ở preact-parity.spec.tsx. Web (Next) không đổi.
 * Trỏ thẳng tới tệp của gói preact (không dùng tên gói) vì pnpm không cho zmp-ui hay react-router thấy preact; mọi lối vào dùng chung một bản `preact`
 * (compat nhập `preact` theo tên, giải từ chính thư mục gói).
 */
const preactDir = path.dirname(createRequire(import.meta.url).resolve('preact/package.json'));
const preactFile = (file: string) => path.join(preactDir, file);

export const PREACT_COMPAT_FILE = preactFile('compat/dist/compat.module.js');

export const PREACT_ALIASES: readonly { find: RegExp; replacement: string }[] = [
  { find: /^react-dom\/client$/, replacement: preactFile('compat/client.mjs') },
  { find: /^react(-dom)?$/, replacement: PREACT_COMPAT_FILE },
  { find: /^react\/jsx(-dev)?-runtime$/, replacement: preactFile('jsx-runtime/dist/jsxRuntime.module.js') },
];

/** Mã của React thật (react, react-dom, scheduler) không được còn trong bản build: còn là có lối nhập chưa qua alias (vd `react-dom/server`). */
export const REACT_RUNTIME_FILE = /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/;

/** Các tệp Preact mà bản build được phép chứa. Tệp Preact khác (bản `.mjs`/`.js` song song, hay một bản preact thứ hai) nghĩa là hai bản Preact cùng chạy: hook mất trạng thái. */
export const PREACT_BUILD_FILES: ReadonlySet<string> = new Set(
  ['dist/preact.module.js', 'hooks/dist/hooks.module.js', 'compat/dist/compat.module.js', 'compat/client.mjs', 'jsx-runtime/dist/jsxRuntime.module.js'].map(preactFile),
);

export function isStrayPreactFile(id: string): boolean {
  return /[\\/]node_modules[\\/]preact[\\/]/.test(id) && !PREACT_BUILD_FILES.has(id);
}
