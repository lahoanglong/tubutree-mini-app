import type { ReelCandidate } from './story-reel';
import { hasStorySlug } from './story-slugs';

/** Sàn số vòng Story (dưới sàn thì dải ẩn). Nằm ở tệp nhẹ này để entry Mini đọc mà không kéo `story-reel` (và `shop-copy`) vào. */
export const REEL_MIN_ITEMS = 3;

/** Món đủ điều kiện lên dải: có câu chuyện đủ 5 phần, Tubu giao, còn hàng, có tên, có ảnh. Trùng slug do người gọi loại. */
export const isReelEligible = (c: ReelCandidate): boolean =>
  !!(c.slug && c.name.trim() && c.thumbnail?.trim() && c.inStock !== false && (c.fulfiller?.kind ?? 'TUBU') === 'TUBU' && hasStorySlug(c.slug));

/** Số món (không trùng slug) đủ điều kiện, đúng luật lọc của `reelItems`. */
export const countReelEligible = (cards: readonly ReelCandidate[] | null | undefined): number =>
  new Set((cards ?? []).filter(isReelEligible).map((c) => c.slug)).size;
