import type { CouponType } from '@prisma/client';
import { DEFAULT_MISSIONS, LOGIN_BONUS } from './event-wheel.rules';

/**
 * Bộ "Vòng quay Giáng sinh Xanh 2026" chủ chốt ngày 20/12 (OWNER-DECISIONS "20/12 ~11:00", bộ giải phần 1 của bản nháp nội dung).
 * Slug riêng để không đụng sự kiện christmas-2026 mà seed-christmas có thể đã tạo trước đó.
 */
export const XMAS_2026_SLUG = 'xmas-2026';

export const XMAS_2026_EVENT = {
  slug: XMAS_2026_SLUG,
  title: 'Vòng quay Giáng sinh Xanh 2026',
  themeKey: 'christmas',
  startsAt: new Date('2026-12-22T00:00:00+07:00'),
  // v2 (chủ 20/12 ~13:45): quay tới hết 27/12 giờ VN.
  endsAt: new Date('2026-12-27T23:59:59+07:00'),
  freeshipThresholdVnd: 199_000,
  giftClaimExpireDays: 7,
  maxPhysicalGiftsPerUser: 1,
  config: {
    color: null,
    // Chỉ 3 lượt nên không ai tới mốc 5: bỏ Rương Vàng.
    milestones: [3],
    pointsTotalCap: 5_000_000,
    pointsPerUserCap: 20_000,
    // Chia quà theo ngày 22–27/12, mở dần theo giờ, dư cộng sang sau (đề xuất A câu 4, CHO-CHU 13:50).
    dailyPacing: true,
    // Chủ 20/12 13:55: bắt buộc đăng nhập Zalo mới quay.
    requireZalo: true,
    tiers: { loyalOrders: 3, loyalWindowDays: 180, loyalSpendVnd: 1_000_000 },
    rules: [
      'Đăng nhập bằng Zalo, tài khoản có số điện thoại, để nhận 3 lượt quay. Chương trình từ 22/12 đến hết 27/12/2026.',
      // Câu chờ chủ duyệt (rà web C6): SĐT chưa xác minh không bao giờ ra quà hiện vật, nên thể lệ không được hứa chung.
      'Quà hiện vật chỉ dành cho số điện thoại đã xác minh, mỗi số tối đa 1 quà. Các lượt khác là mã giảm giá hoặc Điểm Xanh.',
      'Quà hiện vật được thêm vào giỏ và giữ 7 ngày, giao cùng đơn với giá 0đ. Quá 7 ngày quà tự huỷ.',
      'Đơn từ {nguong} được miễn phí giao (quà tặng không tính vào mức này). Đơn chỉ có quà: phí giao {phi}.',
      'Mã giảm giá dùng 1 lần trong 30 ngày. Điểm Xanh cộng ngay, mỗi khách tối đa 20.000 Điểm Xanh.',
    ],
  },
} as const;

/**
 * Trọng số theo hạng (đề xuất A câu 1, CHO-CHU 13:50, chờ chủ chốt số): mỗi hạng tổng 100 nên cùng tỉ lệ trúng, chỉ khác bộ quà.
 * Khách Mới nhiều mã giảm đơn đầu và điểm nhỏ hơn; Thân thiết nhiều quà hiện vật, mã lớn và điểm lớn hơn. `weight` chung = hạng Đã mua.
 */
const tw = (n: number, b: number, l: number) => ({ new: n, buyer: b, loyal: l });

/** Quà hiện vật tìm theo slug sản phẩm (kho Tubu giao). Số suất là trần cứng; chủ còn phải xác nhận tồn kho. */
export const XMAS_2026_GIFTS = [
  { productSlug: 'nuoc-rua-chen-fuwa3e-100ml-c1337b', label: 'Nước rửa chén 100ml', weight: 4, tierWeights: tw(2, 4, 6), totalQuota: 100, sortOrder: 10 },
  { productSlug: 'nuoc-ngam-rua-thuc-pham-fuwa3e-100ml-8b4cd8', label: 'Nước ngâm rau 100ml', weight: 2, tierWeights: tw(1, 2, 4), totalQuota: 60, sortOrder: 20 },
  { productSlug: 'mixed-nuts-granola-tui-tien-loi-hat-dinh-duong-nuong-moc-ddfea1', label: 'Granola hạt nướng', weight: 1, tierWeights: tw(0, 1, 3), totalQuota: 20, sortOrder: 30 },
] as const;

/**
 * Mã mẫu cho giải voucher: vòng quay chép điều kiện sang mã riêng của khách (hạn 30 ngày từ lúc trúng). Mã mẫu tạo ở trạng thái TẮT
 * nên không ai nhập thẳng được. `milestoneAt` có giá trị là giải trong rương.
 */
export const XMAS_2026_COUPONS: readonly {
  code: string;
  type: CouponType;
  value: number;
  minOrder: number;
  label: string;
  weight: number;
  tierWeights?: { new: number; buyer: number; loyal: number };
  sortOrder: number;
  milestoneAt: number | null;
}[] = [
  { code: 'XMAS26MAU10K', type: 'AMOUNT', value: 10_000, minOrder: 99_000, label: 'Giảm 10.000đ', weight: 25, tierWeights: tw(30, 25, 20), sortOrder: 40, milestoneAt: null },
  { code: 'XMAS26MAU30K', type: 'AMOUNT', value: 30_000, minOrder: 299_000, label: 'Giảm 30.000đ', weight: 10, tierWeights: tw(5, 10, 15), sortOrder: 50, milestoneAt: null },
  { code: 'XMAS26MAUFS', type: 'FREESHIP', value: 0, minOrder: 99_000, label: 'Miễn phí giao hàng', weight: 15, tierWeights: tw(17, 15, 12), sortOrder: 60, milestoneAt: null },
  { code: 'XMAS26MAU15K', type: 'AMOUNT', value: 15_000, minOrder: 199_000, label: 'Rương Bạc: Giảm 15.000đ', weight: 1, sortOrder: 110, milestoneAt: 3 },
];

export const XMAS_2026_POINTS = [
  { label: '2.000 Điểm Xanh', pointsAmount: 2_000, weight: 33, tierWeights: tw(40, 33, 25), sortOrder: 70 },
  { label: '5.000 Điểm Xanh', pointsAmount: 5_000, weight: 10, tierWeights: tw(5, 10, 15), sortOrder: 80 },
] as const;

/** Chỉ giữ 3 lượt chào mừng; mọi nhiệm vụ khác (follow, đơn 199k +2 lượt...) tạo sẵn nhưng TẮT, admin bật lại được. */
export function xmas2026Missions() {
  return DEFAULT_MISSIONS.map((m) => ({ ...m, isActive: m.code === LOGIN_BONUS }));
}
