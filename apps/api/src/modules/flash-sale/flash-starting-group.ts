/** Cờ `notify.flash_starting_group_enabled`: tắt (mặc định) = mỗi món khách nhắc một tin như trước; bật = một tin cho mỗi (khách, khung Giờ vàng). */
export const FLASH_STARTING_GROUP_ENABLED_KEY = 'notify.flash_starting_group_enabled';

/**
 * Nội dung tin Giờ vàng đã bắt đầu. Một món: y như tin từng món. Nhiều món: giữ biến `product` (mẫu tin và ZNS không đổi) thành
 * "<món đầu> và N món khác"; `product_slug` là của món đầu để nút trong tin vẫn mở một trang món có thật.
 */
export function flashStartingData(items: ReadonlyArray<{ name: string; slug: string | null | undefined }>): Record<string, string> {
  const first = items[0];
  if (!first) return {};
  const data: Record<string, string> = { product: items.length > 1 ? `${first.name} và ${items.length - 1} món khác` : first.name };
  if (first.slug) data.product_slug = first.slug;
  return data;
}
