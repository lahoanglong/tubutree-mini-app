/**
 * Bảng thử website tự sinh: ghép kết quả e2e của mọi mảnh (apps/e2e/scripts/bang-thu-reporter.mjs) với bang-thu.json.
 * Dùng ở job tổng kết của ci.yml: `node scripts/ci/bang-thu.mjs <thư mục kết quả>`. Chỉ báo, không làm đỏ: ca hỏng đã làm đỏ mảnh e2e của nó.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const NHAN = { dat: 'Đạt', hong: 'HỎNG', nguoi: 'Nhờ người thử', chuaChay: 'CHƯA CHẠY' };

/** Một dòng của bảng. `nguoi` là phần máy không thử được: có nó thì dòng không bao giờ tính là máy đã thử. */
export function cham(dong, ketQua) {
  const cua = (dong.ca ?? []).map((key) => ketQua.filter((k) => k.key === key));
  const hong = cua.flat().filter((k) => k.status === 'failed');
  if (hong.length) return { muc: 'hong', anh: hong.flatMap((k) => k.images ?? []), ghiChu: [...new Set(hong.map((k) => `${k.key} (${k.project})`))].join('; ') };
  if (dong.nguoi) return { muc: 'nguoi', anh: [], ghiChu: dong.nguoi };
  const thieu = (dong.ca ?? []).filter((_, i) => !cua[i].some((k) => k.status === 'passed'));
  if (!cua.length || thieu.length) return { muc: 'chuaChay', anh: [], ghiChu: thieu.join('; ') };
  return { muc: 'dat', anh: [], ghiChu: '' };
}

const DUONG = 'bang-thu-duong.web.spec.ts :: ';

function vePhanDuong(ketQua, o) {
  const cua = new Map();
  for (const k of ketQua.filter((c) => c.key.startsWith(DUONG))) {
    const ten = k.key.slice(DUONG.length);
    cua.set(ten, [...(cua.get(ten) ?? []), k]);
  }
  if (!cua.size) return ['CHƯA CHẠY ca nào.'];
  return [
    '| Đường | Kết quả | Ghi chú |',
    '|---|---|---|',
    ...[...cua].map(([ten, ks]) => {
      const hong = ks.filter((k) => k.status === 'failed');
      const muc = hong.length ? 'hong' : ks.some((k) => k.status === 'passed') ? 'dat' : 'chuaChay';
      const anh = hong.flatMap((k) => k.images ?? []).map((a) => `ảnh: ${a}`).join(', ');
      return `| ${o(ten)} | ${NHAN[muc]} | ${o([...new Set(hong.map((k) => k.project)), anh].filter(Boolean).join(' · '))} |`;
    }),
  ];
}

export function veBang(bang, ketQua) {
  const rows = bang.map((d) => ({ ...d, ...cham(d, ketQua) }));
  const dem = (muc) => rows.filter((r) => r.muc === muc).length;
  const o = (s) => String(s).replace(/\|/g, '\\|');
  return [
    '## Bảng thử website (tự sinh)',
    '',
    `Máy tự thử: ${dem('dat') + dem('hong')}/${rows.length}. Đạt ${dem('dat')}, hỏng ${dem('hong')}, nhờ người thử ${dem('nguoi')}, chưa chạy ${dem('chuaChay')}.`,
    'Đạt nghĩa là đúng trên trình duyệt thật với máy chủ và đăng nhập giả hoặc DB tạm, không thay cho bấm thử web thật.',
    '',
    '| Dòng | Việc | Kết quả | Ghi chú |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${r.so} | ${o(r.ten)} | ${NHAN[r.muc]} | ${o([r.ghiChu, r.anh.map((a) => `ảnh: ${a}`).join(', ')].filter(Boolean).join(' · '))} |`),
    '',
    '## 12 đường chính',
    '',
    ...vePhanDuong(ketQua, o),
    '',
  ].join('\n');
}

function docKetQua(dir) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => /ket-qua-[^/]*\.json$/.test(f)) : [];
  if (!files.length) console.log(`Không thấy tệp kết quả ca e2e trong ${dir}.`);
  return files.flatMap((f) => {
    try {
      const ca = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (!Array.isArray(ca)) throw new Error('không phải danh sách ca');
      return ca;
    } catch (e) {
      console.log(`Không đọc được ${f}: ${e.message}`);
      return [];
    }
  });
}

// Không được ném: bước này đứng trong job tổng kết, lỗi ở bảng báo cáo không được làm đỏ cả lượt kiểm.
function main(dir) {
  try {
    const ketQua = docKetQua(dir);
    const bang = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'bang-thu.json'), 'utf8'));
    const md = veBang(bang, ketQua);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'bang-thu.md'), md);
    console.log(md);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  } catch (e) {
    console.log(`Không dựng được bảng thử website: ${e.message}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv[2] ?? 'bang-thu-out');
