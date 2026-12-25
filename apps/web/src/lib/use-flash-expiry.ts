'use client';

import { useEffect, useRef, useState } from 'react';
import { serverNow } from '@tubutree/app-core/server-clock';

/** setTimeout lớn hơn 2^31-1 ms chạy ngay; Giờ vàng không dài cỡ đó nhưng hạn lạ không được làm vòng lặp. */
const MAX_DELAY = 2_147_483_647;

/**
 * Vẽ lại thẻ đúng mốc `endAt` của suất Giờ vàng đang áp, để thẻ bỏ giá Giờ vàng khi khách còn đang xem thay vì chờ lần tải lại danh sách
 * (kho Giờ vàng làm mới mỗi phút). Không hạn, hạn đã qua hoặc không đọc được thì không hẹn gì. Tính theo giờ máy chủ như `cardPricing`.
 * Trả số mốc đã qua, để `useMemo` lọc theo giờ biết mà tính lại.
 */
export function useFlashExpiry(endAt: string | undefined): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!endAt) return;
    const wait = Date.parse(endAt) - serverNow();
    if (!Number.isFinite(wait) || wait <= 0) return;
    // +50ms: đúng mốc thì `end > now` còn sai, vẽ lại phải rơi vào SAU mốc.
    const id = setTimeout(() => setTick((n) => n + 1), Math.min(wait + 50, MAX_DELAY));
    return () => clearTimeout(id);
  }, [endAt]);
  return tick;
}

/** Như `useFlashExpiry` cho cả danh sách đợt đang chạy: vẽ lại đúng mốc kết thúc SỚM NHẤT; đợt đó hết thì danh sách còn lại hẹn mốc kế. */
export function useFlashListExpiry(list: readonly { endAt?: string }[]): number {
  const now = serverNow();
  let soonest: string | undefined;
  let soonestMs = Infinity;
  for (const f of list) {
    const ms = f.endAt ? Date.parse(f.endAt) : NaN;
    // Bỏ suất đã quá hạn: kho Giờ vàng chỉ làm mới sau 5 đến 60 giây nên suất vừa hết còn nằm trong danh sách, và mốc đã qua che mất mốc của suất sau nó.
    if (Number.isFinite(ms) && ms > now && ms < soonestMs) {
      soonestMs = ms;
      soonest = f.endAt;
    }
  }
  return useFlashExpiry(soonest);
}

/** Gọi `onEnd` mỗi khi một mốc kết thúc trong `list` vừa qua lúc màn đang mở (trang thanh toán lấy lại báo giá). Mốc đã qua từ trước thì không gọi. */
export function useOnFlashEnd(list: readonly { endAt?: string }[], onEnd: () => void): void {
  const tick = useFlashListExpiry(list);
  const seen = useRef(tick);
  const latest = useRef(onEnd);
  useEffect(() => {
    latest.current = onEnd;
  });
  useEffect(() => {
    if (seen.current === tick) return;
    seen.current = tick;
    latest.current();
  }, [tick]);
}
