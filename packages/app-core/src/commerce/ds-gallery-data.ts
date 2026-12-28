import { STORY_PARTS, type ProductStoryConfig } from '@tubutree/shared-types';
import type { ProductCard, ProductDetail } from '../api/catalog';
import type { CouponDTO } from '../api/loyalty';
import { productCardView, type ProductCardView } from './product-card-view';
import { pickerRows, type PickerRow } from './voucher-picker';
import { voucherView, type VoucherFlags, type VoucherView } from './voucher';
import { adventTileClock, adventView, type AdventView } from '../seasonal/advent';
import { pdpQuickSpecs, type PdpQuickSpecsView } from './pdp-quick-specs';

/**
 * Dữ liệu giả cho trang `/ds-gallery` (chỉ bản dev của Mini App và web). Cả hai app đọc cùng file này nên hai bản gallery
 * có chữ và số giống hệt, so được số đo ở 375px. Không có URL mạng: ảnh là SVG data-URI.
 */

const H = 3_600_000;
const DAY = 24 * H;

/** 12:00 ngày 01/11/2026 giờ Việt Nam. Chữ hạn dùng của mã và nhãn "Mới" của món tính theo mốc này nên không đổi theo ngày chạy. */
export const GALLERY_NOW = Date.UTC(2026, 10, 1, 5, 0, 0);

/** Mốc kết thúc cho `Countdown`: tính từ đồng hồ thật (mặc định) vì `Countdown` đọc giờ thật, mốc cố định sẽ luôn là quá khứ. */
export function galleryEnd(offsetMs: number, now: number = Date.now()): string {
  return new Date(now + offsetMs).toISOString();
}

const svg = (from: string, to: string, shape: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="1000" height="400" fill="url(#g)"/>${shape}</svg>`,
  )}`;

export interface GallerySlide {
  id: string;
  image: string;
  alt: string;
  href: string;
}

export const GALLERY_SLIDES: GallerySlide[] = [
  { id: 'cam', image: svg('#F59E0B', '#EA580C', '<circle cx="820" cy="120" r="150" fill="#FFFFFF" fill-opacity="0.18"/><circle cx="700" cy="330" r="90" fill="#FFFFFF" fill-opacity="0.12"/>'), alt: 'Giảm 20% mỹ phẩm thuần chay', href: '/ds-gallery' },
  { id: 'la', image: svg('#4D7C0F', '#14532D', '<rect x="640" y="60" width="240" height="240" rx="48" fill="#FFFFFF" fill-opacity="0.16"/>'), alt: 'Đổi rác lấy quà xanh', href: '/ds-gallery' },
  { id: 'nau', image: svg('#78350F', '#431407', '<circle cx="180" cy="300" r="170" fill="#FFFFFF" fill-opacity="0.12"/><circle cx="860" cy="90" r="80" fill="#FFFFFF" fill-opacity="0.2"/>'), alt: 'Giờ vàng 20:00 mỗi tối', href: '/ds-gallery' },
];

const coupon = (code: string, over: Partial<CouponDTO & VoucherFlags> = {}): VoucherView =>
  voucherView({ code, type: 'PERCENT', value: 10, minOrder: 199_000, maxDiscount: 30_000, endAt: new Date(GALLERY_NOW + 10 * DAY).toISOString(), ...over }, GALLERY_NOW);

export interface GalleryVoucher {
  id: string;
  view: VoucherView;
  expiring?: boolean;
  reason?: string;
}

const gv = (code: string, over: Partial<CouponDTO & VoucherFlags> = {}, extra: { expiring?: boolean; reason?: string } = {}): GalleryVoucher => ({
  id: code,
  view: coupon(code, over),
  ...extra,
});

/** Đủ 3 loại (discount, freeship, shop) và 6 trạng thái (collectable, saved, used, expired, soldout, ineligible). */
export const GALLERY_VOUCHERS: GalleryVoucher[] = [
  gv('TUBU10', { claimed: false }),
  gv('FREESHIP', { type: 'FREESHIP', value: 0, minOrder: 99_000, maxDiscount: null, endAt: new Date(GALLERY_NOW + 2 * DAY).toISOString(), claimed: true }, { expiring: true }),
  gv('SHOP50K', { type: 'AMOUNT', value: 50_000, minOrder: 300_000, maxDiscount: null, endAt: new Date(GALLERY_NOW + 20 * DAY).toISOString(), claimed: false, shop: true }),
  gv('DAUTHANG', { type: 'AMOUNT', value: 20_000, minOrder: null, maxDiscount: null, claimed: true, used: true }),
  gv('HETHAN', { endAt: new Date(GALLERY_NOW - H).toISOString(), claimed: true }),
  gv('HETLUOT', { type: 'FREESHIP', value: 0, minOrder: 149_000, maxDiscount: null, claimed: false, soldOut: true }),
  gv('CHUADU', { value: 15, minOrder: 500_000, maxDiscount: 60_000, claimed: true, ineligible: true }, { reason: 'Mua thêm 120k để dùng' }),
  gv('SHOP10', { claimed: true, shop: true }),
];

/** Bảng chọn mã ở thanh toán: đang dùng, dùng được (có mức giảm máy chủ báo), chưa đủ, không áp dụng (đơn đã miễn phí giao). Đơn 150k, phí giao 0. */
export const GALLERY_PICKER_ROWS: PickerRow[] = pickerRows(
  [
    { code: 'TUBU10', type: 'PERCENT', value: 10, minOrder: 99_000, maxDiscount: 30_000, endAt: new Date(GALLERY_NOW + 10 * DAY).toISOString() },
    { code: 'GIAM50K', type: 'AMOUNT', value: 50_000, minOrder: 100_000, maxDiscount: null, endAt: new Date(GALLERY_NOW + 2 * DAY).toISOString() },
    { code: 'LON200', type: 'AMOUNT', value: 40_000, minOrder: 199_000, maxDiscount: null, endAt: '2026-12-31T17:00:00Z' },
    { code: 'FREESHIP', type: 'FREESHIP', value: 0, minOrder: null, maxDiscount: null, endAt: '2027-03-10T10:00:00Z' },
  ],
  {
    currentCode: 'TUBU10',
    subtotal: 150_000,
    shippingFee: 0,
    previews: new Map([['TUBU10', { code: 'TUBU10', eligible: true, discount: 15_000 }]]),
    now: GALLERY_NOW,
  },
);

const card = (over: Partial<ProductCard> & Pick<ProductCard, 'id' | 'slug' | 'name' | 'basePrice'>): ProductCardView & { thumbnail: string | null } => ({
  ...productCardView({
    product: { brand: 'Tubu', thumbnail: null, salePrice: null, isFeatured: false, inStock: true, ...over },
    variant: 'line',
    now: GALLERY_NOW,
  }),
  thumbnail: over.thumbnail ?? null,
});

const thumb = (color: string) => svg(color, '#FFFFFF', '<circle cx="500" cy="200" r="130" fill="#FFFFFF" fill-opacity="0.5"/>');

/** Món của combo: có món hết hàng, tên rất dài, hai món có ảnh và ba món không ảnh. */
export const GALLERY_COMBO_ITEMS: (ProductCardView & { thumbnail: string | null })[] = [
  card({ id: 'g1', slug: 'sua-tam', name: 'Sữa tắm lá bạc hà', basePrice: 52_000, thumbnail: thumb('#BBF7D0') }),
  card({ id: 'g2', slug: 'nuoc-giat', name: 'Nước giặt hữu cơ hương oải hương, chai 2 lít cho cả gia đình', basePrice: 189_000, salePrice: 159_000, thumbnail: thumb('#DDD6FE') }),
  card({ id: 'g3', slug: 'xa-phong', name: 'Xà phòng thảo mộc', basePrice: 35_000 }),
  card({ id: 'g4', slug: 'khan-lau', name: 'Khăn lau đa năng', basePrice: 45_000, inStock: false }),
  card({ id: 'g5', slug: 'binh-xit', name: 'Bình xịt vệ sinh', basePrice: 79_000 }),
];

/** Tổng lẻ và tổng sau giảm của một bộ, làm tròn nghìn như API làm; chỉ dùng cho dữ liệu giả. */
export function galleryCombo(items: { price: number }[], pct: number): { total: number; comboTotal: number } {
  const total = items.reduce((s, i) => s + i.price, 0);
  return { total, comboTotal: Math.round((total * (100 - pct)) / 100 / 1000) * 1000 };
}

export const GALLERY_SORT_OPTIONS: { value: string; label: string; spoken?: string }[] = [
  { value: 'popular', label: 'Phổ biến' },
  { value: 'best', label: 'Bán chạy' },
  { value: 'new', label: 'Mới' },
  { value: 'price', label: 'Giá ⇅', spoken: 'Giá, đổi chiều sắp xếp' },
];

const STORY_PRODUCT: ProductDetail = {
  id: 'gs1',
  slug: 'dau-goi-mau',
  brand: 'Pơ Lang',
  name: 'Dầu gội mẫu',
  shortDesc: null,
  description: '',
  images: [],
  thumbnail: null,
  basePrice: 165_000,
  salePrice: null,
  certifications: [],
  variations: [{ id: 'v1', sku: 'v1', name: '300ml', attributes: {}, retailPrice: 165_000, salePrice: null, stock: 20 }],
};
const STORY_COLORS = ['#BBF7D0', '#FDE68A', '#BAE6FD', '#DDD6FE', '#FECDD3'];
/** Câu chuyện giả đủ 5 phần: mỗi phần một ảnh SVG khác màu. */
const storyOf = (bodies: string[]): ProductStoryConfig => ({
  version: 1,
  enabled: true,
  scenes: [{ kind: 'ingredient_assembly', steps: STORY_PARTS.map((part, i) => ({ title: part, body: bodies[i]!, layers: [], part, photoUrl: thumb(STORY_COLORS[i]!), crop: { xPct: 24, yPct: 0, wPct: 52 } })) }],
});
export const GALLERY_STORY_PRODUCTS: { label: string; product: ProductDetail; config: ProductStoryConfig }[] = [
  { label: 'đủ 5 phần, câu ngắn', product: STORY_PRODUCT, config: storyOf(['Dầu gội thảo dược hương bưởi.', 'Bồ kết, vỏ bưởi, hương nhu.', 'Làm ướt tóc, xoa đều rồi xả sạch.', 'Chai 300ml. Hạn dùng 24 tháng.', 'Hợp người thích gội bồ kết.']) },
  {
    label: 'đủ 5 phần, câu dài gần trần',
    product: { ...STORY_PRODUCT, id: 'gs2' },
    config: storyOf([
      'Bộ ba chai nhỏ mang theo khi đi xa: sữa rửa mặt, nước tẩy trang và dầu gội cùng một hãng.',
      'Rau má, tinh dầu cam, tinh dầu chanh; riêng dầu gội có thêm bồ kết, vỏ bưởi và hương nhu.',
      'Lau nước tẩy trang bằng bông trước, sau đó rửa lại bằng sữa rửa mặt và nước sạch.',
      'Mỗi chai khoảng 50ml. Hạn dùng 24 tháng, dùng trong 12 tháng sau khi mở nắp.',
      'Hợp khi đi xa, hoặc muốn thử trước khi mua chai lớn dùng lâu dài ở nhà.',
    ]),
  },
];

const vnAt = (iso: string) => Date.parse(`${iso}+07:00`);
const ADVENT_DONE = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];

/** Lịch quà Noel Xanh (`AdventGreenStrip`) ở ba giai đoạn, giờ VN cố định để ảnh chụp gallery không đổi theo ngày chạy. */
export const GALLERY_ADVENT: readonly { label: string; view: AdventView; clock: string }[] = [
  { label: 'trước 14/12: mọi ô khoá', at: '2026-11-28T18:00:00', days: [] as string[] },
  { label: '16/12 21:30: đã mở, đã qua, hôm nay, ô kế đếm giờ', at: '2026-12-16T21:30:00', days: ['2026-12-14'] },
  { label: 'Giáng sinh 25/12, đã mở 10/12, chưa mở hôm nay', at: '2026-12-25T09:00:00', days: ADVENT_DONE },
].map(({ label, at, days }) => {
  const view = adventView({ nowMs: vnAt(at), checkInDays: days });
  return { label, view, clock: adventTileClock(view.msToNextUnlock) };
});

/** Thẻ Chi tiết sản phẩm với số liệu cấu trúc (`quickSpecs`): Thực phẩm Chợ Deli đủ ô, và bó hoa La Vie Est Belle (thông số hoa + ô giao). */
export const GALLERY_QUICK_SPECS: { label: string; view: PdpQuickSpecsView }[] = [
  {
    label: 'Thực phẩm: đủ ô',
    view: pdpQuickSpecs({
      product: {
        slug: 'ca-chua-bi-da-lat',
        brand: 'Chodeli',
        name: 'Cà chua bi Đà Lạt',
        variations: [{ sku: 'CDL-ds-gallery' }],
        quickSpecs: { v: 1, kind: 'food', origin: 'Đà Lạt', pack: 'Hộp 500 g', storage: 'cold', shelfLife: '5 ngày', dishes: ['Salad', 'Sốt mì Ý'] },
      },
      originView: null,
      fulfillerKind: 'TUBU',
    }),
  },
  {
    label: 'Hoa: thông số và ô giao',
    view: pdpQuickSpecs({
      product: {
        slug: 'lveb-ds-gallery',
        brand: 'La Vie Est Belle',
        name: 'Bó hồng pastel',
        variations: [{ sku: 'LVEB-ds-gallery' }],
        quickSpecs: {
          v: 1,
          kind: 'flower',
          mainFlowers: ['Hồng Ecuador'],
          accentFlowers: ['Baby trắng'],
          tones: ['Hồng pastel'],
          size: 'Cao 45 cm',
          occasions: ['Sinh nhật'],
          care: 'Cắt chéo gốc, thay nước mỗi ngày',
        },
      },
      originView: null,
      fulfillerKind: 'MERCHANT',
    }),
  },
];
