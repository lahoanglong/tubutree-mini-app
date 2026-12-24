import { fillTemplate } from './copy-template';

/**
 * Chữ trang Quà tặng doanh nghiệp (Mini /corporate-gifts, web /qua-tang-doanh-nghiep), tách khỏi `SHOP_COPY` như `ARCADE_COPY`: chỉ trang này dùng,
 * nên gói đầu Mini và JS tải lần đầu của các trang web khác không mang bảng này. Ngân sách độ dài ở `SHOP_COPY_MAX`, luật chữ do `shop-copy.spec.ts` kiểm.
 */
export const B2B_COPY: Record<string, string> = {
  'b2b.title': 'Quà tặng doanh nghiệp',
  'b2b.lead': 'Quà sống xanh, hộp quà Tết, hoa sự kiện. Đặt càng nhiều, giảm càng sâu.',
  'b2b.tiersTitle': 'Bảng chiết khấu',
  'b2b.tierRange': '{from}–{to} phần',
  'b2b.tierFrom': 'Từ {from} phần',
  'b2b.tierPct': 'Giảm {pct}%',
  'b2b.formTitle': 'Thông tin công ty',
  'b2b.kindLabel': 'Loại quà',
  'b2b.kind.green': 'Quà sống xanh',
  'b2b.kind.tet': 'Hộp quà Tết',
  'b2b.kind.flower': 'Hoa sự kiện',
  'b2b.company': 'Tên công ty',
  'b2b.phone': 'Số điện thoại',
  'b2b.quantity': 'Số phần quà',
  'b2b.qtyHint': 'Đặt từ {n} phần',
  'b2b.qtyPreview': '{n} phần được giảm {pct}%',
  'b2b.submit': 'Nhận báo giá',
  'b2b.err.company': 'Nhập tên công ty',
  'b2b.err.phone': 'Số điện thoại chưa đúng',
  'b2b.err.quantity': 'Đặt từ {n} phần quà',
  'b2b.err.quantityMax': 'Tối đa {n} phần quà',
  'b2b.err.send': 'Chưa gửi được, bạn thử lại sau ít phút',
  'b2b.done.title': 'Tubu đã nhận yêu cầu',
  'b2b.done.body': 'Tubu gọi lại trong giờ làm việc để báo giá giảm {pct}%.',
  'b2b.done.cta': 'Về Trang chủ',
};

export function fillB2b(key: string, vars: Record<string, string | number> = {}): string {
  if (!Object.prototype.hasOwnProperty.call(B2B_COPY, key)) throw new Error(`b2b-copy: không có khoá "${key}"`);
  return fillTemplate(B2B_COPY[key]!, vars, key);
}
