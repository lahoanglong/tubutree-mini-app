import { FLOWER_STOREFRONT_SLUG } from '@tubutree/app-core/flower-zone';
import { FLOWER_EXPRESS_CLOSE, FLOWER_EXPRESS_OPEN, FLOWER_SAME_DAY_LABEL, FOOD_CUTOFF_DEFAULT, FOOD_NEXT_DAY_LABEL } from '@tubutree/shared-types';
import type { PublicConfig } from '@tubutree/app-core/api/config';

/** Mỗi kệ theo mảng ở Trang chủ chỉ vẽ chừng này món (kệ lướt ngang ngắn, kiểu sàn), phần còn lại ở nút "Xem tất cả". */
export const HOME_SHELF_MAX = 8;

/** Luật giao hàng của chủ (09/12): Thực phẩm Chợ Deli và Hoa tươi La Vie Est Belle chỉ giao TP.HCM; Thực phẩm nay đặt mai giao (D+1), Hoa hỗ trợ giao hoả tốc trong ngày. */
const HCM_ONLY = 'Chỉ giao TP.HCM';

export interface VerticalShelfSpec {
  id: 'food' | 'flower' | 'enzyme';
  title: string;
  /** Tham số `GET /products` của kệ. */
  query: Record<string, string | number>;
  seeAll: string;
  /** Dòng nhỏ dưới tiêu đề kệ (luật giao hàng). */
  note?: string;
  /** Dòng nhỏ trên từng thẻ món của kệ (luật giao hàng: mọi thẻ Thực phẩm và Hoa phải ghi "Chỉ giao TP.HCM"). */
  cardNote?: string;
}

/**
 * Các kệ theo mảng đứng trước lưới Gợi ý: Thực phẩm (khi cấu hình công khai có thẻ khu food), Hoa tươi (khi cờ khu hoa bật đúng true), Enzyme (luôn, theo từ khoá).
 * Cờ tắt thì kệ không có trong danh sách nên không gọi mạng, không vẽ gì.
 */
export function verticalShelves(cfg: Pick<PublicConfig, 'zoneCards' | 'foodZone' | 'flowerZoneEnabled' | 'zoneCutoff'>): VerticalShelfSpec[] {
  const out: VerticalShelfSpec[] = [];
  // Cần cả `foodZone` (điều kiện của trang /thuc-pham, nếu không "Xem tất cả" ra 404) và thẻ khu Thực phẩm (slug gian hàng để lấy món).
  const food = cfg.foodZone ? cfg.zoneCards?.find((c) => c.key === 'food') : undefined;
  if (food) out.push({ id: 'food', title: 'Thực phẩm', query: { storefront: food.slug, limit: HOME_SHELF_MAX }, seeAll: '/thuc-pham', note: `Chỉ giao TP.HCM · ${FOOD_NEXT_DAY_LABEL} (trước ${cfg.zoneCutoff ?? FOOD_CUTOFF_DEFAULT})`, cardNote: HCM_ONLY });
  if (cfg.flowerZoneEnabled === true) out.push({ id: 'flower', title: 'Hoa tươi', query: { storefront: FLOWER_STOREFRONT_SLUG, limit: HOME_SHELF_MAX }, seeAll: '/hoa-tuoi', note: `Chỉ giao TP.HCM · ${FLOWER_SAME_DAY_LABEL} (${FLOWER_EXPRESS_OPEN}–${FLOWER_EXPRESS_CLOSE})`, cardNote: HCM_ONLY });
  out.push({ id: 'enzyme', title: 'Enzyme', query: { q: 'enzyme', limit: HOME_SHELF_MAX }, seeAll: '/san-pham?q=enzyme' });
  return out;
}
