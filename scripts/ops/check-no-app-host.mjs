#!/usr/bin/env node
// Gác CI: chặn chuỗi `app.tubutree.com` MỚI xuất hiện trong mã/cấu hình đang theo dõi bởi git. Tên cũ của web là `app.*`; mặc định, link và chữ gửi
// khách phải dùng `tubutree.com` (xem TB-33/TB-34). Chỉ những chỗ CỐ Ý còn nhắc tới host cũ được liệt kê ở ALLOW dưới đây.
//
//   node scripts/ops/check-no-app-host.mjs          # quét `git ls-files` từ thư mục gốc repo; thoát 0 sạch, 1 có vi phạm (in path:line), 2 lỗi chạy
//   node scripts/ops/check-no-app-host.mjs --root DIR   # quét cây tệp DIR (không cần git), dùng cho test
//
// Không gọi mạng, không ghi tệp. Thêm ngoại lệ mới: thêm một dòng vào ALLOW kèm lý do (đừng nới lỏng mẫu có sẵn).
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PATTERN = /app\.tubutree\.com/i;

/** Dòng chỉ là chú thích (//, *, /*, #, <!--) không đổi hành vi nên được phép nhắc host cũ. */
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|#|<!--)/;

/**
 * Ngoại lệ: `file` (regex trên đường dẫn dùng "/"), `line` (tuỳ chọn: chỉ dòng khớp mới được phép), `why`.
 * Thứ tự không quan trọng; một vi phạm được tha nếu BẤT KỲ dòng ngoại lệ nào khớp.
 */
export const ALLOW = [
  { file: /^docs\/|\.md$/, why: 'tài liệu và hồ sơ lịch sử (docs/ và mọi .md), mô tả trạng thái đã đo tại thời điểm viết' },
  { file: /^docker-compose[^/]*\.yml$/, line: /#.*app\.tubutree\.com/, why: 'chú thích cuối dòng trong compose' },
  { file: /\.(?:spec|test)\.[cm]?[jt]sx?$/, why: 'test dùng host cũ làm dữ liệu hoặc kiểm hành vi của host cũ' },
  { file: /^(?:\.github\/workflows\/|\.claude\/|ops\/|tools\/deploy\/|scripts\/cutover\/)/, why: 'hạ tầng, cutover và deploy: host app.* vẫn là vhost/cert/DNS thật cần kiểm' },
  { file: /^apps\/api\/src\/common\/cors\.ts$/, why: 'CORS còn nhận origin app.* (đang là host phục vụ khi chưa bật 301)' },
  { file: /^apps\/web\/src\/lib\/tenant-subdomain\.ts$/, why: 'nhận diện host app.* (isLegacyAppHost)' },
  { file: /^apps\/web\/src\/middleware\.ts$/, why: 'noindex/301 cho host app.*' },
  { file: /^scripts\/ops\/blog-product-links-report\.mjs$/, line: /SITE_HOSTS = new Set/, why: 'báo cáo link cũ trong bài blog: link app.tubutree.com trong bài vẫn là host nội bộ cần nhận ra' },
  { file: /^scripts\/zalo-review\/check-submission\.mjs$/, line: /['"]app\.tubutree\.com['"]|host === 'app\.tubutree\.com'/, why: 'ALLOWED_HOSTS của bộ kiểm hồ sơ Zalo: host cũ vẫn là host hợp lệ' },
  { file: /(?:^|\/)\.env[^/]*\.example$/, line: /^\s*CORS_ORIGINS\s*=/, why: 'CORS_ORIGINS mẫu liệt kê cả hai origin' },
  { file: /^apps\/api\/src\/config\/go-live\/(?:go-live\.fixtures|env-checks)\.ts$/, line: /app\.tubutree\.com/, why: 'dữ liệu mẫu CORS/ví dụ cookie của go-live:check' },
  { file: /^scripts\/ops\/check-cutover-redirects\.mjs$/, line: /app\.tubutree\.com/, why: 'công cụ kiểm cutover, đích mặc định chỉ để thử' },
  { file: /^scripts\/ops\/check-no-app-host\.mjs$/, why: 'chính tệp này' },
];

const BINARY_EXT = /\.(?:png|jpe?g|gif|webp|ico|svg|woff2?|ttf|otf|pdf|zip|gz|mp4|mov|lock|lockb|map)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'www', 'build', 'coverage']);

/** `files`: `[{ path, text }]` (path dùng "/"). Trả `[{ path, line, text }]` vi phạm. */
export function findViolations(files) {
  const out = [];
  for (const f of files) {
    if (!PATTERN.test(f.text)) continue;
    const rules = ALLOW.filter((r) => r.file.test(f.path));
    if (rules.some((r) => !r.line)) continue;
    f.text.split('\n').forEach((text, i) => {
      if (!PATTERN.test(text) || COMMENT_LINE.test(text) || rules.some((r) => r.line.test(text))) return;
      out.push({ path: f.path, line: i + 1, text: text.trim().slice(0, 160) });
    });
  }
  return out;
}

function readText(abs) {
  try {
    const buf = readFileSync(abs);
    return buf.includes(0) ? null : buf.toString('utf8');
  } catch {
    return null;
  }
}

export function collectFromGit(root) {
  const list = execFileSync('git', ['ls-files', '-z'], { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString('utf8').split('\0').filter(Boolean);
  return list.filter((p) => !BINARY_EXT.test(p)).map((p) => ({ path: p, text: readText(path.join(root, p)) })).filter((f) => f.text !== null);
}

export function collectFromDir(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const abs = path.join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else if (!BINARY_EXT.test(name)) {
        const text = readText(abs);
        if (text !== null) out.push({ path: path.relative(root, abs).split(path.sep).join('/'), text });
      }
    }
  };
  walk(root);
  return out;
}

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--root');
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  let files;
  try {
    files = i >= 0 ? collectFromDir(path.resolve(argv[i + 1] ?? '.')) : collectFromGit(repoRoot);
  } catch (e) {
    console.error(`Không đọc được cây tệp: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  const bad = findViolations(files);
  if (bad.length === 0) {
    console.log(`OK: không có chuỗi app.tubutree.com ngoài danh sách cho phép (${files.length} tệp đã quét).`);
    return;
  }
  for (const v of bad) console.error(`${v.path}:${v.line}: ${v.text}`);
  console.error(`\nLỖI: ${bad.length} chỗ nhắc app.tubutree.com. Dùng https://tubutree.com; nếu chỗ này CỐ Ý còn host cũ, thêm ngoại lệ có lý do vào ALLOW trong scripts/ops/check-no-app-host.mjs.`);
  process.exit(1);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
