/**
 * Hiệu quả khuyến mãi và vòng quay cho trang quản trị `/admin/hieu-qua-khuyen-mai` (`GET /admin/analytics/promo-roi`). Chỉ có kiểu:
 * gói này nằm trọn trong chunk khởi động của web. Chỉ số đếm và tiền (số nguyên đồng), không có định danh khách.
 *
 * Kỳ đo: từ lúc sự kiện bắt đầu tới lúc kết thúc cộng hạn dài nhất của quà/mã trúng (đơn dùng quà, mã tới muộn vẫn thuộc sự kiện), cắt ở bây giờ.
 * Kỳ trước: cùng độ dài, ngay trước kỳ đo. Ngày theo giờ Việt Nam (UTC+7). Đơn tính: hàng bán lẻ đang chạy hoặc đã giao (GMV), trừ đơn thử đã dọn.
 * "Giá trị hàng" = tiền hàng sau giảm combo và hạng, TRƯỚC mã và Điểm Xanh (mã, điểm là chi phí riêng, không trừ hai lần), không phí giao.
 * Số của vòng quay chỉ tính đơn đặt SAU lượt quay đầu của từng khách: đơn có trước (vd đơn cho lượt quay) không ghi công cho vòng quay.
 */

export interface PromoRoiEventOption {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
}

export interface PromoRoiWindow {
  /** ISO, đầu kỳ đo (gồm). */
  from: string;
  /** ISO, cuối kỳ đo (không gồm). Bằng `from` khi sự kiện chưa bắt đầu. */
  to: string;
  prevFrom: string;
  prevTo: string;
  /** Số ngày VN có trong kỳ đo (tính cả hôm nay chưa trọn). */
  days: number;
}

/** Giả định quy đổi, hiện ngay dưới số để người xem biết số được tính thế nào. */
export interface PromoRoiAssumptions {
  /** Phí giao chuẩn một kiện Tubu (`shipping.flat_fee_below_threshold`): tiền Tubu chịu cho mỗi kiện được miễn phí giao. */
  shipFeeVnd: number;
  /** Giá trị một Điểm Xanh khi tiêu (`loyalty.vnd_per_point_redeem`). */
  vndPerPoint: number;
  /** Ngưỡng miễn phí giao thường của shop (`shipping.free_threshold`): đơn quà từ mức này vốn đã miễn phí giao, không phải chi phí vòng quay. */
  shopFreeThresholdVnd: number;
  /** Biên lãi gộp người xem nhập (0–90), null = chưa nhập: khi đó không tính lãi/lỗ. */
  marginPct: number | null;
}

export interface PromoRoiCost {
  /** Quà hiện vật đã gửi kèm đơn (kể cả quà mất vì đơn huỷ sau khi gửi, đơn trả hàng giữ quà), theo giá bán lẻ hiện tại (chưa có giá vốn: trần trên). */
  gifts: number;
  giftCount: number;
  /** Phần giảm của mã vòng quay trên cả lần đặt (mọi kiện của đơn tách). */
  vouchers: number;
  voucherOrders: number;
  /** Điểm Xanh vòng quay và rương đã phát trong kỳ, quy ra đồng. */
  points: number;
  /**
   * Phí giao miễn NHỜ vòng quay: kiện Tubu có quà, đạt ngưỡng sự kiện mà dưới ngưỡng thường của shop; kiện Tubu của lần đặt dùng mã FREESHIP vòng quay.
   * Đơn shop vốn đã miễn phí giao không tính.
   */
  freeship: number;
  freeshipOrders: number;
  total: number;
}

export interface PromoRoiDay {
  /** 'YYYY-MM-DD' giờ VN. */
  dayKey: string;
  cost: number;
  /** Giá trị hàng Tubu từ đơn của khách đã quay (sau lượt quay đầu). */
  revenue: number;
}

export interface PromoRoiWheel {
  eventId: string;
  title: string;
  freeshipThresholdVnd: number;
  /** Khách đã quay ít nhất một lần. */
  players: number;
  /** Khách đã quay có đơn trong kỳ. */
  buyers: number;
  /** Khách đã quay có ít nhất một đơn từ ngưỡng freeship trong kỳ. */
  buyersOver: number;
  /** buyersOver / buyers (%, 1 số lẻ), null khi chưa ai mua. */
  overRatePct: number | null;
  /** Cùng nhóm khách, kỳ trước: tỉ lệ khách mua có đơn từ ngưỡng. */
  overRatePrevPct: number | null;
  orders: number;
  ordersOver: number;
  /** Đơn có quà vòng quay, và trong đó đơn đạt ngưỡng (khách mua thêm để được miễn phí giao). */
  giftOrders: number;
  giftOrdersOver: number;
  /** Giá trị hàng Tubu (hàng gian đối tác là tiền của đối tác, không tính) của khách đã quay: kỳ đo (sau lượt quay đầu) và kỳ trước. */
  revenue: number;
  revenuePrev: number;
  /** Hệ số tăng tự nhiên: giá trị hàng Tubu của khách KHÔNG quay kỳ này / kỳ trước (1 khi kỳ trước chưa có). */
  baselineGrowth: number;
  /** revenue − revenuePrev × baselineGrowth: phần tăng không giải thích được bằng mức tăng chung của shop. */
  incrementalRevenue: number;
  /** false khi kỳ đo dưới 2 ngày hoặc kỳ trước chưa có khách không quay: số tăng thêm còn nhiễu, không tính lãi/lỗ. */
  reliable: boolean;
  cost: PromoRoiCost;
  /** Doanh thu tăng thêm trên mỗi đồng chi phí (1 số lẻ), null khi chi phí 0 hoặc chưa đáng tin. */
  revenuePerCost: number | null;
  /** incrementalRevenue × biên lãi − chi phí, null khi chưa nhập biên lãi hoặc chưa đáng tin. */
  profit: number | null;
  perDay: PromoRoiDay[];
}

export interface PromoRoiDiscounts {
  coupon: number;
  combo: number;
  tier: number;
  points: number;
}

export interface PromoRoiShopPeriod {
  orders: number;
  /** Giá trị hàng mọi nơi giao (cùng định nghĩa ở đầu tệp). */
  revenue: number;
  ordersOver: number;
  /** ordersOver / orders (%, 1 số lẻ). */
  overRatePct: number | null;
  discounts: PromoRoiDiscounts;
  /** Phí giao Tubu chịu cho mọi đơn: mỗi kiện Tubu thu ít hơn phí chuẩn thì phần thiếu (mọi lý do: ngưỡng, đơn đầu, mã, quà). */
  freeship: number;
  freeshipOrders: number;
}

export interface PromoRoiShop {
  /** Ngưỡng dùng để đếm đơn "từ ngưỡng": ngưỡng freeship của sự kiện đang xem. */
  thresholdVnd: number;
  current: PromoRoiShopPeriod;
  previous: PromoRoiShopPeriod;
}

export interface PromoRoiDTO {
  generatedAt: string;
  /** Sự kiện để chọn, mới nhất trước (tối đa 12). */
  events: PromoRoiEventOption[];
  /** null khi chưa có sự kiện nào. */
  window: PromoRoiWindow | null;
  assumptions: PromoRoiAssumptions;
  wheel: PromoRoiWheel | null;
  shop: PromoRoiShop | null;
}
