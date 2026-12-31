import type { WheelState } from '../api/event-wheel';
import { errorStatus } from '../api/error-status';
import { serverNow } from '../server-clock';
import { onServerClockSync } from '../server-clock-sync';
import { wheelRechecked, wheelRecheckDelay } from './event-wheel';

export const CLOCK_AFTER_MS = 3_000;
const RETRY_MS = 60_000;
const MAX_RETRIES = 5;
const EARLY_MS = 3 * 60_000;
const MAX_EARLY = 3;
/** Rải lượt hỏi nửa đêm để mọi máy đang mở trang không gọi cùng một giây. */
const JITTER_MS = 20_000;

const vnDay = (ms: number) => Math.floor((ms + 25_200_000) / 86_400_000);
const untilMidnight = (ms: number) => 86_400_000 - ((ms + 25_200_000) % 86_400_000);

/** Máy chủ còn ghi "đã làm hôm nay" ngay sau nửa đêm của điện thoại: máy chủ chưa sang ngày. */
const stillYesterday = (st: WheelState) => !!st.me?.groups.some((g) => g.items.some((m) => (m as { doneToday?: boolean }).doneToday));

/** Phần của `document` cần dùng; app-core biên dịch không có kiểu DOM. */
type PageDocument = {
  visibilityState: string;
  addEventListener: (type: string, fn: () => void) => void;
  removeEventListener: (type: string, fn: () => void) => void;
};

export interface WheelClockWatch {
  current: () => WheelState | null;
  load: () => Promise<WheelState>;
  /** Làm mới phiên; false khi không được. */
  refresh: () => Promise<boolean>;
  /** Đang quay hay đang chờ một việc khác: kết quả của việc đó không được bị ghi đè. */
  busy: () => boolean;
  apply: (next: WheelState, fresh: boolean) => void;
  /** Máy chủ trả 404: sự kiện bị tắt hẳn. */
  gone: () => void;
  /** Vừa lấy được dữ liệu của ngày mới. */
  newDay: () => void;
}

/**
 * Giữ màn vòng quay đang mở đúng với máy chủ: hỏi lại khi sự kiện hết giờ, khi qua 00:00 giờ VN (việc mỗi ngày mở lại) và khi màn hiện lại sau
 * khi khoá qua ngày. Trả hàm dừng.
 */
export function watchWheelClock(o: WheelClockWatch): () => void {
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asking = false;
  let seenDay = vnDay(serverNow());
  let retries = 0;
  let early = 0;
  let wait: number | null = null;

  const schedule = () => {
    clearTimeout(timer);
    if (!alive) return;
    const st = o.current();
    const base = st ? wheelRecheckDelay(st.event, serverNow()) : null;
    if (!st || base === null) return;
    let delay = base;
    if (wait !== null) delay = Math.min(wait, base);
    else {
      const midnight = untilMidnight(serverNow()) + 5000;
      const atMidnight = Date.parse(st.event.endsAt) > serverNow() && base === midnight;
      if (atMidnight) delay = base + Math.random() * JITTER_MS;
    }
    timer = setTimeout(() => void ask(), delay);
  };

  const later = (ms: number) => {
    wait = ms;
    schedule();
  };

  const failed = () => {
    const newDayDue = vnDay(serverNow()) !== seenDay;
    if (newDayDue && ++retries > MAX_RETRIES) {
      seenDay = vnDay(serverNow());
      retries = 0;
      wait = null;
      return schedule();
    }
    later(RETRY_MS);
  };

  const fetchFresh = async (hadMe: boolean) => {
    const next = await o.load();
    if (!hadMe || next.me) return next;
    return (await Promise.resolve().then(o.refresh).catch(() => false)) ? o.load() : next;
  };

  const ask = async () => {
    const st = o.current();
    if (!alive || asking || !st) return;
    if (o.busy()) return failed();
    asking = true;
    const day = vnDay(serverNow());
    let next: WheelState;
    try {
      next = await fetchFresh(!!st.me);
    } catch (e) {
      asking = false;
      if (!alive) return;
      if (errorStatus(e) === 404 && !o.busy()) return o.gone();
      return failed();
    }
    asking = false;
    if (!alive) return;
    const cur = o.current();
    if (!cur) return;
    if (o.busy()) return failed();
    const merged = wheelRechecked(cur, next);
    const stale = merged !== next;
    o.apply(merged, !stale);
    if (day === seenDay) {
      wait = null;
      return schedule();
    }
    if (stale) return failed();
    o.newDay();
    retries = 0;
    if (stillYesterday(merged) && early < MAX_EARLY) {
      early++;
      return later(EARLY_MS);
    }
    early = 0;
    seenDay = day;
    wait = null;
    schedule();
  };

  const { document: doc } = globalThis as unknown as { document?: PageDocument };
  const onVisible = () => {
    if (doc?.visibilityState !== 'visible') return;
    if (vnDay(serverNow()) === seenDay) return schedule();
    retries = 0;
    clearTimeout(timer);
    void ask();
  };
  doc?.addEventListener('visibilitychange', onVisible);
  const off = onServerClockSync(() => {
    if (!asking) schedule();
  });
  schedule();

  return () => {
    alive = false;
    clearTimeout(timer);
    off();
    doc?.removeEventListener('visibilitychange', onVisible);
  };
}
