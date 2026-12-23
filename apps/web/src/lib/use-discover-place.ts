import { useEffect, useState } from 'react';
import { DISCOVER_HOLD_MS, discoverPlacement, type DiscoverPlacement } from '@tubutree/app-core/browse/discover';

/**
 * Chỗ đứng của kệ liên khu so với lưới (`discoverPlacement`), kèm hạn chờ. null khi lưới đã có hàng nghĩa là còn chờ kệ: trang giữ khung chờ.
 * Cùng tên và cách dùng với bản Mini App.
 */
export function useDiscoverPlace(s: { key: string; gridReady: boolean; railsPending: boolean; hasRails: boolean }): 'top' | 'bottom' | null {
  const [timedOutKey, setTimedOutKey] = useState<string | null>(null);
  const [placed, setPlaced] = useState<DiscoverPlacement | null>(null);
  const waiting = s.gridReady && s.railsPending;
  const { key } = s;
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setTimeout(() => setTimedOutKey(key), DISCOVER_HOLD_MS);
    return () => clearTimeout(t);
  }, [waiting, key]);
  const next = discoverPlacement(placed, { ...s, timedOut: timedOutKey === key });
  if (next !== placed) setPlaced(next);
  return next?.place ?? null;
}
