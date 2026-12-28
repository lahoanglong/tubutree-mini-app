import { SECTION_BUDGET } from '../commerce/collection-view';
import { QUICK_REORDER_MAX } from '../commerce/quick-reorder';
import { SUGGEST_HOME_CAP } from '../home-suggest';
import { uniqueById } from '../unique-by-id';

/**
 * Sổ đăng ký kệ hàng: mỗi khối hàng ở mọi màn khai một dòng (ý định, bố cục, trần/sàn số món, hạng chống trùng, lối "Xem tất cả").
 * Màn mới thêm kệ thì khai ở đây; `shelves.spec.ts` chặn kệ thiếu ngân sách, lối xem tất cả không có route, hai kệ cùng ý định.
 */
export type ShelfScreen = 'home' | 'browse' | 'pdp' | 'shop' | 'offers' | 'flash' | 'guide';

export interface ShelfSpec {
  /** `<màn>.<tên>`: `flash` và `bestSellers` có ở hai màn mà `shelf(id)` chỉ nhận id, nên id mang tiền tố màn. */
  id: string;
  screen: ShelfScreen;
  intent: string;
  layout: 'rail' | 'grid' | 'line' | 'feed';
  maxItems: number;
  /** Dưới số này kệ ẩn hẳn (không để tiêu đề trơ). */
  minItems: number;
  /** Thứ tự chống trùng, nhỏ thắng; null = không tham gia chống trùng. */
  dedupeRank: number | null;
  seeAllRoute: string | null;
}

// dedupeRank: flash 1 > purchased 2 > combos 3 > bestSellers 4 > (5 để dành cho kệ "Mới về", chưa có) > suggest/related 6.
export const SHELVES: readonly ShelfSpec[] = [
  { id: 'home.flash', screen: 'home', intent: 'deal có hạn', layout: 'rail', maxItems: 8, minItems: 3, dedupeRank: 1, seeAllRoute: '/flash-sale' },
  // Dải "Mua lại món quen" (QuickReorderStrip): kệ ngang tối đa 8 thẻ thêm một chạm (đơn đã giao trong 90 ngày). Một món thì trang vẫn vẽ dòng Mua lại cũ, nên sàn vẫn là 1 (để món đó còn chiếm chỗ chống trùng).
  { id: 'home.purchased', screen: 'home', intent: 'mua lại', layout: 'rail', maxItems: QUICK_REORDER_MAX, minItems: 1, dedupeRank: 2, seeAllRoute: '/orders' },
  // "Xem tất cả" của Combo tiết kiệm mở trang Bộ quà tặng (đủ 8 combo); Trang chủ web chưa đọc lối này (khối Trang chủ web giữ nguyên HTML).
  { id: 'home.combos', screen: 'home', intent: 'mua nhiều tiết kiệm', layout: 'rail', maxItems: 4, minItems: 2, dedupeRank: 3, seeAllRoute: '/gift-combos' },
  { id: 'home.bestSellers', screen: 'home', intent: 'xã hội chứng thực', layout: 'rail', maxItems: 8, minItems: 3, dedupeRank: 4, seeAllRoute: '/best-sellers' },
  // Kệ can 10L và Refill, ngay dưới kệ thương hiệu đầu (web) hay Bán chạy nhất (Mini). Món và thứ tự do API quyết; `minItems` đếm món còn hàng.
  { id: 'home.refill', screen: 'home', intent: 'mua can lớn để châm lại', layout: 'rail', maxItems: 6, minItems: 4, dedupeRank: null, seeAllRoute: '/browse' },
  // Lưới Gợi ý cuối Trang chủ: trần cứng `SUGGEST_HOME_CAP` (không cuộn vô tận), hết thì nút "Khám phá tất cả" sang /browse.
  { id: 'home.suggest', screen: 'home', intent: 'khám phá', layout: 'feed', maxItems: SUGGEST_HOME_CAP, minItems: 4, dedupeRank: 6, seeAllRoute: '/browse' },

  { id: 'browse.recent', screen: 'browse', intent: 'quay lại món đã xem', layout: 'rail', maxItems: 10, minItems: 1, dedupeRank: null, seeAllRoute: null },
  { id: 'browse.bestSellers', screen: 'browse', intent: 'xã hội chứng thực', layout: 'rail', maxItems: 10, minItems: 3, dedupeRank: 4, seeAllRoute: '/best-sellers' },
  // Kệ liên khu trên lưới kết quả tìm (browse/discover.ts): mỗi khu một kệ (Hoa, Thực phẩm, Hộp quà xanh), tối đa 3 kệ; "Xem tất cả" theo khu nên seeAllRoute để trống.
  { id: 'browse.discover', screen: 'browse', intent: 'đúng nhu cầu, đúng khu', layout: 'rail', maxItems: 6, minItems: 1, dedupeRank: null, seeAllRoute: null },

  { id: 'pdp.combos', screen: 'pdp', intent: 'mua nhiều tiết kiệm', layout: 'rail', maxItems: 2, minItems: 1, dedupeRank: null, seeAllRoute: null },
  { id: 'pdp.addons', screen: 'pdp', intent: 'mua kèm', layout: 'line', maxItems: 3, minItems: 1, dedupeRank: null, seeAllRoute: null },
  // "Thường được mua cùng" (FrequentlyBoughtTogether): món đang xem + tối đa 3 món bổ trợ tick chọn; các món này chiếm chỗ của dải "Khách thường mua cùng" bên dưới (`pdpShelves`).
  { id: 'pdp.frequentlyBought', screen: 'pdp', intent: 'chọn mua cả bộ gợi ý', layout: 'line', maxItems: 2, minItems: 1, dedupeRank: null, seeAllRoute: null },
  { id: 'pdp.boughtTogether', screen: 'pdp', intent: 'khách thường mua cùng', layout: 'rail', maxItems: 6, minItems: 3, dedupeRank: 4, seeAllRoute: null },
  // Món cùng nhóm còn hàng khi phân loại đang chọn đã hết (chỉ web, cờ catalog.restock_guest_enabled).
  { id: 'pdp.restockAlternatives', screen: 'pdp', intent: 'món thay khi hết hàng', layout: 'rail', maxItems: 3, minItems: 1, dedupeRank: null, seeAllRoute: null },
  { id: 'pdp.related', screen: 'pdp', intent: 'khám phá', layout: 'feed', maxItems: 20, minItems: 4, dedupeRank: 6, seeAllRoute: null },

  // Bố cục thật của khối shop theo `layout` của bộ sưu tập (`collectionView`); sàn 1 vì chủ shop tự chọn món, không ẩn khối ít món.
  { id: 'shop.section', screen: 'shop', intent: 'bộ sưu tập của shop', layout: 'rail', maxItems: SECTION_BUDGET.rail, minItems: 1, dedupeRank: null, seeAllRoute: null },

  // Khối "Mua chính hãng tại Tubu Tree" cuối bài Cẩm nang (chỉ web): đúng các món admin gắn vào bài, theo thứ tự admin chọn; không tham gia chống trùng.
  { id: 'guide.products', screen: 'guide', intent: 'món nêu trong bài', layout: 'grid', maxItems: 4, minItems: 1, dedupeRank: null, seeAllRoute: null },

  { id: 'offers.flash', screen: 'offers', intent: 'deal có hạn', layout: 'rail', maxItems: 4, minItems: 1, dedupeRank: 1, seeAllRoute: '/flash-sale' },
];

const BY_ID = new Map(SHELVES.map((s) => [s.id, s]));

export function shelf(id: string): ShelfSpec {
  const spec = BY_ID.get(id);
  if (!spec) throw new Error(`shelves: không có kệ "${id}"`);
  return spec;
}

/** Mọi khoá mà một phần tử chiếm: id của nó và các khoá phụ (slug các món của một combo). */
const keysOf = (x: { id: string; also?: readonly string[] }): string[] => [x.id, ...(x.also ?? [])];

/**
 * Chống trùng món giữa các kệ trên một màn. Kệ hạng cao (số nhỏ) chiếm món trước, bất kể thứ tự trong mảng đầu vào; kệ sau bỏ món đã bị
 * chiếm và món lặp trong chính nó, rồi cắt `maxItems`. Kệ còn dưới `minItems` trả [] và KHÔNG chiếm món: kệ đã ẩn mà vẫn giữ món
 * thì khách không thấy món đó ở đâu cả. Kệ không có hạng chỉ bị cắt. Kết quả giữ thứ tự đầu vào; id lạ ném lỗi.
 * Phần tử có `also` (combo) là một đơn vị nguyên chiếm cả `id` lẫn `also`, nhưng chỉ chiếm xuống dưới: kệ hạng cao không loại combo vì món trùng, vì
 * Mua lại về sau cùng `/home/me` nên loại theo nó thì kệ combo hiện rồi biến mất (bộ thiếu món lại là một ưu đãi khác, không cắt bớt món);
 * trùng với Giờ vàng đã được máy chủ lọc khi chọn combo. Trùng trong chính một kệ vẫn chỉ xét theo `id`.
 */
export function applyShelfDedupe<T extends { id: string; also?: readonly string[] }>(shelves: { id: string; items: T[] }[]): { id: string; items: T[] }[] {
  const specs = shelves.map((s) => shelf(s.id));
  const claimOrder = specs
    .map((spec, i) => ({ rank: spec.dedupeRank, i }))
    .sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER) || a.i - b.i);

  const claimed = new Set<string>();
  const out: { id: string; items: T[] }[] = new Array(shelves.length);
  for (const { rank, i } of claimOrder) {
    const spec = specs[i]!;
    const fresh = uniqueById(shelves[i]!.items).filter((x) => rank === null || !claimed.has(x.id));
    const kept = fresh.slice(0, spec.maxItems);
    const shown = kept.length < spec.minItems ? [] : kept;
    if (rank !== null) for (const x of shown) for (const k of keysOf(x)) claimed.add(k);
    out[i] = { id: shelves[i]!.id, items: shown };
  }
  return out;
}
