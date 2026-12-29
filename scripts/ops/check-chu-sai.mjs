#!/usr/bin/env node
// Gác CI: chặn chữ sai mà người thử website đã gặp (29/12) quay lại trong mã và dữ liệu dựng sẵn.
//
//   node scripts/ops/check-chu-sai.mjs             # quét `git ls-files`; thoát 0 sạch, 1 có vi phạm (in path:line) hoặc dòng chờ đã hết hạn, 2 lỗi chạy
//   node scripts/ops/check-chu-sai.mjs --root DIR  # quét cây tệp DIR (không cần git), không áp danh sách CHO_SUA
//   node scripts/ops/check-chu-sai.mjs --khong-cho # bỏ danh sách CHO_SUA: thấy mọi chỗ còn sai
//
// Chỉ thấy chữ nằm trong repo. Tên món lấy từ Pancake và Chợ Deli, danh mục tỉnh của Pancake nằm trong cơ sở dữ liệu nên không quét được ở đây.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { collectFromDir, collectFromGit } from './check-no-app-host.mjs';

/** 29 tỉnh không còn là tên tỉnh sau sáp nhập 01/07/2025. */
const OLD_PROVINCES = [
  'Hà Giang', 'Yên Bái', 'Bắc Kạn', 'Vĩnh Phúc', 'H(?:oà|òa) Bình', 'Bắc Giang', 'Thái Bình', 'Hải Dương', 'Hà Nam', 'Nam Định', 'Quảng Bình', 'Quảng Nam',
  'Kon Tum', 'Bình Định', 'Phú Yên', 'Ninh Thuận', 'Bình Thuận', 'Đắ[kc] Nông', 'Bình Dương', 'Bà Rịa ?[-–] ?Vũng Tàu', 'Bình Phước', 'Long An', 'Tiền Giang',
  'Bến Tre', 'Trà Vinh', 'Sóc Trăng', 'Hậu Giang', 'Kiên Giang', 'Bạc Liêu',
];

export const RULES = [
  { id: 'hu-thuy-tinh', re: /(?<!\p{L})hủ\s+(?:thuỷ|thủy)\s+tinh/iu, say: 'viết "Hũ thủy tinh"' },
  { id: 'vi-trung', re: /(?<!\p{L})vĩ\s+\d+\s+(?:quả|trứng)/iu, say: 'viết "vỉ 10 quả"' },
  {
    id: 'tinh-cu',
    // Chỉ ô tên tỉnh. Câu chuyện vùng đất, chỉ dẫn địa lý và khu giao theo địa giới cũ được nhắc tên cũ; ô `formerProvince` là chỗ đúng để ghi tên cũ.
    re: new RegExp(`(?<![\\p{L}_])province["']?\\s*[:=]\\s*["'\`](?:[Tt]ỉnh\\s+)?(?:${OLD_PROVINCES.join('|')})\\s*["'\`(,]`, 'u'),
    say: 'ghi tên tỉnh mới, tên cũ để ở formerProvince',
  },
];

/** Tệp không phải chữ khách đọc. */
export const ALLOW = [
  { file: /\.(?:spec|test)\.[cm]?[jt]sx?$|(?:^|\/)(?:__fixtures__|fixtures|tests?)\/|\.fixtures?\.ts$/, why: 'ca kiểm và bản chép dữ liệu nguồn: phải giống nguồn, kể cả chỗ nguồn viết sai' },
  { file: /^docs\/|\.md$/, why: 'hồ sơ tại thời điểm viết' },
  { file: /^scripts\/ops\/data\//, why: 'bản chụp catalog theo ngày, dùng để so' },
  { file: /\/migrations\//, why: 'migration đã chạy, không sửa được' },
  { file: /^scripts\/ops\/check-chu-sai\.mjs$/, why: 'chính tệp này' },
];

/** Chỗ còn sai, bản sửa nằm ở nơi khác. Sửa xong thì cổng đỏ tới khi gỡ dòng tương ứng. `texts`: chữ của từng dòng đang được tha. */
export const CHO_SUA = [
  { file: 'packages/app-core/src/brand-origins.ts', rule: 'tinh-cu', texts: ["'Quảng Nam'", "'Bến Tre'", "'Trà Vinh'"], branch: 'fix/tubu-chu-tu-nguoi-thu-29-12' },
  {
    file: 'apps/api/prisma/reference-data/game-mini/products-snapshot.json',
    rule: 'hu-thuy-tinh',
    texts: ['"[CHO BÉ] Đường hoa dừa Sokfarm', '"Đường hoa dừa Sokfarm'],
    branch: 'chưa có nhánh sửa: tên gốc nằm trên Pancake',
  },
];

/** `files`: `[{ path, text }]`. Trả `[{ path, line, rule, say, text }]`. */
export function findBadWords(files) {
  const out = [];
  for (const f of files) {
    if (ALLOW.some((a) => a.file.test(f.path))) continue;
    // Tệp chép từ macOS có thể ở dạng chữ và dấu tách rời: cùng một chữ mà không khớp mẫu.
    f.text.normalize('NFC').split('\n').forEach((text, i) => {
      for (const r of RULES) if (r.re.test(text)) out.push({ path: f.path, line: i + 1, rule: r.id, say: r.say, text: text.trim().slice(0, 160) });
    });
  }
  return out;
}

/** Tách vi phạm thành `bad` (chặn) và `stale` (chữ trong CHO_SUA đã được sửa). Mỗi chữ chỉ tha một dòng. */
export function settle(found, waiting = CHO_SUA) {
  const excused = new Set();
  const stale = [];
  for (const w of waiting) {
    for (const text of w.texts) {
      const hit = found.find((v) => !excused.has(v) && v.path === w.file && v.rule === w.rule && v.text.includes(text));
      if (hit) excused.add(hit);
      else stale.push({ file: w.file, rule: w.rule, text, branch: w.branch });
    }
  }
  return { bad: found.filter((v) => !excused.has(v)), stale };
}

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--root');
  let files;
  try {
    files = i >= 0 ? collectFromDir(path.resolve(argv[i + 1] ?? '.')) : collectFromGit(fileURLToPath(new URL('../../', import.meta.url)));
  } catch (e) {
    console.error(`Không đọc được cây tệp: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
  const waiting = i >= 0 || argv.includes('--khong-cho') ? [] : CHO_SUA;
  const { bad, stale } = settle(findBadWords(files), waiting);
  for (const v of bad) console.error(`${v.path}:${v.line}: [${v.rule}] ${v.say}: ${v.text}`);
  for (const w of stale) console.error(`${w.file}: [${w.rule}] ${w.text} đã được sửa (${w.branch}): gỡ chữ này trong CHO_SUA.`);
  if (bad.length + stale.length > 0) process.exit(1);
  console.log(`OK: không có chữ sai mới (${files.length} tệp đã quét, ${waiting.length} tệp đang chờ bản sửa).`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
