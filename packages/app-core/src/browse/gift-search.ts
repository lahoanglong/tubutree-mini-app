import { isGiftQuery } from '@tubutree/shared-types';
import { fillCopy } from '../shop-copy';
import type { DiscoverPlatform } from './discover';

/** Lối tới bộ quà ở đầu kết quả tìm; null khi từ khoá không phải tìm quà. `tetOpen`: trang `/tet` đang mở (chỉ web có trang này). */
export function giftSearchLink(q: string, platform: DiscoverPlatform, tetOpen: boolean): { href: string; label: string } | null {
  if (!isGiftQuery(q)) return null;
  if (platform === 'miniapp') return { href: '/gift-combos', label: fillCopy('search.giftSets') };
  return tetOpen ? { href: '/tet', label: fillCopy('search.tetGifts') } : { href: '/bo-qua-tang', label: fillCopy('search.giftSets') };
}
