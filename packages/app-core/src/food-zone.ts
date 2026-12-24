/** Khu Thực phẩm B2C "Giao bởi Chợ Deli": phần thuần nằm ở shared-types (API cũng dùng); đây là cửa vào cho Mini App và web, cùng spec ở food-zone.spec.ts. */
import { FOOD_PARTNER_BADGE as FOOD_PARTNER_BADGE_TEXT, parseZoneDaysOff, type DaysOff } from '@tubutree/shared-types';

export {
  b2bPackGrams,
  CHODELI_BRAND,
  CHODELI_SKU_PREFIX,
  DEFAULT_RETAIL_RULES,
  FOOD_PARTNER_BADGE,
  FULFILLMENT_PARTNER_CHODELI,
  fulfillmentPartnerOfSkus,
  imageHygiene,
  isChodeliMuaHoSku,
  isChodeliProduct,
  isChodeliSku,
  isWholePackUnit,
  retailPacks,
  stripB2bWords,
} from '@tubutree/shared-types';
export type { FoodZoneConfig, FulfillmentPartnerOfOrder, ImageHygieneOptions, ImageHygieneResult, ImageIssue, ImageProbe, RetailPack, RetailRules } from '@tubutree/shared-types';

export interface FoodZonePage {
  /** Slug gian hàng của khu thực phẩm (mở được: đã đăng, là đối tác). */
  slug: string;
  badge: string;
  /** Giờ chốt HH:MM giờ Việt Nam, hoặc null (không vẽ dải). */
  cutoff: string | null;
  /** Ngày nghỉ giao của khu; không có khoá khi khu giao mọi ngày. */
  daysOff?: DaysOff;
}

/**
 * Trang khu thực phẩm từ phản hồi `/config/public`: chỉ có khi API trả CẢ `foodZone` (cờ zones.food_enabled + zones.enabled) VÀ thẻ khu `food` có slug.
 * Thiếu hoặc sai dạng một trong hai → null, và trang web trả 404 (cờ tắt = trang không tồn tại, cùng quy tắc với Mini App không vẽ giao diện chợ tươi).
 */
export function foodZonePageOf(json: unknown): FoodZonePage | null {
  if (!json || typeof json !== 'object') return null;
  const o = json as Record<string, unknown>;
  const fz = o.foodZone;
  if (!fz || typeof fz !== 'object' || (fz as Record<string, unknown>).partner !== 'CHODELI') return null;
  const badge = (fz as Record<string, unknown>).badge;
  const cards = Array.isArray(o.zoneCards) ? o.zoneCards : [];
  const card = cards.find((c): c is { key: string; slug: string } => !!c && typeof c === 'object' && (c as Record<string, unknown>).key === 'food' && typeof (c as Record<string, unknown>).slug === 'string' && (c as Record<string, unknown>).slug !== '');
  if (!card) return null;
  const cutoff = typeof o.zoneCutoff === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.zoneCutoff) ? o.zoneCutoff : null;
  const daysOff = parseZoneDaysOff(o.zoneDaysOff).food;
  return { slug: card.slug, badge: typeof badge === 'string' && badge.trim() !== '' ? badge : FOOD_PARTNER_BADGE_TEXT, cutoff, ...(daysOff ? { daysOff } : {}) };
}
