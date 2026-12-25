import type { HttpClient } from '../http';
import { GIFT_AI_BUDGETS, giftAiComboViews, type GiftAiBudget, type GiftAiComboItemDTO, type GiftAiComboView, type GiftAiRecipient } from './gift-ai-combo';

/** Bộ quà Tết của trang `/tet`: máy chủ lắp sẵn từ hàng đang bán, giá thẻ thật. Chỉ web nạp mô-đun này (Mini App không có trang `/tet`). */

export interface TetGiftSetDTO {
  id: string;
  recipient: GiftAiRecipient;
  budget: GiftAiBudget;
  items: GiftAiComboItemDTO[];
  /** Tổng giá lẻ (giá x số lượng). */
  total: number;
}

export interface TetGiftSets {
  enabled: boolean;
  sets: TetGiftSetDTO[];
}

// wave-preflight-ignore mock-api-fallback: chỉ trang web /tet gọi, trang này là 404 khi cờ tắt; spec của trang tự mock
export const fetchTetGiftSets = (http: HttpClient) => http.get<TetGiftSets>('/bundles/tet-gift-sets', { anonymous: true });

export const tetGiftSetsQuery = (http: HttpClient) => ({
  queryKey: ['bundles', 'tet-gift-sets'] as const,
  queryFn: () => fetchTetGiftSets(http),
  staleTime: 60_000,
});

export interface TetGiftGroup {
  budget: GiftAiBudget;
  sets: GiftAiComboView[];
}

/** Các bộ theo mức tiền từ thấp lên cao, lọc theo người nhận (`null` = mọi người). Mức không còn bộ nào thì bỏ cả nhóm. */
export function tetGiftGroups(reply: TetGiftSets | null | undefined, recipient: GiftAiRecipient | null, now: number, titleOf: (r: GiftAiRecipient) => string): TetGiftGroup[] {
  if (!reply?.enabled) return [];
  return GIFT_AI_BUDGETS.flatMap((budget) => {
    const combos = reply.sets
      .filter((s) => s.budget === budget && (recipient === null || s.recipient === recipient))
      .map((s) => ({ id: s.id, title: titleOf(s.recipient), reason: null, items: s.items, total: s.total, coupon: null }));
    const sets = giftAiComboViews({ combos, source: 'pick' }, now);
    return sets.length > 0 ? [{ budget, sets }] : [];
  });
}

/** Món của mọi bộ, mỗi slug một lần: danh sách `ItemList` của JSON-LD trỏ tới trang sản phẩm thật. */
export function tetGiftProducts(reply: TetGiftSets | null | undefined): { slug: string; name: string }[] {
  if (!reply?.enabled) return [];
  const bySlug = new Map(reply.sets.flatMap((s) => s.items.map((it) => [it.product.slug, it.product.name] as const)));
  return [...bySlug].map(([slug, name]) => ({ slug, name }));
}
