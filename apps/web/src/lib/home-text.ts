import { ERROR_GENERIC } from '@tubutree/app-core/client-copy';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { formatVnd } from './format-vnd';

const numberFormat = new Intl.NumberFormat('vi-VN');

/** Chữ của Trang chủ, giữ y như `vi.home`, `vi.flashSale`, `vi.reorder` và dải tăng điểm của Mini App. */
export const homeText = {
  seoTitle: 'Mỹ Phẩm & Tiêu Dùng Sinh Học Thuần Khiết',
  searchPlaceholder: 'Tìm sản phẩm',
  featured: 'Tubu chọn cho bạn',
  hotDeals: 'Giá sốc',
  wheelTitle: 'Vòng quay quà tặng',
  wheelHint: 'Quay để nhận quà',
  forYou: 'Dành cho bạn',
  newArrivals: 'Mới về vườn',
  bestSellers: 'Bán chạy',
  brandsTitle: 'Thương hiệu Việt',
  brandsRail: 'Dải thương hiệu, vuốt ngang để xem thêm',
  notifications: 'Thông báo',
  notificationsUnread: (n: number) => `Thông báo, ${n} chưa đọc`,
  unreadBadge: (n: number) => `${n} thông báo chưa đọc`,
  heroKicker: 'Sống xanh an lành',
  heroTitle: 'Thiên nhiên Việt cho cả nhà',
  heroCta: 'Tìm sản phẩm',
  aiCard: 'Trợ lý AI 24/7',
  aiCardLabel: 'Hỏi trợ lý AI 24/7',
  groupBuyCard: 'Mua chung giá tốt',
  brandStoryTitle: 'Hành trình nguyên liệu',
  brandStoryBody: 'Khám phá sản phẩm Tubu từ nhiều vùng đất Việt Nam',
  communityTitle: 'Cộng đồng Vườn Tubu',
  communitySubtitle: 'Hỏi đáp cách dùng, chia sẻ trải nghiệm, cổ vũ nhau 🌿',
  greeting: (name: string) => `Chào ${name}`,
  greetingFallback: 'bạn',
  pointsChip: (n: number) => `${numberFormat.format(n)} Điểm Xanh`,
  seeAll: 'Xem tất cả',
  seeAllLabel: (title: string) => `Xem tất cả ${title}`,
  retry: 'Thử lại',
  retryLabel: (title: string) => `Thử lại ${title}`,
  loadErrorTitle: 'Chưa tải được Trang chủ',
  loadErrorMessage: ERROR_GENERIC,
  newGift: {
    title: 'Quà khách mới',
    voucherAmount: (amount: string) => `Mã giảm giá chào mừng ${amount}`,
    voucherPercent: (pct: number) => `Mã giảm giá chào mừng ${pct}%`,
    voucherFreeship: 'Mã miễn phí giao hàng chào mừng',
    voucherMinOrder: (min: string) => `Cho đơn từ ${min}`,
    voucherShort: (what: string) => `Mã ${what}`,
    expand: 'Xem quyền lợi',
    collapse: 'Thu gọn',
    voucherExpires: (date: string) => `Dùng đến ${date}`,
    cta: 'Chọn sản phẩm',
    benefitsTitle: 'Mua trực tiếp tại Tubu Tree',
    freeShipFirst: 'Miễn phí giao hàng cho đơn đầu tiên',
    freeShipFirstFrom: (min: string) => `Miễn phí giao hàng cho đơn đầu tiên từ ${min}`,
    freeShipFrom: (min: string) => `Miễn phí giao hàng cho đơn từ ${min}`,
    // Bản ngắn cho dòng tóm tắt của dải gập: cạnh nút mua ở khổ 390, câu đầy đủ bị cắt "…". Phần mở rộng vẫn dùng câu đầy đủ.
    freeShipFirstShort: 'Miễn phí giao đơn đầu',
    freeShipFirstFromShort: (min: string) => `Miễn phí giao đơn đầu từ ${min}`,
    freeShipFromShort: (min: string) => `Miễn phí giao đơn từ ${min}`,
    points: (pct: string, redeem: string) => `Mỗi đơn tích ${pct} tiền hàng thành Điểm Xanh, 1 điểm = ${redeem}`,
    subscribe: (pct: number) => `Đặt định kỳ giảm ${pct}% mỗi đơn`,
  },
  strip: {
    title: 'Đơn của bạn',
    shipping: (code: string) => `Đơn ${code} đang giao`,
    shippingHint: 'Chạm để theo dõi đơn',
    nextSubscription: (date: string) => `Kỳ định kỳ kế tiếp: ${date}`,
  },
} as const;

/** Dải tăng điểm: nói về mua ở Tubu Tree (web), không nhắc "Mini App". */
export const pointsBoostText = {
  titleDouble: 'Mua trực tiếp tại Tubu Tree: tích gấp đôi',
  titleMore: 'Mua trực tiếp tại Tubu Tree tích nhiều hơn',
  sub: (marketplacePct: string, appPct: string) => `Đơn sàn ${marketplacePct} · Mua tại Tubu Tree từ ${appPct}, nhân theo hạng`,
  plain: (appPct: string) => `Tích ${appPct} tiền hàng thành Điểm Xanh khi mua tại Tubu Tree`,
};

export const flashSaleText = {
  sectionTitle: 'Giờ vàng',
  sectionName: 'Giờ vàng',
  endsIn: (t: string) => `Còn ${t}`,
  soldPct: (n: number) => `Đã bán ${n}%`,
  upcomingTitle: 'Sắp diễn ra',
  live: 'Đang diễn ra',
  remindMe: 'Nhắc tôi',
  reminded: 'Đã đặt nhắc',
};

export const reorderText = {
  railTitle: 'Mua lại',
  timesBought: (n: number) => `Đã mua ${n} lần`,
  sheetTitle: 'Mua lại',
  selectLine: (name: string) => `Chọn ${name}`,
  selectAll: (n: number) => fillCopy('reorder.selectAll', { n }),
  unavailable: 'Tạm hết hàng',
  subtotal: 'Tạm tính',
  priceNote: 'Giá theo hiện tại, xem chính xác ở giỏ hàng.',
  addCta: (n: number) => `Thêm vào giỏ (${n})`,
  added: (n: number) => `Đã thêm ${n} món vào giỏ`,
  addedEarlier: (n: number) => `Đã thêm ${n} món từ lần mua lại trước vào giỏ.`,
  notFullyAdded: 'Chưa thêm đủ',
  nothingAdded: 'Chưa thêm được món nào vào giỏ',
  partial: (n: number) => `chỉ thêm được ${n}`,
  priceChanged: 'Giá đã đổi',
  priceChange: (from: number, to: number) => `${formatVnd(from)} → ${formatVnd(to)}`,
  noSelection: 'Chưa chọn sản phẩm',
  unknownProduct: 'Sản phẩm',
  addedGeneric: 'Đã thêm vào giỏ',
  viewCart: 'Xem giỏ',
  reasons: {
    OUT_OF_STOCK: 'hết hàng',
    INACTIVE: 'ngừng bán',
    NOT_APPROVED: 'ngừng bán',
    EXCEEDS_STOCK: 'không đủ hàng',
  } as Record<string, string>,
  cardCta: 'Mua lại',
};
