#!/usr/bin/env node
// Gác CI: chặn số di động Việt Nam và địa chỉ IPv4 công khai THẬT lọt vào repo. Repo này công khai, ai cũng đọc được.
//
//   node scripts/ops/check-no-real-contact.mjs              # quét tệp git đang theo dõi và tệp mới chưa ignore; 0 sạch, 1 vi phạm, 2 lỗi chạy
//   node scripts/ops/check-no-real-contact.mjs --root DIR   # quét cây tệp DIR (không cần git), dùng cho test
//
// Log CI cũng công khai: chỉ in giá trị ĐÃ CHE. Cần số trong test thì dùng 0900000xxx, cần IP thì dùng 203.0.113.x.
// Script cần giá trị thật thì đọc ~/.config/tubu/ops.env (mẫu: ops/ops.env.example).
// Không bắt được: số trong ảnh, số cố định, số tách qua nhiều dòng, số viết trong ngoặc hoặc trộn hai loại dấu, số mất số 0 đầu,
// số đẹp trùng mẫu giả ở `looksFake` (4 chữ số giống nhau hoặc 5 chữ số liên tiếp), IPv6. Không gọi mạng, không ghi tệp.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Số của cửa hàng, vốn hiện công khai trên website. */
export const PUBLIC_NUMBERS = new Map([
  ['0984606774', 'hotline cho khách'],
  ['0899149229', 'Zalo của Tubu và số kho gom đơn'],
  ['0319585995', 'mã số thuế công ty (10 số, trùng dạng số di động)'],
]);

/**
 * Số giả có sẵn nhưng không theo mẫu nào ở `looksFake`. `masked` là dạng đã che (3 đầu, 2 cuối) để danh sách này không tự làm lộ số.
 * Đừng thêm dòng cho số mới: đổi số đó sang 0900000xxx.
 */
export const ALLOW_MASKED = [
  {
    file: /^apps\/api\/prisma\/migrations\/(?:20260926100000_gomdon_webhook_events_and_state|20261018200000_launch_owner_config)\/migration\.sql$/,
    masked: ['096*****41'],
    why: 'số kho cũ trong migration đã chạy: sửa tệp làm lệch checksum của Prisma',
  },
  { file: /^apps\/api\/src\/common\/mask-pii(?:\.spec)?\.ts$/, masked: ['091*****26', '098*****12'], why: 'chuỗi giống ngày tháng, để thử hàm che số' },
  { file: /^apps\/api\/src\/common\/throttle\/[^/]+\.spec\.ts$/, masked: ['094*****99', '091*****50'], why: 'số giả của test giới hạn lượt' },
  { file: /^apps\/api\/src\/modules\/external-points\/[^/]+\.spec\.ts$/, masked: ['098*****11', '091*****21', '084*****26'], why: 'số giả của test đối chiếu số trên đơn sàn' },
  { file: /^apps\/(?:miniapp\/src\/pages\/external-points\.spec\.tsx|miniapp\/src\/services\/external-points-api\.spec\.ts|e2e\/tests\/quet-ma\.web\.spec\.ts)$/, masked: ['091*****26', '091*****21'], why: 'số giả của test nhận điểm đơn sàn' },
  { file: /^apps\/api\/src\/modules\/loyalty\/loyalty-redeem\.race\.spec\.ts$/, masked: ['090*****87'], why: 'số giả' },
  { file: /^apps\/api\/src\/modules\/support-chat\/support-chat-pii\.spec\.ts$/, masked: ['090*****35'], why: 'số giả' },
  { file: /^apps\/api\/test\/integration-race\/account-deletion-flower\.race-spec\.ts$/, masked: ['091*****44', '098*****22'], why: 'số giả của test xoá tài khoản' },
  { file: /^apps\/e2e\/tests\/admin-uat-r[23]\.spec\.ts$/, masked: ['090*****01', '090*****02', '090*****03'], why: 'số giả' },
  { file: /^docs\/2026-10-20-uat\/D5-tin-nhan-khach\.md$/, masked: ['093*****21'], why: 'số ví dụ trong tài liệu của module Drupal zalo_zns' },
  { file: /^docs\/2026-10-20-uat\/tools\/uiux\/d7\/lib\/sessions\.mjs$/, masked: ['093*****12', '093*****13', '093*****14', '093*****15', '093*****16'], why: 'nhân viên giả, số chạy liên tiếp' },
  { file: /^docs\/2026-10-28-review\/tools\/flows\/[^/]+\.mjs$/, masked: ['090*****01', '090*****03', '090*****05', '090*****06', '090*****07'], why: 'khách giả của luồng chạy thử' },
  { file: /^scripts\/audit\/seed-audit-personas\.ts$/, masked: ['031*****23', '031*****77'], why: 'mã số thuế giả' },
];

/** IP công khai được phép ở đúng tệp; `first` là số đầu của địa chỉ. Đừng thêm dòng cho IP mới trong test: dùng 203.0.113.x. */
export const ALLOW_IP = [
  { file: /^ops\/vietnix-vhost-api\.conf\.phase2$/, first: [103, 104, 108, 131, 141, 162, 172, 173, 188, 190, 197, 198], why: 'dải IP Cloudflare tự công bố' },
  { file: /^apps\/api\/src\/config\/check-edge-script\.spec\.ts$/, first: [104, 172], why: 'IP biên Cloudflare giả' },
  { file: /^apps\/api\/src\/modules\/analytics\/bot-user-agent\.spec\.ts$/, first: [156, 159], why: 'số phiên bản ứng dụng trong user agent' },
  { file: /^apps\/api\/(?:src\/modules\/staff\/attendance\/[^/]+\.spec|test\/integration-race\/attendance-out-of-range\.race-spec)\.ts$/, first: [113], why: 'IP văn phòng giả của test chấm công' },
  { file: /^apps\/api\/src\/modules\/catalog\/story-assets\.service\.spec\.ts$/, first: [93], why: 'IP cũ của example.com' },
  {
    file: /^apps\/(?:api\/src\/common\/vat-invoice-url|api\/src\/modules\/catalog\/image-resize|web\/src\/lib\/admin-order-detail)\.spec\.ts$/,
    first: [172],
    why: 'địa chỉ sát ngoài dải nội bộ 172.16/12, để thử biên của bộ chặn SSRF',
  },
];

const PHONE =/(?:(?<![0-9A-Za-z])|(?<=\\[nrt]))(?<!\d\.)(?:\+?84|0084|0)[ .-]?[35789](?:[ .-]?\d){8}(?![0-9A-Za-z])/g;
// Dấu chấm có thể bị thoát trong regex (`1\.2\.3\.4`).
const IPV4 = /(?:(?<![\w.])|(?<=\\[nrt]))\d{1,3}(?:\\*\.\d{1,3}){3}(?![\w]|\\*\.\d)/g;

/** Số dán từ Zalo hay mang ký tự vô hình giữa các chữ số; test viết chúng nguyên dạng hoặc dạng thoát `\u200b`. */
const dropInvisible = (s) =>
  s.replace(/[\u00ad\u200b-\u200f\u2060-\u2064\ufeff]|\\u(?:00ad|200[b-f]|206[0-4]|feff)/gi, '').replace(/\u00a0|\\u00a0|%(?:20|2B|2F|3A)/gi, ' ');

export const normalizePhone = (raw) => `0${raw.replace(/\D/g, '').replace(/^(?:0084|84|0)/, '')}`;
export const maskPhone = (n) => `${n.slice(0, 3)}*****${n.slice(-2)}`;
export const maskIp = (ip) => `${ip.split('.')[0]}.*.*.*`;

/** Số nhìn là biết giả: dải 0900000xxx, 4 chữ số giống nhau liền nhau, 5 chữ số liên tiếp, hoặc hai nhóm ba số (0xx a bbb ccc). */
export function looksFake(n) {
  if (n.startsWith('0900000') || /(\d)\1{3}/.test(n) || /^0\d{3}(\d)\1\1(\d)\2\2$/.test(n)) return true;
  return ['0123456789', '9876543210'].some((run) => Array.from({ length: 6 }, (_, i) => run.slice(i, i + 5)).some((s) => n.includes(s)));
}

/** Toạ độ SVG và ngày giờ cũng ghép ra đủ chữ số; số điện thoại viết tách thì nhóm nào cũng từ 2 chữ số và chỉ dùng một loại dấu. */
export function isPhoneLayout(raw) {
  const body = raw.replace(/^(?:\+84|84|0084)[ .-]?/, '');
  const seps = new Set(body.match(/[ .-]/g));
  return seps.size <= 1 && body.split(/[ .-]/).every((g) => g.length >= 2);
}

/** Dải nội bộ, dải dành cho tài liệu, và thứ không phải địa chỉ thật: số tiền `1.200.000.000`, IP mẫu toàn số một chữ số như 1.2.3.4. */
export function isHarmlessIp(ip) {
  const parts = ip.split('.');
  const [a, b, c, d] = parts.map(Number);
  if (parts.some((p) => Number(p) > 255 || /^0\d/.test(p)) || parts.every((p) => p.length === 1)) return true;
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)
  );
}

/** `files`: `[{ path, text }]` (path dùng "/"). Trả `[{ path, line, kind, masked }]`. */
export function findViolations(files) {
  const out = [];
  for (const f of files) {
    const masked = new Set(ALLOW_MASKED.filter((r) => r.file.test(f.path)).flatMap((r) => r.masked));
    const first = new Set(ALLOW_IP.filter((r) => r.file.test(f.path)).flatMap((r) => r.first));
    f.text.split('\n').forEach((raw, i) => {
      const text = dropInvisible(raw);
      for (const m of text.matchAll(PHONE)) {
        const n = normalizePhone(m[0]);
        if (!isPhoneLayout(m[0]) || PUBLIC_NUMBERS.has(n) || looksFake(n) || masked.has(maskPhone(n))) continue;
        out.push({ path: f.path, line: i + 1, kind: 'số điện thoại', masked: maskPhone(n) });
      }
      for (const m of text.matchAll(IPV4)) {
        const ip = m[0].replaceAll('\\', '');
        // `Chrome/130.0.0.0`: số phiên bản trong user agent, không phải địa chỉ.
        if (/(?:Chrome|Chromium|CriOS|Edg|EdgA|OPR|Version|SamsungBrowser|FBAV|Zalo)\/$/.test(text.slice(0, m.index))) continue;
        if (isHarmlessIp(ip) || first.has(Number(ip.split('.')[0]))) continue;
        out.push({ path: f.path, line: i + 1, kind: 'địa chỉ IP', masked: maskIp(ip) });
      }
    });
  }
  return out;
}

const SKIP_FILE = /(?:^|\/)pnpm-lock\.yaml$/;
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'www', 'build', 'coverage']);

function readText(abs) {
  const buf = readFileSync(abs);
  return buf.subarray(0, 8000).includes(0) ? null : buf.toString('utf8');
}

function listGit(root) {
  const git = (...args) => execFileSync('git', ['ls-files', '-z', ...args], { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString('utf8').split('\0').filter(Boolean);
  const deleted = new Set(git('--deleted'));
  return [...new Set(git('--cached', '--others', '--exclude-standard'))].filter((p) => !deleted.has(p));
}

function listDir(root) {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name)) continue;
      const abs = path.join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else out.push(path.relative(root, abs).split(path.sep).join('/'));
    }
  };
  walk(root);
  return out;
}

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--root');
  const root = i >= 0 ? path.resolve(argv[i + 1] ?? '.') : fileURLToPath(new URL('../../', import.meta.url));
  let files;
  try {
    files = (i >= 0 ? listDir(root) : listGit(root))
      .filter((p) => !SKIP_FILE.test(p) && statSync(path.join(root, p)).isFile())
      .map((p) => ({ path: p, text: readText(path.join(root, p)) }))
      .filter((f) => f.text !== null);
    if (files.length === 0) throw new Error('không có tệp nào để quét');
  } catch (e) {
    console.error(`Không đọc được cây tệp: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  const bad = findViolations(files);
  if (bad.length === 0) {
    console.log(`OK: không có số điện thoại hay IP thật ngoài danh sách cho phép (${files.length} tệp đã quét).`);
    return;
  }
  for (const v of bad) console.error(`${v.path}:${v.line}: ${v.kind} ${v.masked}`);
  console.error(
    `\nLỖI: ${bad.length} chỗ. Repo này công khai. Dữ liệu thử: dùng 0900000xxx và 203.0.113.x. Script cần giá trị thật: đọc ~/.config/tubu/ops.env (mẫu ops/ops.env.example).` +
      ' Số cửa hàng đã công bố: thêm vào PUBLIC_NUMBERS trong scripts/ops/check-no-real-contact.mjs. Nếu số thật đã được push thì coi như đã lộ, báo chủ dự án.',
  );
  process.exit(1);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
