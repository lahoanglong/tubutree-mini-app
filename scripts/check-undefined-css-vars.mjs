#!/usr/bin/env node
// Repo-root script — CI guardrail mirroring audit's own C2 method (comm -13 defs used).
//
// Quét apps/miniapp/src/**/*.{css,ts,tsx} tìm mọi tham chiếu var(--x), đối chiếu với các
// token được định nghĩa trong 4 file nguồn: design-tokens gốc (gồm theme dealer), tokens.css riêng của
// miniapp, cầu nối theme ZaUI (zaui-bridge.css) và file theme riêng của trang (brand-theme.css).
// Không tự sửa gì — chỉ báo cáo file:line.
//
// Bỏ qua có chủ đích (không phải lỗ hổng):
//  - File test (*.spec.* / *.test.*): chứa chuỗi regex/fixture như `var(--color-` chứ không
//    phải tham chiếu CSS thật.
//  - Mảnh template literal `var(--type-${variant}-size)`: tên biến chỉ có ở runtime, không kiểm
//    tĩnh được (các biến --type-*-size/lh/weight thật đều định nghĩa trong design-tokens).
//  - `--zaui-safe-area-*`: biến runtime do zmp-ui tự đặt (vd --zaui-safe-area-inset-bottom), không
//    nằm trong các file định nghĩa. CHỈ cho qua đúng họ này — trước đây cho qua mọi `--zaui-*` nên tên
//    biến theme ZaUI gõ sai (vd --zaui-light-buton-...) cũng lọt. Biến --zaui-light-* hợp lệ đã được
//    định nghĩa trong zaui-bridge.css nên vẫn qua như thường.
// Khi trích định nghĩa, comment CSS bị bỏ trước — nếu không, một câu chú thích kiểu
// "--font-mono: ..." sẽ bị tính nhầm là đã định nghĩa (đã từng xảy ra).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Danh sách tường minh, không quét thư mục: một file css bất kỳ khai báo biến không được làm im lỗi
// "chưa định nghĩa". Token riêng của trang (brand-theme.css) phải được thêm vào đây có chủ ý.
const DEFINITION_FILES = [
  'packages/design-tokens/src/tokens.css',
  'apps/miniapp/src/css/tokens.css',
  'apps/miniapp/src/css/zaui-bridge.css',
  'apps/miniapp/src/css/brand-theme.css',
  'apps/miniapp/src/css/fresh-market.css',
  // Bảng màu Noel Xanh (`--xmas-*`), chỉ sống dưới [data-season="christmas"]; nạp cùng chunk mùa lễ.
  'packages/design-tokens/src/seasonal-christmas.css',
];

const RUNTIME_PREFIXES = ['zaui-safe-area-'];
// Tên đúng (không phải họ) do mã app đặt lúc chạy trên <html>. Không định nghĩa ở :root vì chỗ dùng có giá trị dự phòng riêng
// (vd cart.tsx `var(--sticky-bar-h, 150px)`), mặc định ở :root sẽ đè mất dự phòng đó.
//  - `--sticky-bar-h`: StickyActionBar (components/ui/sticky-action-bar.tsx) đo chiều cao thanh đang gắn.
//  - `--dx`, `--dd`: lệch ngang và độ trễ của từng giọt nước khi tưới (components/game/garden-hero.tsx), đặt inline trên từng `.tubu-drop`.
//  - `--bx`, `--by`, `--bd`: hướng bay và độ trễ của từng mảnh pháo giấy (components/game/burst.tsx), đặt inline trên từng `.tubu-burst-bit`.
//  - `--tile-size-cut`: chiều cao chỗ tên bị cắt trên thẻ món (components/ui/product-tile.tsx), đặt inline trên `.tubu-tile-size-name`.
const RUNTIME_NAMES = new Set(['sticky-bar-h', 'dx', 'dd', 'bx', 'by', 'bd', 'tile-size-cut']);
const SKIP_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/;

function walk(dir, exts, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.next') continue;
    const p = join(dir, entry);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, exts, out);
    else if (exts.some((e) => p.endsWith(e))) out.push(p);
  }
  return out;
}

const stripCssComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');

const defined = new Set();
for (const f of DEFINITION_FILES) {
  const text = stripCssComments(readFileSync(f, 'utf-8'));
  for (const m of text.matchAll(/--([a-zA-Z0-9-]+)\s*:/g)) defined.add(m[1]);
}

const files = walk('apps/miniapp/src', ['.ts', '.tsx', '.css']).filter((f) => !SKIP_FILE.test(f));
let bad = 0;
for (const f of files) {
  const text = readFileSync(f, 'utf-8');
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    // Nhóm 2 bắt `${` ngay sau tên → đây là mảnh template literal, tên thật chỉ có ở runtime.
    for (const m of lines[i].matchAll(/var\(--([a-zA-Z0-9-]+)(\$\{)?/g)) {
      const name = m[1];
      if (m[2]) continue;
      if (RUNTIME_PREFIXES.some((p) => name.startsWith(p)) || RUNTIME_NAMES.has(name)) continue;
      if (!defined.has(name)) {
        console.error(`${f}:${i + 1}: var(--${name}) is not defined anywhere`);
        bad++;
      }
    }
  }
}
if (bad > 0) {
  console.error(`\n${bad} undefined CSS variable reference(s).`);
  process.exit(1);
}
console.log('OK — every var(--x) reference is defined.');
