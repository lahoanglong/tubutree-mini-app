#!/usr/bin/env node
// Đọc tệp đơn hàng và tệp đánh giá tải từ trang người bán Shopee, ra bảng món cần sửa. Chạy trên máy, không gọi mạng, không ghi DB.
//
//   node scripts/ops/shopee-doc-tep/chay.mjs [thư-mục] [--cot ly-do="Tên cột mới"]   # mặc định ~/Downloads/shopee-tubu
//   node scripts/ops/shopee-doc-tep/chay.mjs <thư-mục-trống> --mau                   # tạo tệp GIẢ rồi chạy thử
//
// Kết quả: <thư-mục>/ket-qua/bao-cao.md và mon-can-sua.csv. Thoát 0 là xong, 1 là tệp cần xử lý (đọc câu in ra).
// Tệp tải về có tên và địa chỉ khách: để ngoài repo, repo này công khai.
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { LoiTep, docTep } from './doc-bang.mjs';
import { TEN_LOAI, cheSo, docCotThem, gom, nhanDang } from './gom.mjs';
import { COT_DANH_GIA, COT_DON, DANH_GIA_MAU, DON_MAU, taoCsv, taoXlsx } from './tep-mau.mjs';

const MAC_DINH = path.join(homedir(), 'Downloads', 'shopee-tubu');
const so = (n) => Math.round(n).toLocaleString('vi-VN');
const phanTram = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '');
const ngay = (s) => s.split('-').reverse().join('/');
const oMd = (s) => String(s).replace(/\s+/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/</g, '&lt;');
const dongMd = (ds) => `| ${ds.map(oMd).join(' | ')} |`;
const bangMd = (dau, ds) => [dongMd(dau), `|${dau.map(() => '---').join('|')}|`, ...ds.map(dongMd)].join('\n');
// Ô bắt đầu bằng = + - @ bị Excel coi là công thức.
const oCsv = (v) => `"${String(v).replace(/\s+/g, ' ').replace(/^(?=[=+\-@])/, "'").replace(/"/g, '""')}"`;

const biChan = (e) => e?.code === 'EPERM' || e?.code === 'EACCES';
const KHONG_CO_QUYEN =
  'máy chưa cho Terminal đọc thư mục này. Mở Cài đặt hệ thống, Quyền riêng tư và bảo mật, Tệp và thư mục, bật Thư mục Tải về cho Terminal rồi chạy lại.';

function docThuMuc(thuMuc, them) {
  let muc;
  try {
    muc = readdirSync(thuMuc, { withFileTypes: true }).filter((m) => !/^[.~]/.test(m.name) && m.name !== 'ket-qua');
  } catch (e) {
    if (biChan(e)) throw new LoiTep(KHONG_CO_QUYEN);
    if (e.code !== 'ENOENT') throw new LoiTep(`${thuMuc} không phải là thư mục.`);
    throw new LoiTep(`chưa có thư mục ${thuMuc}. Tạo thư mục rồi để tệp tải từ Shopee vào đó.`);
  }
  const teps = [];
  const loi = [];
  const boQua = [];
  const ten = [];
  // Phần bị bỏ sót làm số đơn thiếu mà không ai biết, nên gặp tệp nén hay thư mục con thì dừng.
  for (const m of muc) {
    if (/\.(xlsx|xls|csv)$/i.test(m.name) && !m.isDirectory()) ten.push(m.name);
    else if (/\.(zip|rar|7z)$/i.test(m.name)) loi.push(`${cheSo(m.name)} là tệp nén. Bấm đúp để giải nén, để tệp bên trong vào thư mục shopee-tubu rồi xoá tệp nén.`);
    else if (m.isDirectory()) loi.push(`${cheSo(m.name)} là thư mục con. Kéo các tệp bên trong ra thư mục shopee-tubu rồi xoá thư mục con.`);
    else boQua.push(cheSo(m.name));
  }
  if (ten.length === 0 && loi.length === 0) throw new LoiTep(`thư mục ${thuMuc} chưa có tệp .xlsx hay .csv nào.`);
  for (const t of ten) {
    const duong = path.join(thuMuc, t);
    try {
      const cacTrang = docTep(readFileSync(duong));
      const luc = statSync(duong).mtimeMs;
      const nhanDuoc = cacTrang.map((b) => nhanDang(b, them));
      if (!nhanDuoc.some(Boolean)) {
        boQua.push(cheSo(t));
        continue;
      }
      nhanDuoc.forEach((nhan, i) => {
        const tenTrang = cacTrang.length > 1 ? `${t} trang ${i + 1}` : t;
        if (!nhan) {
          if (cacTrang[i].flat().some((o) => o)) boQua.push(cheSo(tenTrang));
          return;
        }
        const thieu = nhan.thieu.filter((c) => c.batBuoc);
        if (thieu.length === 0) return void teps.push({ ...nhan, ten: tenTrang, tepGoc: t, luc });
        loi.push(
          [
            `Tệp ${cheSo(tenTrang)} (tệp ${TEN_LOAI[nhan.loai]}): ${thieu.map((c) => `không thấy cột "${c.ten}"`).join(', ')}. Có thể Shopee đã đổi tên cột.`,
            `Các cột đang có: ${nhan.tieuDe.map(cheSo).join(' | ')}`,
            `Cột nào đúng thì chạy lại và thêm: ${thieu.map((c) => `--cot ${c.truong}="Tên cột trong tệp"`).join(' ')}`,
          ].join('\n'),
        );
      });
    } catch (e) {
      if (!(e instanceof LoiTep) && !biChan(e)) throw e;
      loi.push(`Tệp ${cheSo(t)}: ${biChan(e) ? KHONG_CO_QUYEN : e.message}`);
    }
  }
  if (loi.length > 0) throw new LoiTep(loi.join('\n\n'));
  if (teps.length === 0) {
    throw new LoiTep(`không nhận ra tệp nào là đơn hàng hay đánh giá Shopee: ${boQua.join(', ')}. Kiểm tra lại đã tải đúng mục theo hướng dẫn chưa.`);
  }
  teps.sort((a, b) => b.luc - a.luc || a.ten.localeCompare(b.ten));
  return { teps, boQua };
}

function vietBaoCao(kq, teps, boQua) {
  const tien = (n) => (kq.coTien ? `${so(n)}đ` : '');
  const khoang = (k) => (k ? `${ngay(k[0])} đến ${ngay(k[1])}` : 'chưa rõ ngày');
  const phan = ['# Vì sao khách huỷ đơn Shopee'];

  if (kq.coDon) {
    phan.push(
      kq.coTiLe
        ? `**${so(kq.soHuy)} đơn huỷ trên ${so(kq.tongDon)} đơn (${phanTram(kq.soHuy, kq.tongDon)})**, đặt từ ${khoang(kq.ngayDon)}.${kq.coTien ? ` Tiền các đơn huỷ: ${tien(kq.tienHuy)}.` : ''}`
        : `**${so(kq.soHuy)} đơn huỷ**, đặt từ ${khoang(kq.ngayDon)}. Tệp chỉ có đơn huỷ nên chưa tính được tỉ lệ huỷ của từng món. Muốn có thì tải thêm tệp Tất cả đơn cùng khoảng ngày.`,
    );
  }

  const canSua = kq.mon.filter((m) => m.canSua);
  phan.push('## 1. Món cần sửa');
  if (canSua.length === 0) phan.push('Không có món nào bị huỷ từ 2 đơn vì lý do sửa được ở món, hoặc bị chấm từ 3 sao trở xuống.');
  else {
    phan.push(
      bangMd(
        ['Món', 'Đơn huỷ', 'Lý do nhiều nhất', 'Chấm 1 đến 3 sao', 'Việc cần làm'],
        canSua.slice(0, 15).map((m) => [m.ten, kq.coTiLe && m.tong > 0 ? `${m.huy} trên ${m.tong}` : m.huy, m.lyDoChinh, kq.coDanhGia ? m.saoThap : '', m.viec]),
      ),
      `${canSua.length > 15 ? `Còn ${canSua.length - 15} món nữa. ` : ''}Đủ mọi món, tiền và phân loại: mở \`mon-can-sua.csv\` bằng Excel.`,
    );
  }

  if (kq.nhom.length > 0) {
    phan.push(
      '## 2. Vì sao huỷ và việc cần làm',
      bangMd(
        ['Lý do', 'Đơn', 'Phần', ...(kq.coTien ? ['Tiền'] : []), 'Việc cần làm', 'Món hay gặp'],
        kq.nhom.map((n) => {
          const hayGap = [...n.theoMon].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([ten, c]) => `${ten} (${c})`).join('; ');
          return [n.ten, n.don, phanTram(n.don, kq.soHuy), ...(kq.coTien ? [tien(n.tien)] : []), n.viec, hayGap];
        }),
      ),
      `Ai huỷ: ${kq.ai.map(([a, n]) => `${a} ${n}`).join(', ')}.`,
    );
  }

  if (kq.coDanhGia) {
    const thap = kq.sao[2] + kq.sao[3] + kq.sao[4];
    phan.push(
      '## 3. Đánh giá',
      `${so(kq.sao.reduce((a, b) => a + b, 0))} đánh giá, ${khoang(kq.ngayDanhGia)}: ${kq.sao.map((n, i) => `${5 - i} sao ${n}`).join(', ')}.${thap === 0 ? ' Không có cái nào từ 3 sao trở xuống: xem lại lúc tải có chọn đủ mọi mức sao không.' : ''}`,
    );
    const bangChe = kq.mon.filter((m) => m.saoThap > 0).map((m) => [m.ten, m.saoThap, m.danhGia, m.cheGi]);
    if (bangChe.length > 0) phan.push(bangMd(['Món', '1 đến 3 sao', 'Tổng đánh giá', 'Khách chê (máy đoán theo chữ)'], bangChe));
  }

  const luuY = [];
  if (!kq.coDon) luuY.push('Chưa có tệp đơn hàng, nên chưa biết vì sao khách huỷ.');
  if (!kq.coDanhGia) luuY.push('Chưa có tệp đánh giá.');
  if (kq.coDon && kq.soHuy === 0) luuY.push('Không thấy đơn huỷ nào trong tệp. Kiểm tra lại lúc tải đã chọn Tất cả đơn hoặc Đơn huỷ chưa.');
  for (const t of teps) for (const c of t.thieu) if (c.mat) luuY.push(`Tệp ${cheSo(t.ten)}: không thấy cột "${c.ten}", nên ${c.mat}.`);
  if (kq.dongLa.length > 0) luuY.push(`${kq.dongLa.length} đơn có câu lý do công cụ chưa biết: ${kq.dongLa.slice(0, 10).join(', ')}${kq.dongLa.length > 10 ? ', ...' : ''}.`);
  if (kq.lechTrangThai > 0) luuY.push(`${kq.lechTrangThai} đơn có lý do huỷ nhưng trạng thái không phải đã huỷ, không tính vào đơn huỷ.`);
  if (kq.tienHong > 0) luuY.push(`${kq.tienHong} ô tiền không đọc được, nên số tiền trong báo cáo đang thiếu.`);
  if (kq.dongBo > 0) luuY.push(`${kq.dongBo} dòng thiếu mã đơn, tên món hoặc số sao, đã bỏ qua.`);
  if (boQua.length > 0) luuY.push(`Tệp không phải đơn hàng hay đánh giá, đã bỏ qua: ${boQua.join(', ')}.`);
  luuY.push('Đơn có nhiều món được tính cho từng món trong đơn. Món ít đơn thì tỉ lệ dễ lệch.');
  phan.push('## Lưu ý', luuY.map((l) => `- ${oMd(l)}`).join('\n'));
  return `${phan.join('\n\n')}\n`;
}

function vietMon(kq) {
  const dau = [
    'Món', 'Đơn huỷ', 'Tổng đơn', 'Tỉ lệ huỷ', 'Cần sửa', 'Đơn huỷ vì lý do sửa được ở món', 'Tiền huỷ', 'Lý do nhiều nhất',
    'Phân loại bị huỷ nhiều nhất', 'Chấm 1 đến 3 sao', 'Tổng đánh giá', 'Khách chê', 'Việc cần làm',
  ];
  const dong = kq.mon.map((m) => [
    m.ten, m.huy, kq.coTiLe ? m.tong : '', kq.coTiLe ? phanTram(m.huy, m.tong) : '', m.canSua ? 'Có' : '', m.suaDuoc, kq.coTien ? Math.round(m.tien) : '', m.lyDoChinh,
    m.phanLoaiChinh, m.saoThap, m.danhGia, m.cheGi, m.viec,
  ]);
  return `\uFEFF${[dau, ...dong].map((d) => d.map(oCsv).join(',')).join('\r\n')}\r\n`;
}

function taoMau(thuMuc) {
  mkdirSync(thuMuc, { recursive: true });
  if (readdirSync(thuMuc).length > 0) throw new LoiTep(`--mau chỉ ghi vào thư mục trống, ${thuMuc} đang có tệp.`);
  writeFileSync(path.join(thuMuc, 'GIA-don-hang.xlsx'), taoXlsx([COT_DON, ...DON_MAU]));
  writeFileSync(path.join(thuMuc, 'GIA-danh-gia.csv'), taoCsv([COT_DANH_GIA, ...DANH_GIA_MAU]));
}

function chinh() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { cot: { type: 'string', multiple: true, default: [] }, mau: { type: 'boolean', default: false } } });
  if (values.mau && !positionals[0]) throw new LoiTep('--mau cần tên một thư mục trống.');
  const thuMuc = path.resolve(positionals[0] ?? MAC_DINH);
  const them = docCotThem(values.cot);
  if (values.mau) taoMau(thuMuc);
  const { teps, boQua } = docThuMuc(thuMuc, them);
  const kq = gom(teps);
  const baoCao = vietBaoCao(kq, teps, boQua);
  const ra = path.join(thuMuc, 'ket-qua');
  mkdirSync(ra, { recursive: true });
  writeFileSync(path.join(ra, 'bao-cao.md'), baoCao);
  writeFileSync(path.join(ra, 'mon-can-sua.csv'), vietMon(kq));
  process.stdout.write(`${baoCao}\nĐã lưu vào ${ra}\n`);
}

try {
  chinh();
} catch (e) {
  if (!(e instanceof LoiTep) && e?.code !== 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && e?.code !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') throw e;
  process.stderr.write(`CHƯA CHẠY ĐƯỢC: ${e.message}\nKết quả lần trước (nếu có) không thay đổi.\n`);
  process.exitCode = 1;
}
