import { FLOWER_STOREFRONT_SLUG } from '@tubutree/app-core/flower-zone';
import type { PublicConfig } from '@tubutree/app-core/api/config';

/** Mỗi kệ theo mảng ở Trang chủ chỉ vẽ chừng này món (kệ lướt ngang ngắn, kiểu sàn), phần còn lại ở nút "Xem tất cả". */
export const HOME_SHELF_MAX = 8;

export interface VerticalShelfSpec {
  id: 'food' | 'flower' | 'enzyme';
  title: string;
  /** Tham số `GET /products` của kệ. */
  query: Record<string, string | number>;
  seeAll: string;
}

/**
 * Các kệ theo mảng đứng trước lưới Gợi ý: Thực phẩm (khi cấu hình công khai có thẻ khu food), Hoa tươi (khi cờ khu hoa bật đúng true), Enzyme (luôn, theo từ khoá).
 * Cờ tắt thì kệ không có trong danh sách nên không gọi mạng, không vẽ gì.
 */
export function verticalShelves(cfg: Pick<PublicConfig, 'zoneCards' | 'flowerZoneEnabled'>): VerticalShelfSpec[] {
  const out: VerticalShelfSpec[] = [];
  const food = cfg.zoneCards?.find((c) => c.key === 'food');
  if (food) out.push({ id: 'food', title: 'Thực phẩm', query: { storefront: food.slug, limit: HOME_SHELF_MAX }, seeAll: '/thuc-pham' });
  if (cfg.flowerZoneEnabled === true) out.push({ id: 'flower', title: 'Hoa tươi', query: { storefront: FLOWER_STOREFRONT_SLUG, limit: HOME_SHELF_MAX }, seeAll: '/hoa-tuoi' });
  out.push({ id: 'enzyme', title: 'Enzyme', query: { q: 'enzyme', limit: HOME_SHELF_MAX }, seeAll: '/san-pham?q=enzyme' });
  return out;
}
