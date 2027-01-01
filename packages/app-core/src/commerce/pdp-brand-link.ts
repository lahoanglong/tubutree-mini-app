import { FLOWER_STOREFRONT_SLUG, FLOWER_ZONE_PATH, productZoneFlags, zoneOfLine, type DeliveryZone } from '@tubutree/shared-types';
import { foodZonePageOf } from '../food-zone';

export interface BrandLinkProduct {
  slug: string;
  brand: string;
  variations: readonly { sku?: string | null }[];
  subscribeProgram?: DeliveryZone | null;
  /** Slug trang thương hiệu khi thương hiệu đang mở; API trả null/thiếu thì chưa có trang. */
  brandSlug?: string | null;
}

/**
 * Đích của tên thương hiệu trên trang sản phẩm, chung cho Mini App và web. Danh sách chung ẩn hàng của khu Thực phẩm và khu Hoa nên lọc theo nhãn
 * của hai khu luôn ra 0 món: hàng của khu về trang khu (web) hay gian hàng khu (Mini App). Hàng khác về `listHref` nguyên từng ký tự.
 * Khu đang đóng, hoặc chưa đọc được cấu hình, thì trang khu là 404: trả null, nơi gọi vẽ tên nhãn thành chữ thường.
 *
 * `subscribeProgram` theo gian hàng thật nên nhận cả món đối tác tự đăng (slug, SKU thường); API không trả thì xét slug, SKU, nhãn.
 */
export function pdpBrandLink(p: BrandLinkProduct, config: { flowerZoneEnabled?: boolean } | null | undefined, platform: 'miniapp' | 'web', listHref: string): string | null {
  const zone = p.subscribeProgram ?? zoneOfLine(productZoneFlags({ slug: p.slug, brand: p.brand, skus: p.variations.map((v) => v.sku) }));
  if (!zone) return p.brandSlug ? `/brand/${encodeURIComponent(p.brandSlug)}` : listHref;
  const web = platform === 'web';
  if (zone === 'flower') return config?.flowerZoneEnabled !== true ? null : web ? FLOWER_ZONE_PATH : `/s/${FLOWER_STOREFRONT_SLUG}`;
  const page = foodZonePageOf(config);
  return !page ? null : web ? '/thuc-pham' : `/s/${encodeURIComponent(page.slug)}`;
}
