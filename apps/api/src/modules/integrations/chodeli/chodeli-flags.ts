/**
 * Config keys of the Chodeli -> Tubu food sync (TB-81). Constants only, no service import: SystemConfigService reads the rule tables
 * from here, and importing it back would be a cycle (same pattern as mss-flag-keys.ts).
 */
export const FOOD_SYNC_ENABLED_KEY = 'food.sync.enabled';
/** Lịch 19:40 tự chạy: cờ riêng, mặc định TẮT. `food.sync.enabled` từng chỉ mở lệnh chạy tay, nên bật nó không được tự kéo lịch theo. */
export const FOOD_SYNC_SCHEDULE_KEY = 'food.sync.schedule_enabled';
/** Đồng bộ hàng Mua hộ (đặt trước) từ danh mục B2C của ERP: cờ riêng, mặc định TẮT, cần thêm `food.sync.enabled`. Đơn có món Mua hộ chưa gửi được sang ERP (hợp đồng v2.0), KAM đặt tay. */
export const FOOD_MUAHO_ENABLED_KEY = 'food.muaho.enabled';
export const CHODELI_STOREFRONT_ID_KEY = 'food.chodeli_storefront_id';
export const CHODELI_DEFAULT_STOCK_KEY = 'food.chodeli.default_stock';

/** Stock a new Chodeli product starts with. Chodeli's menu has no stock, and 0 reads as sold out: the owner raises it on purpose. */
export const CHODELI_DEFAULT_STOCK_FALLBACK = 0;
export const CHODELI_DEFAULT_STOCK_MAX = 10_000;

export const CHODELI_CONFIG_RANGES: Record<string, { min: number; max: number; note: string; integer?: true }> = {
  [CHODELI_DEFAULT_STOCK_KEY]: { min: 0, max: CHODELI_DEFAULT_STOCK_MAX, note: 'tồn ban đầu của mỗi sản phẩm Chodeli mới (0 = chưa bán được)', integer: true },
};

/** Storefront ids are cuids; the rule only rejects what could never be an id. Empty string means "not set": the sync then stops. */
export const CHODELI_JSON_RULES: Record<string, (value: unknown) => string | null> = {
  [FOOD_SYNC_ENABLED_KEY]: (value) =>
    typeof value === 'boolean' ? null : 'phải là true hoặc false',
  [FOOD_SYNC_SCHEDULE_KEY]: (value) =>
    typeof value === 'boolean' ? null : 'phải là true hoặc false',
  [FOOD_MUAHO_ENABLED_KEY]: (value) =>
    typeof value === 'boolean' ? null : 'phải là true hoặc false',
  [CHODELI_STOREFRONT_ID_KEY]: (value) =>
    typeof value === 'string' && value.length <= 64 && /^[A-Za-z0-9_-]*$/.test(value) ? null : 'phải là mã gian hàng (chữ, số, gạch), tối đa 64 ký tự, hoặc để trống',
};

/** Same reading rule as MssFlags: only the boolean `true` turns it on, so a typed "true" string stays off. */
export const isOn = (value: unknown): boolean => value === true;

export function stockOf(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= CHODELI_DEFAULT_STOCK_MAX ? value : CHODELI_DEFAULT_STOCK_FALLBACK;
}
