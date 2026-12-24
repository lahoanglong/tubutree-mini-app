import type { Prisma } from '@prisma/client';
import {
  addCalendarDays,
  FOOD_PARTNER_BADGE,
  FULFILLMENT_PARTNER_CHODELI,
  isCalendarDate,
  isDayOff,
  isHcmWardCode,
  isWeekday,
  parseZoneDaysOff,
  ZONE_DAYS_OFF_MAX_DATES,
  type DaysOff,
  type ZoneDaysOff,
} from '@tubutree/shared-types';
import { CHODELI_STOREFRONT_ID_KEY } from '../integrations/chodeli/chodeli-flags';

/**
 * Zone storefronts (TB-82): partner storefronts that sell a separate "zone" (food, gifts) and must not appear in the shared catalog
 * (list, search, best-sellers, home shelves) unless the shopper is filtering by exactly that storefront.
 *
 * Config only, no service import (SystemConfigService reads the rule from here; importing it back would be a cycle).
 * Everything is off until BOTH `zones.enabled` is the boolean true AND `catalog.zone_storefronts` names at least one storefront:
 * with either missing, the catalog query is byte-for-byte the one it was before this change.
 */
export const ZONES_ENABLED_KEY = 'zones.enabled';
export const ZONE_STOREFRONTS_KEY = 'catalog.zone_storefronts';
export const ZONE_NAMES = ['food', 'gifts'] as const;
/** Khu chỉ ẩn khỏi catalog chung, không có thẻ lối vào Mini App (khu Hoa có trang /hoa-tuoi riêng). */
export const ZONE_HIDE_ONLY_NAMES = ['flower'] as const;
const ZONE_HIDE_KEYS: readonly string[] = [...ZONE_NAMES, ...ZONE_HIDE_ONLY_NAMES];
/** Khu Hoa & Quà tặng (La Vie Est Belle): cờ riêng, mặc định tắt. Chỉ boolean true thật mới bật. */
export const ZONE_FLOWER_ENABLED_KEY = 'zones.flower_enabled';
export const ZONE_CUTOFF_KEY = 'zones.cutoff_time';
/** `{"food": {"dates": ["YYYY-MM-DD"], "weekdays": [0..6]}, "flower": {…}}`; mặc định rỗng = giao mọi ngày. */
export const ZONE_DAYS_OFF_KEY = 'shipping.zone_days_off';
/** Công tắc luật "Thực phẩm và Hoa chỉ giao TP.HCM" ở báo giá và đặt đơn (mặc định BẬT: tắt là cho giao ngoài khu, chỉ dùng khi chủ mở rộng vùng giao). */
export const ZONE_HCM_ONLY_ENABLED_KEY = 'zones.hcm_only_enabled';
/** Phường bị loại khỏi khu giao dù mã tỉnh là 79 (Bình Dương cũ, Bà Rịa-Vũng Tàu cũ): danh sách mã phường hoặc tên phường. */
export const ZONE_HCM_EXCLUDED_WARDS_KEY = 'zones.hcm_excluded_wards';
/** Giao diện Fresh-Market + nhãn "Giao bởi Chợ Deli" của khu thực phẩm: tắt mặc định, chỉ có tác dụng khi `zones.enabled` cũng bật. */
export const ZONE_FOOD_ENABLED_KEY = 'zones.food_enabled';
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_PER_ZONE = 20;

const idsOf = (v: unknown): string[] | null => {
  if (v === undefined || v === null || v === '') return [];
  const list = Array.isArray(v) ? v : [v];
  if (list.length > MAX_PER_ZONE) return null;
  return list.every((x) => typeof x === 'string' && ID.test(x)) ? (list as string[]) : null;
};

/** Storefront ids to hide from the shared catalog. A malformed value reads as "none": a bad config must never hide the whole catalog. */
export function zoneStorefrontIds(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const zone of ZONE_HIDE_KEYS) for (const id of idsOf((value as Record<string, unknown>)[zone]) ?? []) out.add(id);
  return [...out];
}

/** Mã gian hàng của MỘT khu (food, gifts, flower). Giá trị hỏng đọc như rỗng. */
export function zoneIdsOfZone(value: unknown, zone: string): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return idsOf((value as Record<string, unknown>)[zone]) ?? [];
}

/** Write rule: an object with only `food` / `gifts` / `flower`, each a storefront id (or a short list of ids) or empty. */
export const ZONE_JSON_RULES: Record<string, (value: unknown) => string | null> = {
  [ZONES_ENABLED_KEY]: (value) => (typeof value === 'boolean' ? null : 'phải là true hoặc false'),
  [ZONE_FOOD_ENABLED_KEY]: (value) => (typeof value === 'boolean' ? null : 'phải là true hoặc false'),
  [ZONE_FLOWER_ENABLED_KEY]: (value) => (typeof value === 'boolean' ? null : 'phải là true hoặc false'),
  // Khoá của `AI_CONCIERGE_ENABLED_KEY` (ai-advisor/concierge-picker.ts), viết chữ ở đây để catalog không nhập ngược mô-đun ai-advisor.
  'zones.ai_concierge_enabled': (value) => (typeof value === 'boolean' ? null : 'phải là true hoặc false'),
  [ZONE_STOREFRONTS_KEY]: (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return 'phải là đối tượng {"food": "<mã gian hàng>", "gifts": "<mã gian hàng>"}';
    for (const [k, v] of Object.entries(value)) {
      if (!ZONE_HIDE_KEYS.includes(k)) return `khoá lạ "${k}": chỉ nhận ${ZONE_HIDE_KEYS.join(', ')}`;
      if (idsOf(v) === null) return `"${k}" phải là mã gian hàng (chữ, số, gạch, tối đa 64 ký tự) hoặc danh sách tối đa ${MAX_PER_ZONE} mã, hoặc để trống`;
    }
    return null;
  },
  [ZONE_HCM_ONLY_ENABLED_KEY]: (value) => (typeof value === 'boolean' ? null : 'phải là true hoặc false'),
  [ZONE_HCM_EXCLUDED_WARDS_KEY]: (value) => {
    if (!Array.isArray(value) || value.length > 500) return 'phải là danh sách (tối đa 500) mã phường hoặc tên phường';
    for (const v of value) {
      if (typeof v !== 'string' || v.trim() === '' || v.length > 80) return 'mỗi mục phải là chữ không rỗng, tối đa 80 ký tự';
      // Chuỗi dạng mã (bắt đầu 84_VN) phải đúng mã phường của TP.HCM (84_VN79 + số): sai khuôn thì không khớp phường nào và luật im lặng cho giao.
      if (/^84_?VN/i.test(v.trim()) && !isHcmWardCode(normalizeWardCode(v))) return `"${v}" không phải mã phường của TP.HCM (dạng 84_VN7926740 hoặc 84_VN129100)`;
    }
    return null;
  },
  [ZONE_CUTOFF_KEY]: (value) => (value === '' || (typeof value === 'string' && HHMM.test(value)) ? null : 'phải là giờ dạng HH:MM (00:00–23:59) hoặc để trống'),
  [ZONE_DAYS_OFF_KEY]: (value) => zoneDaysOffProblem(value),
};

/**
 * The extra `where` for the shared catalog, or null when nothing is excluded (so the caller adds nothing).
 * `filteredStorefrontId` is the storefront the shopper is browsing: it stays visible. `notIn` alone would drop rows with a null
 * storefrontId (SQL three-valued logic), so Tubu's own products are kept with an explicit OR.
 */
export function zoneExclusionWhere(excluded: readonly string[], filteredStorefrontId?: string | null): Prisma.ProductWhereInput | null {
  const hide = excluded.filter((id) => id !== filteredStorefrontId);
  if (hide.length === 0) return null;
  return { OR: [{ storefrontId: null }, { storefrontId: { notIn: hide } }] };
}

export type ZoneCard = { key: (typeof ZONE_NAMES)[number]; slug: string };
/** Storefront ids -> slugs of the storefronts a shopper can really open (published, not taken down, partner). Missing ids simply have no entry. */
export type ZoneSlugLoader = (ids: string[]) => Promise<Map<string, string>>;

export const zoneSlugLoaderOf = (prisma: {
  storefront: { findMany: (args: { where: object; select: { id: true; slug: true } }) => Promise<{ id: string; slug: string }[]> };
}): ZoneSlugLoader => async (ids) => {
  const rows = await prisma.storefront.findMany({ where: { id: { in: ids }, isPublished: true, takenDownAt: null, type: 'MERCHANT', isPartner: true }, select: { id: true, slug: true } });
  return new Map(rows.map((r) => [r.id, r.slug]));
};

/**
 * Entry cards for the Mini App: one per zone that has a storefront the shopper can open (a zone without a usable slug has NO card).
 * Empty unless `zones.enabled` is the boolean true. With the flag off nothing is read from the database.
 */
export async function zoneCardsOf(config: { get<T>(key: string, fallback?: T): Promise<T> }, loadSlugs: ZoneSlugLoader): Promise<ZoneCard[]> {
  if ((await config.get<unknown>(ZONES_ENABLED_KEY, false)) !== true) return [];
  const value = await config.get<unknown>(ZONE_STOREFRONTS_KEY, {});
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const byZone = ZONE_NAMES.map((key) => ({ key, ids: idsOf((value as Record<string, unknown>)[key]) ?? [] })).filter((z) => z.ids.length > 0);
  if (byZone.length === 0) return [];
  const slugs = await loadSlugs([...new Set(byZone.flatMap((z) => z.ids))]);
  const cards: ZoneCard[] = [];
  for (const z of byZone) {
    const slug = z.ids.map((id) => slugs.get(id)).find((s): s is string => typeof s === 'string' && s !== '');
    if (slug) cards.push({ key: z.key, slug });
  }
  return cards;
}

/**
 * Giờ chốt đơn Thực phẩm (HH:MM giờ Việt Nam). MỘT hàm cho cả hai nơi: dải giờ chốt/câu lịch giao ở web và Mini (cấu hình công khai) VÀ ngày giao D+1 máy chủ lưu lúc đặt đơn (checkout).
 * Rỗng (mặc định), sai dạng, hoặc `zones.enabled` không phải boolean true thì null: nơi gọi dùng giờ chốt mặc định 21:00. Từ nay giá trị này QUYẾT ĐỊNH ngày giao (trước đây chỉ là chữ nhắc), nên phải kiểm giá trị trên PROD trước khi bật khu.
 */
export async function zoneCutoffOf(config: { get<T>(key: string, fallback?: T): Promise<T> }): Promise<string | null> {
  if ((await config.get<unknown>(ZONES_ENABLED_KEY, false)) !== true) return null;
  const v = await config.get<unknown>(ZONE_CUTOFF_KEY, '');
  return typeof v === 'string' && HHMM.test(v) ? v : null;
}

/** Ngày nghỉ giao của hai khu. MỘT hàm cho cấu hình công khai, đặt đơn và gói định kỳ, nên ngày web nói khớp ngày máy chủ lưu. */
export async function zoneDaysOffOf(config: { get<T>(key: string, fallback?: T): Promise<T> }): Promise<ZoneDaysOff> {
  return parseZoneDaysOff(await config.get<unknown>(ZONE_DAYS_OFF_KEY, null));
}

/**
 * Chuỗi nghỉ liền dài nhất được lưu. Thực phẩm: đơn sau giờ chốt giao D+2 rồi nhảy qua chuỗi nghỉ, mà hợp đồng Chợ Deli ERP chỉ nhận `deliveryDate` trong
 * 14 ngày. Hoa: đơn kỳ hẹn từ ngày mai và bộ kiểm đơn hoa nhận tối đa 30 ngày.
 */
const MAX_CLOSURE_DAYS = { food: 12, flower: 28 } as const;

function longestClosure(off: DaysOff): number {
  let longest = 0;
  for (const start of off.dates) {
    let first = start;
    while (isDayOff(addCalendarDays(first, -1), off)) first = addCalendarDays(first, -1);
    let days = 0;
    while (isDayOff(addCalendarDays(first, days), off)) days++;
    longest = Math.max(longest, days);
  }
  return longest;
}

/** Luật ghi của `shipping.zone_days_off`: phía đọc lặng lẽ bỏ phần tử hỏng (đơn sẽ hứa giao vào ngày nghỉ), nên chặn ngay lúc admin lưu. */
export function zoneDaysOffProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'phải là object {"food": {"dates": [], "weekdays": []}, "flower": {"dates": [], "weekdays": []}}';
  for (const [zone, raw] of Object.entries(value)) {
    if (zone !== 'food' && zone !== 'flower') return `khoá lạ "${zone}": chỉ nhận food, flower`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return `${zone} phải là object {"dates": [], "weekdays": []}`;
    const unknownKey = Object.keys(raw).find((k) => k !== 'dates' && k !== 'weekdays');
    if (unknownKey) return `${zone} có khoá lạ "${unknownKey}": chỉ nhận dates, weekdays`;
    const { dates = [], weekdays = [] } = raw as { dates?: unknown; weekdays?: unknown };
    if (!Array.isArray(dates) || dates.length > ZONE_DAYS_OFF_MAX_DATES || !dates.every(isCalendarDate)) return `${zone}.dates phải là mảng tối đa ${ZONE_DAYS_OFF_MAX_DATES} ngày có thật dạng "YYYY-MM-DD"`;
    if (!Array.isArray(weekdays) || !weekdays.every(isWeekday)) return `${zone}.weekdays phải là mảng thứ 0–6 (0 = Chủ nhật)`;
    if (new Set(weekdays).size === 7) return `${zone}.weekdays không được nghỉ cả bảy ngày; muốn đóng khu thì tắt cờ của khu`;
    const max = MAX_CLOSURE_DAYS[zone];
    if (longestClosure({ dates, weekdays }) > max) return `${zone} nghỉ liền quá ${max} ngày; muốn nghỉ dài hơn thì tắt cờ của khu`;
  }
  return null;
}

export type FoodZoneConfig = { partner: typeof FULFILLMENT_PARTNER_CHODELI; badge: string };

/**
 * Cấu hình công khai của khu thực phẩm B2C: có khi `zones.enabled` VÀ `zones.food_enabled` đều là boolean true VÀ khu `food` đang có thẻ mở được
 * (`cards` là kết quả của zoneCardsOf). Thiếu một trong ba thì null và phản hồi công khai không có khoá `foodZone`.
 */
export async function foodZoneOf(config: { get<T>(key: string, fallback?: T): Promise<T> }, cards: readonly ZoneCard[]): Promise<FoodZoneConfig | null> {
  if (!cards.some((c) => c.key === 'food')) return null;
  if ((await config.get<unknown>(ZONE_FOOD_ENABLED_KEY, false)) !== true) return null;
  // Nhãn "Giao bởi Chợ Deli" chỉ đúng khi khu food là đúng một gian hàng và đó là gian hàng nhận hàng Chợ Deli: khu food khai báo tới 20 gian hàng,
  // hàng của gian hàng khác trong khu không do Chợ Deli giao.
  const chodeliStorefront = await config.get<unknown>(CHODELI_STOREFRONT_ID_KEY, '');
  const stored = await config.get<unknown>(ZONE_STOREFRONTS_KEY, {});
  const foodIds = stored && typeof stored === 'object' && !Array.isArray(stored) ? (idsOf((stored as Record<string, unknown>).food) ?? []) : [];
  if (typeof chodeliStorefront !== 'string' || chodeliStorefront === '' || foodIds.length !== 1 || foodIds[0] !== chodeliStorefront) return null;
  return { partner: FULFILLMENT_PARTNER_CHODELI, badge: FOOD_PARTNER_BADGE };
}

// Mã phường theo tỉnh: 79 + 5 đến 7 số (hệ cũ, 84_VN7926740), 129 + 2 hoặc 3 số (Pancake 2 cấp kiểm API thật 16/12: 84_VN12911, 84_VN129143); tỉnh khác 7 đến 9 số.
const WARD_CODE = /^84VN(79\d{5,7}|129\d{2,3}|(?!79|129)\d{7,9})$/;

/** "84_VN7926740", "84_vn79_26740", " 84VN7926740 " → "84_VN7926740". Mã không đúng dạng (thiếu số, mã tỉnh trơn "84_VN79", chữ lạ) → null. */
export function normalizeWardCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const squeezed = raw.trim().toUpperCase().replace(/_/g, '');
  return WARD_CODE.test(squeezed) ? `84_VN${squeezed.slice(4)}` : null;
}

/**
 * Danh sách phường loại đủ để hàng rào Chỉ giao TP.HCM có tác dụng: có ÍT NHẤT MỘT mã phường hợp lệ thuộc tỉnh 79 (84_VN79…). Chuỗi rác, tên phường trơn hay mã tỉnh không đủ: tên chỉ là
 * lớp phụ, còn Bình Dương cũ và Bà Rịa-Vũng Tàu cũ chỉ bị chặn chắc chắn nhờ MÃ phường.
 */
export function hasValidExcludedWards(value: unknown): boolean {
  return Array.isArray(value) && value.some((w) => isHcmWardCode(normalizeWardCode(w)) === true);
}

