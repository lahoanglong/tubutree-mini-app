import type { Prisma } from '@prisma/client';
import { isChodeliProduct } from '@tubutree/shared-types';
import { isAgeRestrictedName } from '../integrations/chodeli/chodeli-muaho-plan';
import { PUBLIC_PRODUCT_WHERE } from './public-product';

/** Cờ nguồn dữ liệu sản phẩm cho quảng cáo mua sắm (Google, Meta): `GET /products/merchant-feed` và trang web `/feed/san-pham.xml`. Tắt thì cả hai là 404. */
export const MERCHANT_FEED_ENABLED_KEY = 'catalog.merchant_feed_enabled';

/** Trần an toàn cho một lượt đọc cả danh mục; chạm trần thì service ghi log thay vì lặng lẽ cắt. */
export const MERCHANT_FEED_MAX = 5_000;

/**
 * Hàng Tubu tự bán và tự giao. Hàng của mọi gian hàng (`storefrontId`), gồm khu Thực phẩm và khu Hoa, đứng ngoài. Món chỉ có ảnh minh hoạ cũng đứng
 * ngoài: Google và Meta đòi ảnh của chính sản phẩm.
 */
export const MERCHANT_FEED_WHERE = {
  ...PUBLIC_PRODUCT_WHERE,
  fulfilment: 'TUBU',
  storefrontId: null,
  imageIllustrative: false,
} satisfies Prisma.ProductWhereInput;

/** Bia rượu theo tên món hoặc tên phân loại: cùng bộ nhận biết với Mua hộ Chợ Deli. */
export const hasAgeRestrictedName = (names: readonly string[]): boolean => names.some(isAgeRestrictedName);

const FERMENTED = /(?<!\p{L})(?<!(?:không|khong|chưa|chua)\s+)(?:lên|len)\s+men(?!\p{L})/u;

/**
 * Hàng lên men theo tên món hoặc tên phân loại. Không đọc mô tả: nước rửa chén và giấm cũng nhắc "lên men" ở đó mà vẫn được quảng cáo. Mật hoa dừa tươi,
 * cô đặc không có chữ này trong tên nên vẫn còn.
 */
export const hasFermentedName = (names: readonly string[]): boolean => names.some((n) => FERMENTED.test(n.normalize('NFC').toLowerCase()));

/** Hàng khu Thực phẩm nhận theo nhãn hoặc SKU, cùng luật với giỏ và phí giao: dòng nhập thiếu `storefrontId` vẫn không lọt. */
export const isFoodZoneProduct = (p: { brand: string; variations: readonly { sku: string }[] }): boolean =>
  p.variations.some((v) => isChodeliProduct({ brand: p.brand, sku: v.sku }));

/** Google đọc feed mỗi ngày một lần: đợt Giờ vàng mở trong hai ngày tới phải có mặt từ trước, kể cả khi một lượt đọc bị lỡ. */
export const MERCHANT_FEED_FLASH_AHEAD_MS = 48 * 3_600_000;

/** Cùng dạng với `FeedFlashWindow` ở app-core (`commerce/feed-price.ts`), nơi web tính giá cho feed. */
export interface MerchantFeedFlash {
  flashPrice: number;
  startAt: string;
  endAt: string;
}

export interface MerchantFeedVariation {
  id: string;
  sku: string;
  name: string;
  retailPrice: number;
  salePrice: number | null;
  stock: number;
  imageUrl: string | null;
  /** Khung Giờ vàng đang chạy và sắp tới, cùng điều kiện với danh sách Giờ vàng của trang món. */
  flash: MerchantFeedFlash[];
}

/** Trừ `flash`, các trường cùng tên và cùng giá trị với `GET /products/:slug`. */
export interface MerchantFeedProduct {
  id: string;
  slug: string;
  name: string;
  brand: string;
  shortDesc: string | null;
  description: string;
  thumbnail: string | null;
  images: string[];
  variations: MerchantFeedVariation[];
}
