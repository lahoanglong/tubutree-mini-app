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
  metaDescription: 'Quà Tết Đinh Mùi 2027 của Tubu Tree: combo quà, đồ lau dọn nhà cửa đón Tết và cẩm nang chọn quà cho bố mẹ, dọn nhà, giặt chăn màn cuối năm.',
  breadcrumb: 'Quà Tết',
  h1: 'Quà Tết xanh cho cả nhà',
  sub: 'Chọn combo có sẵn, thêm vào giỏ một chạm. Giá cả bộ đã giảm.',
  /** Thay `sub` khi không combo nào bán được: không hứa giá cả bộ. */
  subNoCombo: 'Gợi ý chọn quà và chuẩn bị nhà cửa đón Tết Đinh Mùi.',
  /** Nhãn đếm ngược khi mốc là giao thừa (mặc định); admin đặt mốc khác thì đó là hạn ưu đãi, dùng `countdownLead`. */
  countdownToTet: 'Còn đến Tết Đinh Mùi',
  countdownLead: 'Ưu đãi kết thúc sau',
  orderBy: (date: string) => `Đặt đến hết ngày ${date} để kịp nhận trước Tết`,
  articlesTitle: 'Cẩm nang Tết',
  units: { d: 'ngày', h: 'giờ', m: 'phút', s: 'giây' },
  couponLead: 'Mã giảm giá',
  couponMinOrder: (min: string) => `Cho đơn từ ${min}`,
  couponValidUntil: (date: string) => `Dùng đến hết ngày ${date}`,
  couponCopy: 'Sao chép mã',
  couponCopied: 'Đã sao chép',
  couponCopyFail: 'Không sao chép được. Bạn chọn mã rồi chép thủ công nhé.',
} as const;

/** Hết đêm giao thừa Đinh Mùi: phải khớp `TET_DEFAULT_COUNTDOWN_TO` của API (spec so hai nơi). */
export const TET_EVE = '2027-02-05T16:59:59.000Z';

export const tetCountdownLead = (countdownTo: string): string => (countdownTo === TET_EVE ? TET_COPY.countdownToTet : TET_COPY.countdownLead);
