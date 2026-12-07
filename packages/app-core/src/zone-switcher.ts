/**
 * Thanh chuyển khu giữa 3 mảng: Homecare (kho Tubu), Thực phẩm (Giao bởi Chợ Deli), Hoa (Giao bởi La Vie Est Belle - Flower & Gift),
 * kèm "Quà tặng" khi cấu hình có khu đó. Hàm thuần, không đọc mạng: web và Mini App cùng dùng.
 * Mọi cờ tắt thì chỉ còn một mục (Homecare) và hàm trả mảng rỗng: giao diện không vẽ gì, y như trước.
 */
export type ZoneKey = 'main' | 'food' | 'gifts' | 'flower';

export interface ZoneSwitcherConfig {
  zoneCards?: readonly { key: string; slug: string }[];
  /** `zones.flower_enabled`. Chỉ true thật mới mở khu hoa. */
  flowerZoneEnabled?: boolean;
}

export interface ZoneTab {
  key: ZoneKey;
  label: string;
  /** Mã gian hàng (khu food/gifts); main và flower không cần. */
  slug?: string;
}

export const ZONE_TAB_LABEL: Record<ZoneKey, string> = {
  main: 'Homecare',
  food: 'Thực phẩm',
  gifts: 'Quà tặng',
  flower: 'Hoa',
};

/** Một dòng gợi ý đi tiếp, tối đa một cho mỗi khu (không nhồi nút). */
const CROSS_SELL_TEXT: Record<ZoneKey, string> = {
  main: 'Cần thêm đồ ăn cho gia đình?',
  food: 'Thêm một bó hoa tặng kèm?',
  gifts: 'Chọn thêm hoa tươi?',
  flower: 'Mua thêm đồ dùng Homecare?',
};

const ORDER: readonly ZoneKey[] = ['main', 'food', 'gifts', 'flower'];
const CROSS_SELL_NEXT: Record<ZoneKey, readonly ZoneKey[]> = {
  main: ['food', 'flower', 'gifts'],
  food: ['flower', 'gifts', 'main'],
  gifts: ['flower', 'food', 'main'],
  flower: ['main', 'food', 'gifts'],
};

/**
 * Các tab khu khả dụng. `includeFlower: false` cho nơi chưa đặt hoa được (Mini App chưa có ô lời chúc/khung giờ ở thanh toán).
 * Dưới 2 khu thì trả [] (không có gì để chuyển).
 */
export function zoneTabsOf(config: ZoneSwitcherConfig | undefined, opts: { includeFlower?: boolean } = {}): ZoneTab[] {
  const tabs: ZoneTab[] = [{ key: 'main', label: ZONE_TAB_LABEL.main }];
  for (const c of config?.zoneCards ?? []) {
    const key = c.key === 'food' || c.key === 'gifts' ? c.key : null;
    if (key && typeof c.slug === 'string' && c.slug !== '' && !tabs.some((t) => t.key === key)) tabs.push({ key, label: ZONE_TAB_LABEL[key], slug: c.slug });
  }
  if (opts.includeFlower !== false && config?.flowerZoneEnabled === true) tabs.push({ key: 'flower', label: ZONE_TAB_LABEL.flower });
  if (tabs.length < 2) return [];
  return tabs.sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
}

/** Gợi ý đi tiếp từ khu `current` sang khu khả dụng đầu tiên theo thứ tự ưu tiên; không có thì null. */
export function zoneCrossSellOf(tabs: readonly ZoneTab[], current: ZoneKey): { tab: ZoneTab; text: string } | null {
  for (const k of CROSS_SELL_NEXT[current]) {
    const tab = tabs.find((t) => t.key === k);
    if (tab) return { tab, text: CROSS_SELL_TEXT[current] };
  }
  return null;
}

/** Khu của một gian hàng (theo slug) trong cấu hình; không thuộc khu nào thì 'main'. */
export function zoneOfSlug(config: ZoneSwitcherConfig | undefined, slug: string, flowerSlug?: string): ZoneKey {
  if (flowerSlug && slug === flowerSlug && config?.flowerZoneEnabled === true) return 'flower';
  const hit = config?.zoneCards?.find((c) => c.slug === slug);
  return hit?.key === 'food' || hit?.key === 'gifts' ? hit.key : 'main';
}
