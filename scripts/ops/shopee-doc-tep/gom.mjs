// Nhận cột, gom đơn huỷ và đánh giá Shopee theo lý do và theo món. Hàm thuần: không đọc tệp, không gọi mạng.
// Chỉ đọc các cột khai ở TRUONG. Cột tên, số điện thoại, địa chỉ không bao giờ được đọc; câu khách gõ tự do không được đưa ra kết quả.
import { LoiTep } from './doc-bang.mjs';

export const bo = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// `rieng`: cột chỉ loại tệp đó mới có, dùng để biết tệp là đơn hàng hay đánh giá. `mat`: điều không tính được khi thiếu cột.
export const TRUONG = {
  don: {
    'ma-don': { ten: 'Mã đơn hàng', batBuoc: true, cot: ['Mã đơn hàng', 'Mã đơn', 'Order ID', 'Order SN'] },
    'ly-do': { ten: 'Lý do huỷ', batBuoc: true, rieng: true, cot: ['Lý do hủy', 'Lý do hủy đơn', 'Lý do hủy đơn hàng', 'Cancel reason', 'Cancellation reason'] },
    'ten-mon': { ten: 'Tên món', batBuoc: true, cot: ['Tên sản phẩm', 'Product name'] },
    'trang-thai': { ten: 'Trạng thái đơn', rieng: true, mat: 'coi đơn có lý do huỷ là đơn huỷ', cot: ['Trạng thái đơn hàng', 'Trạng thái', 'Order status'] },
    'phan-loai': { ten: 'Phân loại', mat: 'không biết phân loại nào bị huỷ nhiều', cot: ['Tên phân loại hàng', 'Phân loại hàng', 'Tên phân loại', 'Variation name'] },
    'tien-mon': { ten: 'Tiền món', rieng: true, mat: 'không tính được tiền', cot: ['Tổng giá bán (sản phẩm)', 'Product subtotal', 'Deal price total'] },
    'ngay-dat': { ten: 'Ngày đặt', rieng: true, mat: 'không biết tệp gồm những ngày nào', cot: ['Ngày đặt hàng', 'Thời gian đặt hàng', 'Order creation date', 'Order creation time'] },
  },
  'danh-gia': {
    'ten-mon': { ten: 'Tên món', batBuoc: true, cot: ['Tên sản phẩm', 'Sản phẩm', 'Product name'] },
    sao: { ten: 'Số sao', batBuoc: true, rieng: true, cot: ['Số sao', 'Sao', 'Đánh giá sao', 'Số sao đánh giá', 'Xếp hạng', 'Rating', 'Rating star', 'Star', 'Stars'] },
    'noi-dung': {
      ten: 'Nội dung đánh giá', rieng: true, mat: 'không biết khách chê điều gì',
      cot: ['Nội dung đánh giá', 'Nội dung', 'Bình luận', 'Nhận xét', 'Đánh giá của người mua', 'Comment', 'Review'],
    },
    'phan-loai': { ten: 'Phân loại', cot: ['Tên phân loại hàng', 'Phân loại hàng', 'Tên phân loại', 'Variation name'] },
    'ngay-dat': { ten: 'Ngày đánh giá', rieng: true, mat: 'không biết đánh giá từ ngày nào', cot: ['Thời gian đánh giá', 'Ngày đánh giá', 'Rating time', 'Review time'] },
    'ma-don': { ten: 'Mã đơn hàng', cot: ['Mã đơn hàng', 'Mã đơn', 'Order ID', 'Order SN'] },
  },
};
export const TEN_LOAI = { don: 'đơn hàng', 'danh-gia': 'đánh giá' };

// Chỉ hai trường này được in ra nguyên chữ; các trường khác chỉ dùng để đếm hoặc phân nhóm.
const IN_RA = ['ten-mon', 'phan-loai'];
const LA_MON = /san pham|\bmon\b|\bhang\b|phan loai|product|variation|\bitem\b|\bmodel\b/;
const CA_NHAN =
  /nguoi mua|nguoi nhan|nhan hang|nguoi dung|khach|dien thoai|sdt|dia chi|ghi chu|nhan xet|ho (va )?ten|\b(tinh|thanh pho|quan|huyen|phuong|xa|email)\b|tai khoan|buyer|receiver|recipient|customer|phone|address|username|user name|remark|\bnotes?\b|\b(city|province|district|ward|town)\b/;

/** `--cot ly-do=Tên cột mới`: thêm một tên cột cho một trường. */
export function docCotThem(ds) {
  const them = {};
  for (const muc of ds) {
    const cat = muc.indexOf('=');
    const truong = muc.slice(0, cat);
    const cot = muc.slice(cat + 1);
    const hopLe = [...new Set(Object.values(TRUONG).flatMap(Object.keys))];
    if (cat < 1 || !cot.trim() || !hopLe.includes(truong)) throw new LoiTep(`--cot phải có dạng truong="Tên cột", với truong là: ${hopLe.join(', ')}.`);
    if (IN_RA.includes(truong) && (CA_NHAN.test(bo(cot)) || !LA_MON.test(bo(cot)))) throw new LoiTep(`cột "${cot}" không giống cột tên món hay phân loại, có thể là thông tin khách, nên công cụ không đọc.`);
    (them[truong] ??= []).push(bo(cot));
  }
  return them;
}

function timCot(dong, loai, them) {
  const ten = Array.from(dong, bo);
  const viTri = {};
  for (const [truong, { cot }] of Object.entries(TRUONG[loai])) {
    for (const c of [...(them[truong] ?? []), ...cot.map(bo)]) {
      const i = ten.indexOf(c);
      if (i >= 0) {
        viTri[truong] = i;
        break;
      }
    }
  }
  return viTri;
}

/** Tìm dòng tiêu đề trong 20 dòng đầu và loại tệp. Không nhận ra thì null (khi đó không in gì của tệp, vì có thể là dữ liệu khách). */
export function nhanDang(bang, them = {}) {
  let tot = null;
  bang.slice(0, 20).forEach((dong, dongDau) => {
    for (const loai of Object.keys(TRUONG)) {
      const viTri = timCot(dong, loai, them);
      const ds = Object.keys(viTri);
      const rieng = ds.filter((t) => TRUONG[loai][t].rieng).length;
      if (rieng === 0 || ds.length < 2) continue;
      // Tệp doanh thu cũng có mã đơn và ngày đặt, nhưng không có cột nào trong ba cột này.
      if (loai === 'don' && !['ly-do', 'trang-thai', 'ten-mon'].some((t) => t in viTri)) continue;
      const diem = rieng * 100 + ds.length;
      if (!tot || diem > tot.diem) tot = { loai, dongDau, viTri, diem, tieuDe: Array.from(dong, (c) => (c ?? '').trim()).filter(Boolean) };
    }
  });
  if (!tot) return null;
  const thieu = Object.entries(TRUONG[tot.loai]).filter(([t]) => !(t in tot.viTri)).map(([truong, { ten, batBuoc, mat }]) => ({ truong, ten, batBuoc, mat }));
  return { ...tot, bang, thieu };
}

/** Ô trống là 0. Ô có chữ mà không đọc được thành số là null, để nơi gọi báo ra. */
export function docSo(v) {
  const goc = String(v ?? '').trim();
  if (goc === '') return 0;
  if (/^-?\d+(\.\d+)?e[+-]?\d+$/i.test(goc)) return Number(goc);
  const s = goc.replace(/[^\d.,-]/g, '');
  const m = /^(-?\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(s) ?? /^(-?\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(s);
  if (m) return Number(`${m[1].replace(/[.,]/g, '')}.${m[2] ?? 0}`);
  return /^-?\d+([.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : null;
}

/** Ngày dạng YYYY-MM-DD, hoặc null. Nhận chuỗi năm trước, ngày trước (kiểu Việt Nam) và số ngày của Excel. */
export function docNgay(v) {
  const s = String(v ?? '').trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const n = Number(s);
  return n > 40000 && n < 60000 ? new Date(Math.floor(n - 25569) * 86400000).toISOString().slice(0, 10) : null;
}

export function docSao(v) {
  const s = String(v ?? '').trim();
  const so = /^([1-5])(?:[.,]0+)?\s*(?:\/\s*5|sao|stars?|[★⭐]\uFE0F?)?$/iu.exec(s);
  if (so) return Number(so[1]);
  if (!/^(?:[★⭐☆]\uFE0F?)+$/u.test(s)) return null;
  const n = s.match(/[★⭐]/gu)?.length ?? 0;
  return n >= 1 && n <= 5 ? n : null;
}

/** Che dãy số giống số điện thoại, phòng khi có người gõ vào tên món. */
export const cheSo = (s) => String(s).replace(/(?<!\d)(?:\+?84|\(?0)(?:[\s()./_-]*\d){8,10}(?!\d)/g, '[đã che số]');

// Xếp theo thứ tự xét: câu khớp nhóm nào trước thì vào nhóm đó. `mon`: sửa ở chính món hàng thì bớt được.
const NHOM = [
  { ma: 'giao-hong', ten: 'Giao không thành công', viec: 'Xem hãng giao nào hỏng nhiều rồi hỏi lại hãng', mau: /(\bgiao\b(?! dich)|van chuyen|delivery).*(khong thanh cong|that bai|fail)|that lac|khong lien lac|khong nhan (duoc )?hang|khong giao duoc|failed delivery|\blost\b/ },
  { ma: 'ma-giam', ten: 'Khách muốn đổi mã giảm giá', viec: 'Đặt mã giảm hiện sẵn ở trang món', mau: /voucher|ma giam|ma uu dai|coupon|shopee xu/ },
  { ma: 'chua-tra-tien', ten: 'Khách chưa trả tiền', viec: 'Nhắn nhắc khách qua chat Shopee trong ngày', mau: /chua (duoc )?thanh toan|khong thanh toan|unpaid|(qua|het) (han|thoi gian).*thanh toan|thanh toan.*(khong thanh cong|that bai|qua (han|thoi gian)|\btre\b)/ },
  { ma: 'khong-nhan-cod', ten: 'Shop không nhận trả tiền khi nhận hàng', viec: 'Xem lại có nên bật trả tiền khi nhận hàng', mau: /khong.*ho tro.*(thanh toan|tra tien|\bcod\b)/ },
  { ma: 'kho-tra-tien', ten: 'Khách vướng ở bước trả tiền', viec: 'Kiểm tra shop đã bật trả tiền khi nhận hàng', mau: /thanh toan|payment|\bcod\b/ },
  { ma: 'het-hang', ten: 'Hết hàng', mon: true, viec: 'Đếm lại hàng trong kho, sửa số tồn trên Shopee', mau: /het hang|khong (con|du) hang|out of stock/ },
  { ma: 'cho-lau', ten: 'Khách thấy giao lâu', viec: 'Xem đơn kẹt ở kho hay ở hãng giao', mau: /(giao|cho|doi|van chuyen).* lau\b/ },
  { ma: 'gui-tre', ten: 'Shop gửi hàng trễ', mon: true, viec: 'Xem đơn kẹt ở đâu trong kho, gửi trước hạn của Shopee', mau: /qua (han|thoi gian)|tre han|dung han|cham (giao|gui)|(giao|gui)( hang)? (cham|tre)|ship ?out|ship(ping|ment) time|not ship|fail(ed)? to ship/ },
  { ma: 'khach-nho', ten: 'Shop huỷ theo lời khách', viec: 'Hỏi khách lý do thật trước khi huỷ hộ', mau: /yeu cau (cua|tu) (nguoi mua|khach)|(nguoi mua|khach) yeu cau|buyer s? ?request|request.* buyer/ },
  { ma: 'gia', ten: 'Khách thấy giá rẻ hơn ở nơi khác', mon: true, viec: 'So giá món này với shop khác, tính cả mã giảm', mau: /re hon|gia (tot|thap) hon|cheaper|better price/ },
  { ma: 'doi-dia-chi', ten: 'Khách muốn đổi địa chỉ', viec: 'Không phải lỗi món. Nhắn mời khách đặt lại', mau: /(doi|sua|sai|nham|cap nhat|change|modify|update).*(dia chi|address)/ },
  { ma: 'khong-tra-loi', ten: 'Shop không trả lời khách', viec: 'Trả lời chat Shopee trong ngày', mau: /(khong|cham) (phan hoi|tra loi)|not respon|unrespons/ },
  { ma: 'doi-y', ten: 'Khách đổi ý', viec: 'Không cần sửa món', mau: /doi y|khong (con |co )?(nhu cau|muon|can)|change of mind|dat trung|no longer|(not|don t) want/ },
  { ma: 'doi-mon', ten: 'Khách đổi món hoặc phân loại', mon: true, viec: 'Ghi rõ phân loại, dung tích trong tên và ảnh', mau: /(doi|sua|them|change|modify).*(san pham|don|phan loai|so luong|mau sac|size|order|product)|dat (nham|sai)/ },
  { ma: 'khac', ten: 'Khách chọn "Lý do khác"', viec: 'Đọc chat vài đơn để biết lý do thật', mau: /^(ly do )?khac$|^others?( reasons?)?$/ },
  { ma: 'trong', ten: 'Tệp không ghi lý do', viec: 'Mở vài đơn trên Shopee để xem', mau: /^$/ },
];
const LA = { ma: 'la', ten: 'Câu lý do công cụ chưa biết', viec: 'Mở tệp gốc xem các dòng ghi ở phần Lưu ý' };

const AI_HUY = /^(?:(?:da|duoc|bi|tu dong|don hang) )*(?:huy|cancell?ed)\b(?: automatically)?(?: (?:boi|by)\b)?(?: he thong)?(?: (?:shopee s system|shopee|nguoi ban|nguoi mua|seller|buyer|system)\b)? ?/;

/** Câu Shopee thường gồm hai phần: ai huỷ, rồi "Lý do: ...". Cắt phần đầu, xét phần còn lại; không còn gì mới là để trống. */
export function nhomLyDo(cau) {
  const goc = String(cau ?? '').normalize('NFC');
  const c = bo(goc);
  // Có "Lý do:" thì phần đầu viết kiểu nào cũng bỏ; không có thì mới cắt theo mẫu câu "huỷ bởi ai".
  const tach = /^.*?(?:l[ýíyi] do|reason)(?:\s+là)?\s*:(.*)$/isu.exec(goc);
  const lyDo = (tach ? bo(tach[1]) : c.replace(AI_HUY, '')).replace(/^(?:l[yi] do|reason)\b(?: la\b)? ?/, '');
  const ai = /boi nguoi ban|by seller/.test(c) ? 'Người bán' : /boi nguoi mua|by buyer|^nguoi mua yeu cau|^buyer request/.test(c) ? 'Người mua' : /he thong|by shopee|system|automatic/.test(c) ? 'Shopee' : 'Chưa rõ';
  return { nhom: NHOM.find((n) => n.mau.test(lyDo)) ?? LA, ai };
}

// Xét trên chữ có dấu: bỏ dấu thì "bể" lẫn với "bé", "vỡ" lẫn với "vợ".
const CHE = [
  { ten: 'Bể, móp, chảy', viec: 'Bọc thêm, dán kín nắp', mau: /bể|vỡ|móp|chảy|đổ ra|rò rỉ|bung nắp/ },
  { ten: 'Thiếu hoặc sai hàng', viec: 'Kiểm lại món trước khi dán gói', mau: /thiếu|giao sai|sai hàng|giao nhầm|gửi nhầm/ },
  { ten: 'Hạn dùng', viec: 'Xem hạn trên hàng trong kho', mau: /hạn sử dụng|hết hạn|hạn dùng|cận date|hsd|quá hạn/ },
  { ten: 'Giao chậm', viec: 'Xem đơn kẹt ở kho hay ở hãng giao', mau: /(giao|gửi)( hàng)?( quá| rất| hơi)? (chậm|lâu|trễ)|chờ lâu|đợi lâu/ },
  { ten: 'Mùi', viec: 'Tả đúng mùi trong mô tả', mau: /mùi|(?<!\p{L})hôi/u },
  { ten: 'Khác mô tả, nghi hàng giả', viec: 'Sửa ảnh và mô tả cho đúng hàng thật', mau: /không giống|khác hình|khác ảnh|khác mô tả|hàng giả|hàng nhái/ },
  { ten: 'Dùng không hiệu quả', viec: 'Ghi rõ cách dùng và lượng dùng', mau: /không sạch|không hiệu quả|ít bọt|không thấm|kém|không tác dụng|dị ứng|ngứa|rát/ },
];
const CHUA_RO = { ten: 'Chưa rõ', viec: 'Đọc lại đánh giá trên Shopee' };

const cong = (map, khoa, n = 1) => map.set(khoa, (map.get(khoa) ?? 0) + n);
const nhieuNhat = (map) => [...map].sort((a, b) => b[1] - a[1])[0]?.[0];
const trongDong = (dong) => !dong.some((o) => String(o ?? '').trim());

/** `teps` xếp tệp mới trước: đơn có ở nhiều tệp thì lấy theo tệp mới nhất. */
function docDon(teps) {
  const don = new Map();
  let boQua = 0;
  let tienHong = 0;
  // `ten` là tên trang (tệp nhiều trang tính thì mỗi trang một tên), `tepGoc` là tên tệp.
  for (const { ten, tepGoc, bang, dongDau, viTri } of teps) {
    let truoc = null;
    for (let i = dongDau + 1; i < bang.length; i++) {
      const o = (t) => (t in viTri ? String(bang[i][viTri[t]] ?? '').trim() : '');
      if (trongDong(bang[i])) continue;
      const tenMon = o('ten-mon');
      // Ô mã đơn bị gộp (đơn nhiều món): dòng dưới để trống mã, thuộc về đơn ngay trên.
      const ma = o('ma-don') || truoc;
      if (!ma || !tenMon) {
        boQua++;
        continue;
      }
      truoc = ma;
      let d = don.get(ma);
      if (!d) don.set(ma, (d = { tep: ten, tepGoc, dong: i + 1, coO: new Set(), trangThai: '', lyDo: '', ngay: null, mon: new Map() }));
      d.coO.add(tepGoc);
      const khoa = bo(tenMon) || tenMon;
      // Trang khác cùng tệp: chỉ nhận món và phân loại chưa có, để đơn vắt qua hai trang vẫn đủ mà trang chép lại không làm đếm đôi.
      const daCo = d.mon.get(khoa);
      const phanLoai = cheSo(o('phan-loai'));
      if (d.tep !== ten && (d.tepGoc !== tepGoc || (daCo && (!phanLoai || daCo.phanLoai.has(phanLoai))))) continue;
      d.trangThai ||= o('trang-thai');
      d.lyDo ||= o('ly-do');
      d.ngay ??= docNgay(o('ngay-dat'));
      const m = d.mon.get(khoa) ?? { ten: cheSo(tenMon), phanLoai: new Set(), tien: 0 };
      if (phanLoai) m.phanLoai.add(phanLoai);
      const tien = docSo(o('tien-mon'));
      if (tien === null) tienHong++;
      m.tien += tien ?? 0;
      d.mon.set(khoa, m);
    }
  }
  for (const d of don.values()) d.huy = d.trangThai ? /^(don (hang )?)?(da |duoc )?huy|^cancel/.test(bo(d.trangThai)) : d.lyDo !== '';
  return { don: [...don.values()], boQua, tienHong };
}

function docDanhGia(teps) {
  const thay = new Map();
  const ds = [];
  let boQua = 0;
  for (const { ten, bang, dongDau, viTri } of teps) {
    for (let i = dongDau + 1; i < bang.length; i++) {
      if (trongDong(bang[i])) continue;
      const o = (t) => (t in viTri ? String(bang[i][viTri[t]] ?? '').trim() : '');
      const sao = docSao(o('sao'));
      if (!sao || !o('ten-mon')) {
        boQua++;
        continue;
      }
      const khoa = ['ma-don', 'ten-mon', 'phan-loai', 'sao', 'noi-dung', 'ngay-dat'].map(o).join('\u0000');
      if (thay.has(khoa) && thay.get(khoa) !== ten) continue;
      thay.set(khoa, ten);
      const chu = o('noi-dung').normalize('NFC').toLowerCase();
      const che = CHE.filter((c) => c.mau.test(chu));
      ds.push({ khoa: bo(o('ten-mon')) || o('ten-mon'), ten: cheSo(o('ten-mon')), sao, ngay: docNgay(o('ngay-dat')), che: che.length > 0 ? che : [CHUA_RO] });
    }
  }
  return { ds, boQua };
}

const khoangNgay = (ds) => {
  const n = ds.map((d) => d.ngay).filter(Boolean).sort();
  return n.length > 0 ? [n[0], n.at(-1)] : null;
};

export function gom(teps) {
  const tepDon = teps.filter((t) => t.loai === 'don');
  const tepDg = teps.filter((t) => t.loai === 'danh-gia');
  const { don, boQua: dongDonBo, tienHong } = docDon(tepDon);
  const { ds: danhGia, boQua: dongDgBo } = docDanhGia(tepDg);
  const huy = don.filter((d) => d.huy);
  const coTien = tepDon.length > 0 && tepDon.every((t) => 'tien-mon' in t.viTri);

  // Tỉ lệ huỷ chỉ đúng khi mọi đơn huỷ nằm trong tệp có cả đơn không huỷ.
  const tepDu = new Set(don.filter((d) => !d.huy).flatMap((d) => [...d.coO]));
  const coTiLe = tepDu.size > 0 && huy.every((d) => [...d.coO].some((t) => tepDu.has(t)));

  const mon = new Map();
  const layMon = (khoa, ten) => {
    if (!mon.has(khoa)) mon.set(khoa, { ten, huy: 0, tong: 0, suaDuoc: 0, tien: 0, nhom: new Map(), phanLoai: new Map(), saoThap: 0, danhGia: 0, che: new Map() });
    return mon.get(khoa);
  };
  const nhom = new Map();
  const ai = new Map();
  const dongLa = [];
  for (const d of don) {
    const kq = d.huy ? nhomLyDo(d.lyDo) : null;
    if (kq) {
      cong(ai, kq.ai);
      const n = nhom.get(kq.nhom) ?? { ...kq.nhom, don: 0, tien: 0, theoMon: new Map() };
      nhom.set(kq.nhom, n);
      n.don++;
      for (const m of d.mon.values()) {
        n.tien += m.tien;
        cong(n.theoMon, m.ten);
      }
      if (kq.nhom === LA) dongLa.push(`${cheSo(d.tep)} dòng ${d.dong}`);
    }
    for (const [khoa, m] of d.mon) {
      const g = layMon(khoa, m.ten);
      g.tong++;
      if (!kq) continue;
      g.huy++;
      g.tien += m.tien;
      cong(g.nhom, kq.nhom);
      if (kq.nhom.mon) g.suaDuoc++;
      for (const p of m.phanLoai) cong(g.phanLoai, p);
    }
  }
  for (const r of danhGia) {
    const g = layMon(r.khoa, r.ten);
    g.danhGia++;
    if (r.sao > 3) continue;
    g.saoThap++;
    for (const c of r.che) cong(g.che, c);
  }

  const bangMon = [...mon.values()]
    .filter((g) => g.huy > 0 || g.saoThap > 0)
    .map((g) => {
      const lyDoMon = nhieuNhat(new Map([...g.nhom].filter(([n]) => n.mon)));
      const che = [...g.che].sort((a, b) => b[1] - a[1]).map(([c]) => c);
      const canSua = g.suaDuoc >= 2 || g.saoThap >= 1;
      const viec = [g.suaDuoc >= 2 && lyDoMon.viec, che[0]?.viec].filter(Boolean).join('. ');
      return { ...g, canSua, viec, lyDoChinh: nhieuNhat(g.nhom)?.ten ?? '', phanLoaiChinh: nhieuNhat(g.phanLoai) ?? '', cheGi: che.map((c) => c.ten).join('; ') };
    })
    .sort((a, b) => Number(b.canSua) - Number(a.canSua) || b.suaDuoc + b.saoThap - (a.suaDuoc + a.saoThap) || b.huy - a.huy || b.tien - a.tien || a.ten.localeCompare(b.ten, 'vi'));

  return {
    coDon: tepDon.length > 0,
    coDanhGia: tepDg.length > 0,
    tongDon: don.length,
    soHuy: huy.length,
    tienHuy: [...nhom.values()].reduce((s, n) => s + n.tien, 0),
    coTien,
    coTiLe,
    ngayDon: khoangNgay(don),
    ngayDanhGia: khoangNgay(danhGia),
    nhom: [...nhom.values()].sort((a, b) => b.don - a.don || b.tien - a.tien),
    ai: [...ai].sort((a, b) => b[1] - a[1]),
    mon: bangMon,
    sao: [5, 4, 3, 2, 1].map((s) => danhGia.filter((d) => d.sao === s).length),
    dongLa,
    tienHong,
    dongBo: dongDonBo + dongDgBo,
    lechTrangThai: don.filter((d) => !d.huy && d.lyDo).length,
  };
}
