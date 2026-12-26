// Dữ liệu GIẢ cho test và chạy thử. Tên cột theo hiểu biết về tệp Shopee tiếng Việt, chưa đối chiếu với tệp tải thật.
import { crc32, deflateRawSync } from 'node:zlib';

export const COT_DON = [
  'Mã đơn hàng', 'Ngày đặt hàng', 'Trạng Thái Đơn Hàng', 'Lý do hủy', 'Nhận xét từ Người mua', 'Mã vận đơn', 'SKU sản phẩm', 'Tên sản phẩm',
  'SKU phân loại hàng', 'Tên phân loại hàng', 'Số lượng', 'Tổng giá bán (sản phẩm)', 'Người Mua', 'Tên Người nhận', 'Số điện thoại', 'Địa chỉ nhận hàng',
];
export const COT_DANH_GIA = ['Mã đơn hàng', 'Tên sản phẩm', 'Tên phân loại hàng', 'Người Mua', 'Số sao', 'Nội dung đánh giá', 'Thời gian đánh giá'];

/** Chuỗi cá nhân giả nằm trong tệp mẫu: không chuỗi nào được có mặt trong kết quả. */
export const CA_NHAN = ['khachgia01', 'Nguyễn Thị Giả', '0900000123', '84900000123', '12 Đường Thử', 'Trần Văn Mẫu', 'Lê Thị Vẽ'];

const don = (ma, ngay, trangThai, lyDo, mon, phanLoai, soLuong, tien) => [
  ma, ngay, trangThai, lyDo, 'Gọi Nguyễn Thị Giả 0900000123', 'SPXVN0', 'SP', mon, 'PL', phanLoai, soLuong, tien,
  'khachgia01', 'Nguyễn Thị Giả', '84900000123', '12 Đường Thử, Phường Mẫu',
];
const MUA = 'Được hủy bởi Người mua. Lý do: ';
const MAY = 'Tự động hủy bởi hệ thống Shopee. Lý do: ';
const BAN = 'Được hủy bởi Người bán. Lý do: ';

export const DON_MAU = [
  don('GIA001', '2026-12-02 08:10', 'Đã hủy', `${BAN}Hết hàng`, 'Gel rửa chén mẫu', '500ml', 1, '85.000'),
  don('GIA002', '2026-12-03 09:00', 'Đã hủy', `${BAN}Hết hàng`, 'Gel rửa chén mẫu', '500ml', 2, '170.000'),
  don('GIA003', '2026-12-04 10:00', 'Đã hủy', `${MAY}Đơn hàng chưa thanh toán`, 'Nước giặt mẫu', 'Hương cam', 1, '120.000'),
  don('GIA003', '2026-12-04 10:00', 'Đã hủy', `${MAY}Đơn hàng chưa thanh toán`, 'Gel rửa chén mẫu', '1 lít', 1, '150.000'),
  don('GIA004', '2026-12-05 11:00', 'Đã hủy', `${MUA}Muốn nhập/thay đổi mã Voucher`, 'Nước giặt mẫu', 'Hương cam', 1, '120.000'),
  don('GIA005', '2026-12-06 11:00', 'Đã hủy', `${MUA}Tìm thấy giá rẻ hơn ở chỗ khác`, 'Nước giặt mẫu', 'Bạc hà', 1, '120.000'),
  don('GIA006', '2026-12-07 11:00', 'Đã hủy', 'Trần Văn Mẫu nhờ huỷ giúp 0900000123', 'Nước giặt mẫu', 'Bạc hà', 1, '120.000'),
  don('GIA007', '2026-12-08 12:00', 'Hoàn thành', '', 'Nước giặt mẫu', 'Hương cam', 1, '120.000'),
  don('GIA008', '2026-12-09 12:00', 'Hoàn thành', '', 'Gel rửa chén mẫu', '500ml', 1, '85.000'),
];
export const DANH_GIA_MAU = [
  ['GIA007', 'Nước giặt mẫu', 'Hương cam', 'khachgia01', 5, 'Giao nhanh, đóng gói kỹ', '2026-12-12 08:00'],
  ['GIA008', 'Gel rửa chén mẫu', '500ml', 'khachgia01', 2, 'Hộp bị móp, chai chảy ra ngoài. Lê Thị Vẽ 0900000123', '2026-12-13 08:00'],
  ['GIA009', 'Sáp thơm mẫu', '', 'khachgia01', 1, 'Mùi nồng quá', '2026-12-14 08:00'],
];

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cotChu = (i) => (i >= 26 ? cotChu(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

export function taoZip(teps) {
  const than = [];
  const mucLuc = [];
  let viTri = 0;
  for (const [ten, noiDung] of Object.entries(teps)) {
    const goc = Buffer.from(noiDung);
    const nen = deflateRawSync(goc);
    const t = Buffer.from(ten);
    const chung = Buffer.alloc(26);
    chung.writeUInt16LE(20, 0);
    chung.writeUInt16LE(8, 4);
    chung.writeUInt32LE(crc32(goc), 10);
    chung.writeUInt32LE(nen.length, 14);
    chung.writeUInt32LE(goc.length, 18);
    chung.writeUInt16LE(t.length, 22);
    const dau = Buffer.concat([Buffer.from('PK\x03\x04'), chung, t, nen]);
    const cuoi = Buffer.alloc(14);
    cuoi.writeUInt32LE(viTri, 10);
    mucLuc.push(Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), chung, cuoi, t]));
    than.push(dau);
    viTri += dau.length;
  }
  const ml = Buffer.concat(mucLuc);
  const ket = Buffer.alloc(22);
  ket.write('PK\x05\x06', 'latin1');
  ket.writeUInt16LE(mucLuc.length, 8);
  ket.writeUInt16LE(mucLuc.length, 10);
  ket.writeUInt32LE(ml.length, 12);
  ket.writeUInt32LE(viTri, 16);
  return Buffer.concat([...than, ml, ket]);
}

/** Tệp xlsx tối thiểu: chữ nằm trong sharedStrings như tệp Excel thật, ô trống bị bỏ hẳn khỏi dòng. */
export function taoXlsx(...cacTrang) {
  const chuoi = [];
  const o = (v, r, c) => {
    if (v === '' || v == null) return '';
    const ref = `${cotChu(c)}${r + 1}`;
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
    chuoi.push(v);
    return `<c r="${ref}" t="s"><v>${chuoi.length - 1}</v></c>`;
  };
  const trang = cacTrang.map((dong, i) => {
    const than = dong.map((d, r) => `<row r="${r + 1}">${d.map((v, c) => o(v, r, c)).join('')}</row>`).join('');
    return [`xl/worksheets/sheet${i + 1}.xml`, `<worksheet><sheetData>${than}</sheetData></worksheet>`];
  });
  return taoZip({
    'xl/workbook.xml': `<workbook><sheets>${trang.map((_, i) => `<sheet name="orders${i + 1}" sheetId="${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/sharedStrings.xml': `<sst>${chuoi.map((s) => `<si><t xml:space="preserve">${xml(s)}</t></si>`).join('')}</sst>`,
    ...Object.fromEntries(trang),
  });
}

export const taoCsv = (dong) => `\uFEFF${dong.map((d) => d.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n')}\r\n`;
