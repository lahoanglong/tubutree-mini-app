import { useEffect, useState, useSyncExternalStore } from 'react';
import { isUnpicked, markUnpicked, pruneUnpicked, readUnpicked, subscribeUnpicked, type Unpicked } from '@tubutree/app-core/commerce/cart-unpicked';

const NONE: Unpicked = {};

/** Máy chủ dựng và lượt hydrate đầu không có bộ nhớ máy. */
export const useUnpicked = (): Unpicked => useSyncExternalStore(subscribeUnpicked, readUnpicked, () => NONE);

/**
 * Tập dòng ĐÃ BỎ CHỌN ở giỏ tài khoản. Khách bấm bỏ thì nhớ trên máy; `setAside` (nút bỏ món hết hàng) chỉ giữ trong lượt mở giỏ này,
 * để hàng về lại thì món được chọn như cũ.
 */
export function useDeselected(items: readonly { id: string; quantity: number }[]) {
  const map = useUnpicked();
  const [aside, setAsideIds] = useState<ReadonlySet<string>>(() => new Set());
  const deselected = new Set(items.filter((it) => aside.has(it.id) || isUnpicked(map, it.id, it.quantity)).map((it) => it.id));
  useEffect(() => pruneUnpicked(items.map((it) => ({ token: it.id, quantity: it.quantity }))), [items]);

  const setDeselected = (update: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    const next = typeof update === 'function' ? update(new Set(deselected)) : update;
    for (const it of items) {
      if (next.has(it.id) !== deselected.has(it.id)) markUnpicked(it.id, next.has(it.id) ? it.quantity : null);
    }
    setAsideIds((prev) => new Set([...prev].filter((id) => next.has(id))));
  };
  const setAside = (ids: readonly string[]) => setAsideIds((prev) => new Set([...prev, ...ids]));
  /** Khách đổi số lượng ngay tại giỏ: dòng đang bỏ chọn vẫn bỏ. */
  const keepUnpicked = (id: string, quantity: number) => {
    const line = items.find((it) => it.id === id);
    // Máy chủ chưa nhận (hay từ chối) số mới thì giỏ còn số cũ: ghi số lớn hơn để món không tự chọn lại rồi bị tính tiền.
    if (line && isUnpicked(map, id, line.quantity)) markUnpicked(id, Math.max(line.quantity, quantity));
  };
  return { deselected, setDeselected, setAside, keepUnpicked };
}
