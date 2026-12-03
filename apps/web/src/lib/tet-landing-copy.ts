/**
 * Chữ trang landing Tết `/tet` (tubu-w99). BẢN NHÁP CHỜ CHỦ DUYỆT: trang mặc định tắt (khoá `campaign.tet_landing_enabled`), chủ đọc và sửa
 * file này (một nơi duy nhất) rồi mới bật. Không ghi số tiền hay phần trăm cụ thể: mức giảm lấy từ dữ liệu thật của combo và mã giảm giá.
 * Chỉ web; Mini App không có trang này (xem `gaps` trong route-map.json).
 */
export const TET_COPY_STATUS = 'DRAFT' as const;

export const TET_COPY = {
  /** <title>, tối đa 60 ký tự (hậu tố thương hiệu do layout thêm). */
  metaTitle: 'Quà Tết 2027: combo Tết Tubu Tree',
  /** meta description, 100–155 ký tự. */
  metaDescription: 'Combo quà Tết và hàng thiết yếu cho nhà sạch đón Tết 2027 của Tubu Tree: giá cả bộ đã giảm, thêm vào giỏ một chạm, giao nhanh toàn quốc.',
  breadcrumb: 'Quà Tết',
  h1: 'Quà Tết xanh cho cả nhà',
  sub: 'Chọn combo có sẵn, thêm vào giỏ một chạm. Giá cả bộ đã giảm.',
  countdownLead: 'Ưu đãi 12.12 kết thúc sau',
  countdownEnded: 'Ưu đãi 12.12 đã kết thúc',
  units: { d: 'ngày', h: 'giờ', m: 'phút', s: 'giây' },
  couponLead: 'Mã giảm giá',
  couponMinOrder: (min: string) => `Cho đơn từ ${min}`,
  couponValidUntil: (date: string) => `Dùng đến hết ngày ${date}`,
  couponCopy: 'Sao chép mã',
  couponCopied: 'Đã sao chép',
  couponCopyFail: 'Không sao chép được, hãy chép tay',
} as const;
