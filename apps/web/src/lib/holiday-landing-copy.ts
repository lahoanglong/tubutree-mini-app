/**
 * Chữ trang landing mùa lễ `/mua-le` (r73). BẢN NHÁP CHỜ CHỦ DUYỆT: trang mặc định tắt (khoá `campaign.holiday_landing_enabled`), chủ đọc và sửa
 * file này (một nơi duy nhất) rồi mới bật. Không ghi số tiền hay phần trăm cụ thể: mức giảm lấy từ dữ liệu thật của sản phẩm và mã giảm giá.
 * Đếm ngược và banner mã dùng lại khối của trang Tết (chữ ở `tet-landing-copy.ts`). Chỉ web; Mini App không có trang này (xem `gaps` trong route-map.json).
 */
export const HOLIDAY_COPY_STATUS = 'DRAFT' as const;

export const HOLIDAY_COPY = {
  /** <title>, tối đa 60 ký tự (hậu tố thương hiệu do layout thêm). */
  metaTitle: 'Mùa lễ Giáng Sinh và Tết: quà và tiệc nhà',
  /** meta description (và JSON-LD), 70–155 ký tự. Chỉ nhắc thứ chắc chắn hiện: vòng quay khi cờ bật, kệ thực phẩm khi có món; không nhắc hoa thông. */
  metaDescription: 'Mùa lễ cùng Tubu Tree: vòng quay quà tặng và thực phẩm tươi cho bữa tiệc gia đình, giao tại TP.HCM.',
  metaDescriptionNoWheel: 'Mùa lễ cùng Tubu Tree: thực phẩm tươi cho bữa tiệc gia đình, giao tại TP.HCM.',
  metaDescriptionNoParty: 'Mùa lễ cùng Tubu Tree: vòng quay quà tặng với giọt nước, mã giảm giá và điểm thưởng.',
  metaDescriptionNeither: 'Mùa lễ Giáng Sinh và Tết cùng Tubu Tree: mua sắm cho cả nhà, giao tại TP.HCM.',
  breadcrumb: 'Mùa lễ',
  h1: 'Mùa lễ ấm áp cho cả nhà',
  /** Dòng mở đầu ghép từ các phần đang hiện (vòng quay, kệ hoa có hàng, kệ tiệc có hàng). Không bao giờ nhắc thứ không hiện. */
  subParts: { wheel: 'quay quà', pine: 'chọn hoa thông Noel', party: 'sắm đồ cho bữa tiệc gia đình' },
  subOutro: 'Tất cả ở một nơi.',
  subSingleTail: 'ngay bên dưới.',
  subNone: 'Chúc cả nhà một mùa lễ ấm áp.',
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
    title: 'Thực phẩm tươi cho bữa tiệc gia đình',
    body: 'Thịt, hải sản, rau củ, trái cây và trứng tươi cho bàn tiệc, giao bởi Chợ Deli.',
    more: 'Xem tất cả thực phẩm',
  },
} as const;

export function holidaySub(o: { pine: boolean; wheel: boolean; party: boolean }): string {
  const c = HOLIDAY_COPY;
  const parts: string[] = [];
  if (o.wheel) parts.push(c.subParts.wheel);
  if (o.pine) parts.push(c.subParts.pine);
  if (o.party) parts.push(c.subParts.party);
  if (parts.length === 0) return c.subNone;
  const text = parts.join(', ');
  const head = text.charAt(0).toUpperCase() + text.slice(1);
  return parts.length > 1 ? `${head}. ${c.subOutro}` : `${head} ${c.subSingleTail}`;
}

export function holidayMetaDescription(o: { wheel: boolean; party: boolean; paused?: boolean }): string {
  const text = openHolidayDescription(o);
  return o.paused ? text.replace(/(?:: mua sắm cho cả nhà)?, giao tại TP\.HCM/, '') : text;
}

function openHolidayDescription(o: { wheel: boolean; party: boolean }): string {
  const c = HOLIDAY_COPY;
  if (o.wheel && o.party) return c.metaDescription;
  if (o.party) return c.metaDescriptionNoWheel;
  if (o.wheel) return c.metaDescriptionNoParty;
  return c.metaDescriptionNeither;
}
