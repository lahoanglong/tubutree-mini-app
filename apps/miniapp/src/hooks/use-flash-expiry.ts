import { useEffect, useRef, useState } from 'react';
import { serverNow } from '../utils/server-clock';

/** setTimeout lớn hơn 2^31-1 ms chạy ngay; Giờ vàng không dài cỡ đó nhưng hạn lạ không được làm vòng lặp. */
const MAX_DELAY = 2_147_483_647;

/**
 * Vẽ lại thẻ đúng mốc `endAt` của suất Giờ vàng đang áp, để thẻ bỏ giá Giờ vàng khi khách còn đang xem thay vì chờ lần tải lại danh sách
 * (poll 60 giây). Không hạn, hạn đã qua hoặc không đọc được thì không hẹn gì. Tính theo giờ máy chủ như `cardPricing`.
 */
export function useFlashExpiry(endAt: string | undefined): void {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!endAt) return;
    const wait = Date.parse(endAt) - serverNow();
    if (!Number.isFinite(wait) || wait <= 0) return;
    // +50ms: đúng mốc thì `end > now` còn sai, vẽ lại phải rơi vào SAU mốc.
    const id = setTimeout(() => setTick((n) => n + 1), Math.min(wait + 50, MAX_DELAY));
    return () => clearTimeout(id);
    // `tick`: giờ máy chủ được chỉnh lùi trong lúc chờ thì lần hẹn này rơi trước mốc, phải hẹn lại.
  }, [endAt, tick]);
}

/**
 * Như `useFlashExpiry` cho cả danh sách suất (trang Yêu thích đếm "Đang giảm" theo Giờ vàng): vẽ lại đúng mốc kết thúc SỚM NHẤT còn ở phía trước. Danh sách
 * từ truy vấn có thể còn suất đã quá hạn, nên bỏ qua chúng; suất đó hết thì vẽ lại tính mốc kế. Trả mốc đang chờ: mốc vừa qua thì giá trị đổi ngay ở lần vẽ
 * kế, kể cả khi màn vẽ lại trước hẹn giờ, nên `useMemo` lọc theo giờ dựa vào nó để tính lại.
 */
export function useFlashListExpiry(list: readonly { endAt?: string }[]): string | undefined {
  const now = serverNow();
  let soonest: string | undefined;
  let soonestMs = Infinity;
  for (const f of list) {
    const ms = f.endAt ? Date.parse(f.endAt) : NaN;
    if (Number.isFinite(ms) && ms > now && ms < soonestMs) {
      soonestMs = ms;
      soonest = f.endAt;
    }
  }
  useFlashExpiry(soonest);
  return soonest;
}

const ASK_AGAIN_MS = 5_000;
const MAX_ASKS = 12;

/**
 * Gọi `onEnd` mỗi khi một mốc kết thúc trong `list` vừa qua lúc màn đang mở (trang thanh toán lấy lại báo giá). Mốc đã qua từ trước thì không gọi.
 * Điện thoại chạy nhanh hơn máy chủ thì lần hỏi đầu còn ra giá cũ: suất quá giờ còn nằm trong `list` thì gọi lại mỗi 5 giây, tối đa một phút; suất rời
 * `list` sau những lần gọi lại đó thì gọi thêm một lần, vì báo giá gần nhất có thể vẫn là giá cũ.
 */
export function useOnFlashEnd(list: readonly { endAt?: string }[], onEnd: () => void): void {
  const next = useFlashListExpiry(list);
  const now = serverNow();
  const overdue = list.some((f) => !!f.endAt && Date.parse(f.endAt) <= now);
  const waiting = useRef(next);
  const asks = useRef(0);
  const [asked, setAsked] = useState(0);
  const latest = useRef(onEnd);
  useEffect(() => {
    latest.current = onEnd;
  });
  useEffect(() => {
    const was = waiting.current;
    waiting.current = next;
    if (!was || was === next || Date.parse(was) > serverNow()) return;
    asks.current = 1;
    latest.current();
    setAsked((n) => n + 1);
  }, [next]);
  useEffect(() => {
    if (asks.current === 0) return;
    if (!overdue || asks.current > MAX_ASKS) {
      const late = !overdue && asks.current > 1;
      asks.current = 0;
      if (late) latest.current();
      return;
    }
    const id = setTimeout(() => {
      asks.current += 1;
      latest.current();
      setAsked((n) => n + 1);
    }, ASK_AGAIN_MS);
    return () => clearTimeout(id);
  }, [overdue, asked]);
}
