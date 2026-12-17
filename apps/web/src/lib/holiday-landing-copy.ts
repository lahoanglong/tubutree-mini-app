/**
 * Chữ trang landing mùa lễ `/mua-le` (r73). BẢN NHÁP CHỜ CHỦ DUYỆT: trang mặc định tắt (khoá `campaign.holiday_landing_enabled`), chủ đọc và sửa
 * file này (một nơi duy nhất) rồi mới bật. Không ghi số tiền hay phần trăm cụ thể: mức giảm lấy từ dữ liệu thật của sản phẩm và mã giảm giá.
 * Đếm ngược và banner mã dùng lại khối của trang Tết (chữ ở `tet-landing-copy.ts`). Chỉ web; Mini App không có trang này (xem `gaps` trong route-map.json).
 */
export const HOLIDAY_COPY_STATUS = 'DRAFT' as const;

export const HOLIDAY_COPY = {
  /** <title>, tối đa 60 ký tự (hậu tố thương hiệu do layout thêm). */
  metaTitle: 'Mùa lễ Giáng Sinh và Tết: quà và tiệc nhà',
  /** meta description (và JSON-LD), 100–155 ký tự. Lúc dựng meta chưa biết kệ hoa có hàng nên không nhắc hoa thông; nhắc vòng quay chỉ khi cờ vòng quay bật. */
  metaDescription: 'Mùa lễ cùng Tubu Tree: vòng quay quà tặng và combo thực phẩm cho bữa tiệc gia đình, giao tại TP.HCM.',
  metaDescriptionNoWheel: 'Mùa lễ cùng Tubu Tree: combo thực phẩm cho bữa tiệc gia đình, giao tại TP.HCM.',
  breadcrumb: 'Mùa lễ',
  h1: 'Mùa lễ ấm áp cho cả nhà',
  sub: 'Quay quà, chọn hoa thông Noel, sắm đồ cho bữa tiệc gia đình. Tất cả ở một nơi.',
  /** Dòng mở đầu theo việc trang có gì: kệ hoa có hàng, vòng quay bật. Không bao giờ nhắc thứ không hiện. */
  subNoPine: 'Quay quà, sắm đồ cho bữa tiệc gia đình. Tất cả ở một nơi.',
  subNoWheel: 'Chọn hoa thông Noel, sắm đồ cho bữa tiệc gia đình. Tất cả ở một nơi.',
  subNeither: 'Sắm đồ cho bữa tiệc gia đình. Tất cả ở một nơi.',
  wheel: {
    title: 'Vòng quay quà tặng',
    body: 'Dùng điểm để quay, có cơ hội nhận giọt nước, mã giảm giá hoặc điểm thưởng.',
    cta: 'Quay quà ngay',
  },
  pine: {
    title: 'Hoa thông Noel tươi',
    body: 'Cành thông, vòng thông và hoa cắm bàn tiệc. Có thể viết lời chúc in thiệp.',
    more: 'Xem tất cả hoa',
  },
  party: {
    title: 'Combo thực phẩm tiệc gia đình',
    body: 'Thực phẩm tươi và đồ khô sắp sẵn cho bàn tiệc, giao bởi Chợ Deli.',
    more: 'Xem tất cả thực phẩm',
  },
} as const;

export function holidaySub(o: { pine: boolean; wheel: boolean }): string {
  if (o.pine && o.wheel) return HOLIDAY_COPY.sub;
  if (o.wheel) return HOLIDAY_COPY.subNoPine;
  if (o.pine) return HOLIDAY_COPY.subNoWheel;
  return HOLIDAY_COPY.subNeither;
}
