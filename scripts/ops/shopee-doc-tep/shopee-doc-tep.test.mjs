// node --test scripts/ops/shopee-doc-tep/shopee-doc-tep.test.mjs  (không gọi mạng, chỉ dữ liệu giả)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { docCsv, docXlsx } from './doc-bang.mjs';
import { cheSo, docSao, docSo, nhomLyDo } from './gom.mjs';
import { CA_NHAN, COT_DANH_GIA, COT_DON, DANH_GIA_MAU, DON_MAU, taoCsv, taoXlsx, taoZip } from './tep-mau.mjs';

const LENH = fileURLToPath(new URL('./chay.mjs', import.meta.url));

function chay(t, teps, them = []) {
  const thuMuc = mkdtempSync(path.join(tmpdir(), 'shopee-thu-'));
  t.after(() => rmSync(thuMuc, { recursive: true, force: true }));
  for (const [ten, noiDung] of Object.entries(teps)) writeFileSync(path.join(thuMuc, ten), noiDung);
  const lai = (args = them) => {
    const r = spawnSync(process.execPath, [LENH, thuMuc, ...args], { encoding: 'utf8' });
    const kq = path.join(thuMuc, 'ket-qua');
    const doc = (f) => (existsSync(path.join(kq, f)) ? readFileSync(path.join(kq, f), 'utf8') : '');
    return { ma: r.status, in: r.stdout + r.stderr, baoCao: doc('bao-cao.md'), mon: doc('mon-can-sua.csv'), tep: existsSync(kq) ? readdirSync(kq) : [] };
  };
  return { ...lai(), thuMuc, lai };
}
const doiCot = (cot, cu, moi) => cot.map((c) => (c === cu ? moi : c));
const donXlsx = (cot = COT_DON, dong = DON_MAU) => taoXlsx([cot, ...dong]);
const dgCsv = (cot = COT_DANH_GIA, dong = DANH_GIA_MAU) => taoCsv([cot, ...dong]);

test('đọc xlsx: giữ ô trống, chữ có dấu, chữ định dạng từng phần, ký tự đặc biệt', () => {
  const [bang] = docXlsx(taoXlsx([['a', '', 'c'], ['Chữ & <dấu>', 12, '']]));
  assert.deepEqual(bang.map((d) => Array.from(d, (v) => v ?? '')), [['a', '', 'c'], ['Chữ & <dấu>', '12']]);
  const [b2] = docXlsx(
    taoZip({
      'xl/workbook.xml': '<x:workbook/>',
      'xl/worksheets/sheet1.xml':
        '<x:worksheet><x:sheetData><x:row r="1"><x:c r="B1" t="inlineStr"><x:is><x:r><x:t>Lý do</x:t></x:r><x:r><x:t> hủy&#10;A</x:t></x:r></x:is></x:c><x:c r="C1"/></x:row></x:sheetData></x:worksheet>',
    }),
  );
  assert.equal(b2[0][1], 'Lý do hủy\nA');
});

test('đọc csv: dấu chấm phẩy, tab, ngoặc kép, xuống dòng trong ô, UTF-16', () => {
  assert.deepEqual(docCsv(Buffer.from('\uFEFFa;b\r\n"x;1";"y ""z""\nq"\r\n')), [['a', 'b'], ['x;1', 'y "z"\nq']]);
  assert.deepEqual(docCsv(Buffer.from('\uFEFFa\tb\n1\t2', 'utf16le')), [['a', 'b'], ['1', '2']]);
});

test('đọc số tiền kiểu Việt Nam và kiểu Excel', () => {
  const ca = [['85.000', 85000], ['1.234.000 ₫', 1234000], ['1,234,000', 1234000], ['85000', 85000], ['85000.00', 85000], ['', 0], ['abc', null]];
  for (const [vao, ra] of ca) assert.equal(docSo(vao), ra, vao);
  for (const v of ['85.000,00', '85,000.00', '85000,00', '₫85.000', '8.5E4']) assert.equal(docSo(v), 85000, v);
  for (const v of ['1.234.000,00', '1,234,000.00']) assert.equal(docSo(v), 1234000, v);
});

test('đọc số sao: chữ số đứng trước dấu sao, hoặc chỉ có dấu sao', () => {
  for (const [vao, ra] of [['5', 5], ['5.0', 5], ['5 ★', 5], ['2⭐️', 2], ['4/5', 4], ['3 sao', 3], ['★★★★☆', 4], ['4.5', null], ['', null], ['9', null]]) assert.equal(docSao(vao), ra, vao);
});

test('tiền có đuôi ,00 vẫn cộng đúng; ô tiền không đọc được thì báo', (t) => {
  const doiTien = (f) => DON_MAU.map((d) => d.map((v, i) => (i === 11 ? f(v) : v)));
  assert.match(chay(t, { 'a.xlsx': donXlsx(COT_DON, doiTien((v) => `${v},00`)) }).baoCao, /885\.000đ/);
  assert.match(chay(t, { 'a.xlsx': donXlsx(COT_DON, doiTien((v) => (v === '85.000' ? 'lỗi' : v))) }).baoCao, /ô tiền không đọc được/);
});

test('câu lý do lạ vào nhóm chưa biết, không bị coi là để trống', () => {
  const ma = (c) => nhomLyDo(c).nhom.ma;
  for (const c of ['Hủy bởi người mua: Câu mới hoàn toàn', 'Cancelled by buyer - brand new reason', 'Đã hủy bởi Người mua (câu mới)']) assert.equal(ma(c), 'la', c);
  for (const c of ['Đã hủy', 'Được hủy bởi Người mua', 'Được hủy bởi Người mua. Lý do:', 'Cancelled by buyer']) assert.equal(ma(c), 'trong', c);
  for (const [c, m] of [
    ['Đã hủy bởi Người mua (Người mua không nhận hàng)', 'giao-hong'],
    ['Hủy bởi người mua lý do là: Lý do khác', 'khac'],
    ['Lý do khác', 'khac'],
    ['Được hủy bởi Người mua. Lí do: Tôi muốn cập nhật địa chỉ/sđt nhận hàng', 'doi-dia-chi'],
    ['Quá thời gian thanh toán', 'chua-tra-tien'],
    ['Người mua thanh toán quá hạn', 'chua-tra-tien'],
    ['Muốn thay đổi phương thức thanh toán của đơn hàng', 'kho-tra-tien'],
    ['Không thể hỗ trợ thanh toán khi nhận hàng', 'khong-nhan-cod'],
    ['Không giao được hàng', 'giao-hong'],
    ['Thời gian giao hàng quá lâu', 'cho-lau'],
    ["Don't want to buy anymore", 'doi-y'],
  ]) assert.equal(ma(c), m, c);
});

test('có "Lý do:" thì chỉ xét phần sau, phần đầu viết kiểu nào cũng được', () => {
  for (const dau of ['Người mua yêu cầu hủy. Lý do: ', 'Buyer requested cancellation. Reason: ', 'Đơn hàng bị hủy bởi Người mua. Lí do là: ']) {
    for (const [c, m] of [
      ['Tìm thấy giá rẻ hơn ở chỗ khác', 'gia'],
      ['Muốn nhập/thay đổi mã Voucher', 'ma-giam'],
      ['Muốn thay đổi địa chỉ giao hàng', 'doi-dia-chi'],
      ['Muốn thay đổi sản phẩm', 'doi-mon'],
      ['Đổi ý, không muốn mua nữa', 'doi-y'],
      ['Lý do khác', 'khac'],
      ['Khác', 'khac'],
      ['Câu mới', 'la'],
      ['', 'trong'],
    ]) {
      const kq = nhomLyDo(dau + c);
      assert.deepEqual([kq.nhom.ma, kq.ai], [m, 'Người mua'], dau + c);
    }
  }
});

test('nhóm trả tiền không giành câu của nhóm khác', () => {
  for (const [c, m] of [
    ['Người mua COD không nhận hàng', 'giao-hong'],
    ['Đơn COD giao không thành công', 'giao-hong'],
    ['Mã giảm giá hết hạn khi thanh toán', 'ma-giam'],
    ['Quên nhập mã giảm giá khi thanh toán', 'ma-giam'],
    ['Muốn thanh toán trên ứng dụng khác', 'kho-tra-tien'],
    ['Muốn đổi sang COD', 'kho-tra-tien'],
    ['Giao dịch thanh toán không thành công', 'chua-tra-tien'],
  ]) assert.equal(nhomLyDo(c).nhom.ma, m, c);
});

test('csv có hai ô cùng thiếu ngoặc kép đóng: dừng, không nuốt các dòng ở giữa', () => {
  assert.throws(() => docCsv(Buffer.from('a,b\n"1,x\n"2",y\n"3,z\n"4",t\n')), /csv/);
});

test('một món hai phân loại, ngắt trang ở giữa: đủ tiền', (t) => {
  const [a] = DON_MAU;
  const b = a.map((v, i) => (i === 9 ? '1 lít' : i === 11 ? '150.000' : v));
  assert.match(chay(t, { 'a.xlsx': taoXlsx([COT_DON, a], [COT_DON, b]) }).baoCao, /235\.000đ/);
});

test('hai trang tính trong một tệp: cộng cả hai, trang chép lại không làm đếm đôi', (t) => {
  const [dau, cuoi] = [DON_MAU.slice(0, 4), DON_MAU.slice(4)];
  assert.match(chay(t, { 'a.xlsx': taoXlsx([COT_DON, ...dau], [COT_DON, ...cuoi]) }).baoCao, /6 đơn huỷ trên 8 đơn \(75%\)\*\*.*885\.000đ/);
  assert.match(chay(t, { 'a.xlsx': taoXlsx([COT_DON, ...DON_MAU], [COT_DON, ...DON_MAU]) }).baoCao, /6 đơn huỷ trên 8 đơn \(75%\)\*\*.*885\.000đ/);
  // Đơn GIA003 có hai món, ngắt trang ngay giữa hai món.
  assert.match(chay(t, { 'a.xlsx': taoXlsx([COT_DON, ...DON_MAU.slice(0, 3)], [COT_DON, ...DON_MAU.slice(3)]) }).baoCao, /6 đơn huỷ trên 8 đơn \(75%\)\*\*.*885\.000đ/);
  assert.match(chay(t, { 'a.xlsx': taoXlsx([COT_DON, ...DON_MAU], [['x', 'y'], ['1', '2']]) }).baoCao, /a\.xlsx trang 2/);
});

test('tệp nén hoặc thư mục con: dừng và chỉ cách làm, không bỏ qua trong im lặng', (t) => {
  const r = chay(t, { 'a.xlsx': donXlsx(), 'phan2.zip': taoZip({ 'b.xlsx': 'x' }) });
  assert.equal(r.ma, 1);
  assert.match(r.in, /phan2\.zip.*giải nén/s);
  const c = chay(t, { 'a.xlsx': donXlsx() });
  mkdirSync(path.join(c.thuMuc, 'phan2'));
  const lai = c.lai();
  assert.equal(lai.ma, 1);
  assert.match(lai.in, /phan2/);
  assert.match(chay(t, { 'a.xlsx': donXlsx(), 'b.xlsx.crdownload': 'x' }).baoCao, /b\.xlsx\.crdownload/);
});

test('csv bị cắt giữa ô: dừng, không đếm thiếu', (t) => {
  const du = dgCsv();
  const r = chay(t, { 'dg.csv': du.slice(0, du.indexOf('chai chảy')) });
  assert.equal(r.ma, 1);
  assert.match(r.in, /cắt ngang/);
});

test('không trỏ tên món sang cột ghi chú, họ tên, tỉnh thành', (t) => {
  const r = chay(t, { 'a.xlsx': donXlsx() });
  for (const c of ['Ghi chú', 'Họ tên', 'Tỉnh/Thành phố', 'Quận', 'Tên', 'Tin nhắn', 'Liên hệ', 'Số ĐT', 'Full name', 'Nơi nhận hàng', 'Tên khách hàng']) assert.equal(r.lai(['--cot', `ten-mon=${c}`]).ma, 1, c);
  assert.equal(r.lai(['--cot', 'noi-dung=Nhận xét của khách']).ma, 0);
});

test('che số điện thoại viết nhiều kiểu, giữ nguyên dung tích và mã ngắn', () => {
  for (const s of ['(090) 0000123', '0900  000  123', '0900_000_123', '0900/000/123', '+84 (0) 900000123', '84900000123']) assert.equal(cheSo(`Gel ${s}`), 'Gel [đã che số]', s);
  for (const s of ['Gel 500ml x 2', 'Combo 100 200 300', 'Mã 0123']) assert.equal(cheSo(s), s);
});

test('tệp doanh thu cạnh tệp đúng: bỏ qua và nhắc tên, không chặn cả lượt', (t) => {
  const r = chay(t, { 'don.xlsx': donXlsx(), 'Income.xlsx': taoXlsx([['Mã đơn hàng', 'Ngày đặt hàng', 'Phí cố định'], ['GIA1', '2026-12-02', '1']]) });
  assert.equal(r.ma, 0, r.in);
  assert.match(r.baoCao, /Income\.xlsx/);
});

test('máy không cho đọc thư mục: nói về quyền, không bảo tạo thư mục', { skip: process.getuid?.() === 0 }, (t) => {
  const r = chay(t, { 'a.xlsx': donXlsx() });
  chmodSync(r.thuMuc, 0o000);
  const lai = spawnSync(process.execPath, [LENH, r.thuMuc], { encoding: 'utf8' });
  chmodSync(r.thuMuc, 0o700);
  assert.equal(lai.status, 1);
  assert.match(lai.stderr, /Quyền riêng tư/);
});

test('phân nhóm lý do: tiếng Việt, tiếng Anh, chính tả huỷ/hủy', () => {
  const ca = [
    ['Tự động hủy bởi hệ thống Shopee. Lý do: Đơn hàng chưa thanh toán', 'chua-tra-tien', 'Shopee'],
    ["Cancelled automatically by Shopee's system. Reason: Unpaid Order", 'chua-tra-tien', 'Shopee'],
    ['Được huỷ bởi Người bán. Lý do: Hết hàng', 'het-hang', 'Người bán'],
    ['Cancelled by Seller. Reason: Out of stock', 'het-hang', 'Người bán'],
    ['Được hủy bởi Người mua. Lý do: Muốn thay đổi địa chỉ giao hàng', 'doi-dia-chi', 'Người mua'],
    ['Được hủy bởi Người mua. Lý do: Muốn nhập/thay đổi mã Voucher', 'ma-giam', 'Người mua'],
    ['Được hủy bởi Người mua. Lý do: Muốn thay đổi sản phẩm trong đơn hàng (size, màu sắc, số lượng...)', 'doi-mon', 'Người mua'],
    ['Được hủy bởi Người mua. Lý do: Thủ tục thanh toán quá rắc rối', 'kho-tra-tien', 'Người mua'],
    ['Được hủy bởi Người mua. Lý do: Tìm thấy giá rẻ hơn ở chỗ khác', 'gia', 'Người mua'],
    ['Được hủy bởi Người mua. Lý do: Đổi ý, không muốn mua nữa', 'doi-y', 'Người mua'],
    ['Tự động hủy bởi hệ thống Shopee. Lý do: Người bán giao hàng quá hạn', 'gui-tre', 'Shopee'],
    ['Tự động hủy bởi hệ thống Shopee. Lý do: Giao hàng không thành công', 'giao-hong', 'Shopee'],
    ['', 'trong', 'Chưa rõ'],
    ['Câu chưa từng thấy', 'la', 'Chưa rõ'],
  ];
  for (const [cau, nhom, ai] of ca) {
    const kq = nhomLyDo(cau);
    assert.deepEqual([kq.nhom.ma, kq.ai], [nhom, ai], cau);
  }
});

test('chạy trọn: đúng số đơn, tỉ lệ, món và việc', (t) => {
  const r = chay(t, { 'don.xlsx': donXlsx(), 'danh-gia.csv': dgCsv() });
  assert.equal(r.ma, 0, r.in);
  assert.match(r.baoCao, /6 đơn huỷ trên 8 đơn/);
  assert.match(r.baoCao, /02\/12\/2026 đến 09\/12\/2026/);
  assert.match(r.baoCao, /\| Hết hàng \| 2 \| 33% \| 255\.000đ \|/);
  // Đơn GIA003 có hai món: đếm một đơn, tiền cộng cả hai món.
  assert.match(r.baoCao, /\| Khách chưa trả tiền \| 1 \| 17% \| 270\.000đ \|/);
  assert.match(r.mon, /"Gel rửa chén mẫu","3","4","75%"/);
  assert.match(r.mon, /"Sáp thơm mẫu","0"/);
  assert.match(r.baoCao, /Bể, móp, chảy/);
  assert.match(r.baoCao, /don\.xlsx dòng 8/, 'lý do lạ phải chỉ số dòng trong tệp');
  assert.deepEqual(r.tep.sort(), ['bao-cao.md', 'mon-can-sua.csv']);
});

test('không để lộ tên, số điện thoại, địa chỉ, mã đơn ở kết quả lẫn màn hình', (t) => {
  // Tên món cũng bị trộn số điện thoại.
  const la = DON_MAU[0].map((v, i) => (i === 0 ? 'GIA010' : i === 7 ? 'Gel gọi 0900 000 123' : v));
  const r = chay(t, { 'don.xlsx': donXlsx(COT_DON, [...DON_MAU, la, la.map((v, i) => (i === 0 ? 'GIA011' : v))]), 'danh-gia.csv': dgCsv() });
  assert.equal(r.ma, 0, r.in);
  const tatCa = r.in + r.baoCao + r.mon;
  assert.match(tatCa, /Gel gọi/);
  for (const s of [...CA_NHAN, '0900 000 123', 'GIA00', 'GIA01', 'SPXVN']) assert.ok(!tatCa.includes(s), `lộ: ${s}`);
});

test('cột bắt buộc đổi tên: dừng, nói rõ cột nào, in tên cột đang có, không in dữ liệu', (t) => {
  const r = chay(t, { 'don.xlsx': donXlsx(doiCot(COT_DON, 'Lý do hủy', 'Nguyên nhân huỷ đơn')) });
  assert.equal(r.ma, 1);
  assert.match(r.in, /don\.xlsx.*không thấy cột "Lý do huỷ"/s);
  assert.match(r.in, /Nguyên nhân huỷ đơn/);
  assert.match(r.in, /--cot/);
  assert.deepEqual(r.tep, []);
  for (const s of CA_NHAN) assert.ok(!r.in.includes(s), s);
  const lai = r.lai(['--cot', 'ly-do=Nguyên nhân huỷ đơn']);
  assert.equal(lai.ma, 0, lai.in);
  assert.match(lai.baoCao, /\| Hết hàng \| 2 \|/);
});

test('không cho trỏ cột cần đọc sang cột cá nhân, sai tên trường thì báo', (t) => {
  const r = chay(t, { 'don.xlsx': donXlsx() }, ['--cot', 'ten-mon=Tên Người nhận']);
  assert.equal(r.ma, 1);
  assert.match(r.in, /thông tin khách/);
  assert.equal(r.lai(['--cot', 'bay-ba=Cột']).ma, 1);
});

test('cột đánh giá đổi tên: báo đúng cột số sao', (t) => {
  const r = chay(t, { 'dg.csv': dgCsv(doiCot(COT_DANH_GIA, 'Số sao', 'Điểm chấm')) });
  assert.equal(r.ma, 1);
  assert.match(r.in, /không thấy cột "Số sao"/);
});

test('thiếu cột phụ: vẫn chạy và ghi rõ phần không tính được', (t) => {
  const r = chay(t, { 'don.xlsx': donXlsx(doiCot(COT_DON, 'Tổng giá bán (sản phẩm)', 'Cột tiền mới')) });
  assert.equal(r.ma, 0, r.in);
  assert.match(r.baoCao, /không thấy cột "Tiền món"/);
  assert.doesNotMatch(r.baoCao, /\| 0đ \|/);
});

test('tệp chỉ có đơn huỷ: không bịa tỉ lệ huỷ của món', (t) => {
  const r = chay(t, { 'huy.xlsx': donXlsx(COT_DON, DON_MAU.filter((d) => d[2] === 'Đã hủy')) });
  assert.equal(r.ma, 0, r.in);
  assert.match(r.baoCao, /chưa tính được tỉ lệ/i);
  assert.match(r.mon, /"Gel rửa chén mẫu","3","",""/);
});

test('hai tệp trùng đơn: đếm một lần, lấy trạng thái ở tệp mới hơn', (t) => {
  const cu = DON_MAU.map((d) => (d[0] === 'GIA001' ? d.map((v, i) => (i === 2 ? 'Chờ giao hàng' : i === 3 ? '' : v)) : d));
  const r = chay(t, { 'a.xlsx': donXlsx(COT_DON, cu), 'b.xlsx': donXlsx() });
  utimesSync(path.join(r.thuMuc, 'a.xlsx'), 1000, 1000);
  assert.match(r.lai().baoCao, /6 đơn huỷ trên 8 đơn/);
  utimesSync(path.join(r.thuMuc, 'a.xlsx'), new Date(), new Date(Date.now() + 60000));
  assert.match(r.lai().baoCao, /5 đơn huỷ trên 8 đơn/);
});

test('tệp lạ, tệp khoá mật khẩu, tệp hỏng, thư mục trống: báo cách xử lý', (t) => {
  const khoa = chay(t, { 'k.xlsx': Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0]), Buffer.alloc(600)]) });
  assert.equal(khoa.ma, 1);
  assert.match(khoa.in, /mật khẩu/);
  const hong = chay(t, { 'k.xlsx': Buffer.from('PK\x03\x04hong') });
  assert.equal(hong.ma, 1);
  assert.match(hong.in, /k\.xlsx/);
  const la = chay(t, { 'la.csv': 'Trần Văn Mẫu,0900000123\nx,y\n' });
  assert.equal(la.ma, 1);
  assert.ok(!la.in.includes('Trần Văn Mẫu'), 'tệp không nhận ra thì không in nội dung');
  assert.equal(chay(t, {}).ma, 1);
});

test('một tệp lạ nằm cạnh tệp đúng: vẫn chạy, nhắc tên tệp bị bỏ', (t) => {
  const r = chay(t, { 'don.xlsx': donXlsx(), 'la.csv': 'x,y\n1,2\n' });
  assert.equal(r.ma, 0, r.in);
  assert.match(r.baoCao, /la\.csv/);
});

test('tên món bắt đầu bằng dấu bằng không thành công thức khi mở bằng Excel', (t) => {
  const r = chay(t, { 'don.xlsx': donXlsx(COT_DON, DON_MAU.map((d) => d.map((v, i) => (i === 7 ? '=1+1|x' : v)))) });
  assert.match(r.mon, /"'=1\+1\|x"/);
  assert.match(r.baoCao, /=1\+1\\\|x/);
});

test('--mau tạo tệp giả vào thư mục trống và chạy được, không ghi vào thư mục đã có tệp', (t) => {
  const r = chay(t, {});
  const thu = path.join(r.thuMuc, 'thu');
  mkdirSync(thu);
  const m = spawnSync(process.execPath, [LENH, thu, '--mau'], { encoding: 'utf8' });
  assert.equal(m.status, 0, m.stderr);
  assert.ok(existsSync(path.join(thu, 'ket-qua', 'bao-cao.md')));
  assert.equal(spawnSync(process.execPath, [LENH, thu, '--mau']).status, 1);
});
