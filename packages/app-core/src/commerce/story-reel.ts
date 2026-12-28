import { effectiveCatalogBrand } from '@tubutree/shared-types';
import { isReelEligible, REEL_MIN_ITEMS } from './story-reel-eligible';

/**
 * Dải vòng tròn "Story" đầu Trang chủ: mỗi vòng mở khung Reel toàn màn của `ProductStoryShowcase` cho sản phẩm đó.
 * Logic chọn món, kịch bản dự phòng và trạng thái "đã xem" nằm ở đây để Mini App và web vẽ cùng một thứ.
 */

/** Trần và sàn số vòng: dưới sàn thì dải ẩn hẳn (không để tiêu đề trơ), như luật kệ ở `shelves.ts`. Trần 15 = số món chủ lực cần lên Reel; nguồn là kệ Bán chạy nhất (24 món). */
export const REEL_MAX_ITEMS = 15;
export { REEL_MIN_ITEMS };

/**
 * Nhãn chủ lực có ảnh thật, xếp trước trong Reel khi Admin chưa ghim món nào (`isFeatured`). So theo nhãn hiệu lực (`effectiveCatalogBrand`):
 * PROD ghi `products.brand` = "Tubu Tree" cho mọi món, nên nhãn đọc từ tên sản phẩm; chính tả cũ "Sokfram" về "Sokfarm".
 */
export const REEL_HERO_BRANDS: readonly string[] = ['Pineboo', 'Fuwa3e', 'Sokfarm', 'Pơ Lang'];
const HERO_BRAND_SET: ReadonlySet<string> = new Set(REEL_HERO_BRANDS.map((b) => b.toLowerCase()));

/** Khoá sessionStorage nhớ slug đã mở Reel trong phiên: vòng đã xem đổi từ viền xanh sang viền xám. */
export const REEL_SEEN_KEY = 'tubu.reel.seen.v1';

export interface ReelCandidate {
  slug: string;
  name: string;
  thumbnail: string | null;
  inStock: boolean;
  /** Ai giao; thiếu (API cũ) coi là Tubu giao như dải gợi ý bù đơn. Món đối tác không lên dải: chương dự phòng nói "Món Tubu Tree chọn". */
  fulfiller?: { kind?: string } | null;
  /** Admin ghim món (`isFeatured`): đứng đầu Reel. Thiếu (nguồn cũ) coi là không ghim. */
  isFeatured?: boolean;
  /** Nhãn của thẻ để nhận món chủ lực; thiếu thì chỉ còn tên và slug. */
  brand?: string | null;
}

/** 0 = Admin ghim, 1 = nhãn chủ lực, 2 = còn lại. */
function reelRank(c: ReelCandidate): 0 | 1 | 2 {
  if (c.isFeatured === true) return 0;
  return HERO_BRAND_SET.has(effectiveCatalogBrand(c.name, c.slug, c.brand ?? '').toLowerCase()) ? 1 : 2;
}

/**
 * Các món lên dải: Tubu giao, còn hàng, có tên, CÓ ẢNH (`thumbnail` là ảnh đầu của sản phẩm), không trùng slug, tối đa `REEL_MAX_ITEMS`.
 * Thứ tự: món Admin ghim (`isFeatured`), rồi món của nhãn chủ lực (`REEL_HERO_BRANDS`), rồi phần còn lại; trong mỗi nhóm giữ đúng thứ tự nguồn
 * (Bán chạy nhất 30 ngày). Món chưa có ảnh bị bỏ dù là món chủ lực: vòng Story chỉ có ảnh sản phẩm bên trong, ô thay thế (lá) không kể được gì trong một khung Reel.
 * Dưới `REEL_MIN_ITEMS` món thì trả rỗng: dải không hiện.
 */
export function reelItems<T extends ReelCandidate>(cards: readonly T[] | null | undefined, limit: number = REEL_MAX_ITEMS): T[] {
  const seen = new Set<string>();
  const tiers: [T[], T[], T[]] = [[], [], []];
  for (const c of cards ?? []) {
    if (!isReelEligible(c) || seen.has(c.slug)) continue;
    seen.add(c.slug);
    tiers[reelRank(c)].push(c);
  }
  const out = tiers.flat().slice(0, Math.max(0, limit));
  return out.length >= REEL_MIN_ITEMS ? out : [];
}

type SeenStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Slug đã xem trong phiên; storage thiếu hay hỏng thì coi như chưa xem gì (không ném lỗi). */
export function readReelSeen(storage: SeenStorage | null | undefined): Set<string> {
  try {
    const raw = storage?.getItem(REEL_SEEN_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').slice(-64) : []);
  } catch {
    return new Set();
  }
}

/** Ghi nhớ một slug vừa mở, trả bộ mới (bộ cũ không bị sửa). Ghi lỗi (storage đầy, chế độ riêng tư) vẫn trả bộ mới để vòng đổi màu trong phiên. */
export function markReelSeen(storage: SeenStorage | null | undefined, seen: ReadonlySet<string>, slug: string): Set<string> {
  const next = new Set(seen);
  next.add(slug);
  try {
    storage?.setItem(REEL_SEEN_KEY, JSON.stringify([...next].slice(-64)));
  } catch {
    /* không ghi được thì chỉ mất trạng thái "đã xem" khi mở lại app */
  }
  return next;
}

/** Slug của Reel kế (`dir` = 1) hoặc trước (`dir` = -1); null khi hết dải hoặc slug không có trong dải. */
export function reelNeighbor(slugs: readonly string[], slug: string, dir: 1 | -1): string | null {
  const i = slugs.indexOf(slug);
  return i < 0 ? null : (slugs[i + dir] ?? null);
}
