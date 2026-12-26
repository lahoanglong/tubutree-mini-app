/**
 * Config keys of the periodic partner catalog sync (Chợ Deli B2C catalog and La Vie Est Belle -> their Tubu storefronts).
 * Constants only, no service import: SystemConfigService reads the rule tables from here (same pattern as chodeli-flags.ts).
 */
export const PARTNER_SYNC_ENABLED_KEY = 'catalog.partner_sync.enabled';
/** Tắt (mặc định): bộ đồng bộ chỉ khớp giá món đã có. Bật: thêm cả tồn, món mới, ẩn món vắng, hiện lại và nhận SKU cũ. */
export const PARTNER_SYNC_FULL_KEY = 'catalog.partner_sync.full_enabled';
/** Tồn đặt cho món đối tác đang có hàng. Hai nguồn không có số tồn thật (Chợ Deli nhập hằng ngày, web LVEB chỉ báo còn/hết). */
export const PARTNER_SYNC_STOCK_KEY = 'catalog.partner_sync.stock_level';

export const PARTNER_SYNC_STOCK_FALLBACK = 50;
export const PARTNER_SYNC_STOCK_MAX = 10_000;

export const PARTNER_SYNC_CONFIG_RANGES: Record<string, { min: number; max: number; note: string; integer?: true }> = {
  [PARTNER_SYNC_STOCK_KEY]: { min: 1, max: PARTNER_SYNC_STOCK_MAX, note: 'tồn đặt lại cho món đối tác còn hàng sau mỗi lượt đồng bộ', integer: true },
};

export const PARTNER_SYNC_JSON_RULES: Record<string, (value: unknown) => string | null> = {
  [PARTNER_SYNC_ENABLED_KEY]: (value) => (typeof value === 'boolean' ? null : 'phải là true hoặc false'),
  [PARTNER_SYNC_FULL_KEY]: (value) => (typeof value === 'boolean' ? null : 'phải là true hoặc false'),
};

/** Chỉ đúng boolean `true` là bật: chuỗi "true" gõ tay vẫn là tắt (cùng luật với các cờ đồng bộ khác). */
export const partnerSyncOn = (value: unknown): boolean => value === true;

export function partnerStockLevel(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= PARTNER_SYNC_STOCK_MAX ? value : PARTNER_SYNC_STOCK_FALLBACK;
}
