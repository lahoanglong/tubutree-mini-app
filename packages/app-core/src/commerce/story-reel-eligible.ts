import type { ReelCandidate } from './story-reel';

/** Sàn số vòng Story (dưới sàn thì dải ẩn). Nằm ở tệp nhẹ này để entry Mini đọc mà không kéo `story-reel` (và `shop-copy`) vào. */
export const REEL_MIN_ITEMS = 3;

/** Món đủ điều kiện lên dải: Tubu giao, còn hàng, có tên, có ảnh. Trùng slug do người gọi loại. */
export function isReelEligible(c: ReelCandidate): boolean {
  return Boolean(c.slug) && c.name.trim() !== '' && Boolean(c.thumbnail?.trim()) && c.inStock !== false && (c.fulfiller?.kind ?? 'TUBU') === 'TUBU';
}

/** Số món (không trùng slug) đủ điều kiện, đúng luật lọc của `reelItems`. */
export function countReelEligible(cards: readonly ReelCandidate[] | null | undefined): number {
  const seen = new Set<string>();
  for (const c of cards ?? []) if (isReelEligible(c)) seen.add(c.slug);
  return seen.size;
}
