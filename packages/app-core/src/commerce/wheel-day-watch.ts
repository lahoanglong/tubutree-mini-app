import type { WheelState } from '../api/event-wheel';
import { errorStatus } from '../api/error-status';
import { serverNow } from '../server-clock';
import { onServerClockSync, serverClockMeasured } from '../server-clock-sync';
import { wheelRechecked, wheelRecheckDelay } from './event-wheel';

export const CLOCK_AFTER_MS = 3_000;
const RETRY_MS = 60_000;
const MAX_RETRIES = 5;
const EARLY_MS = 3 * 60_000;
const MAX_EARLY = 3;
/** Màn vừa đổi trong lúc chờ trả lời: trả lời đó cũ, hỏi lại ngay sau đó. */
const STALE_MS = 2_000;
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
  // Lưu giờ điện thoại rồi mới quy ra ngày: đo giờ máy chủ xong thì ngày của dữ liệu đang hiện tự đúng theo.
  let seenAt = Date.now();
  const seenDay = () => vnDay(seenAt + serverNow() - Date.now());
  let gaveUpDay: number | null = null;
  let retries = 0;
  let early = 0;
  let wait: number | null = null;

  const newDayDue = () => {
    const day = vnDay(serverNow());
    return day !== seenDay() && day !== gaveUpDay;
  };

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
      const running = Date.parse(st.event.endsAt) > serverNow();
      // Đo giờ xong mới biết đã qua ngày: hỏi ngay, không chờ nửa đêm sau.
      if (running && newDayDue()) delay = Math.min(base, Math.random() * JITTER_MS);
      else if (running && base === midnight) delay = base + Math.random() * JITTER_MS;
    }
    timer = setTimeout(() => void ask(), delay);
  };

  const later = (ms: number) => {
    wait = ms;
    schedule();
  };

  const failed = () => {
    if (newDayDue() && ++retries > MAX_RETRIES) {
      gaveUpDay = vnDay(serverNow());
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
    const askedAt = Date.now();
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
    if (cur !== st) return later(STALE_MS);
    const merged = wheelRechecked(cur, next);
    const stale = merged !== next;
    o.apply(merged, !stale);
    if (day === seenDay()) {
      wait = null;
      return schedule();
    }
    if (stale) return failed();
    o.newDay();
    retries = 0;
    // Chưa đo được giờ thì "đã làm hôm nay" là dấu hiệu duy nhất cho biết máy chủ chưa sang ngày.
    if (!serverClockMeasured() && stillYesterday(merged) && early < MAX_EARLY) {
      early++;
      return later(EARLY_MS);
    }
    early = 0;
    seenAt = askedAt;
    wait = null;
    schedule();
  };

  const { document: doc } = globalThis as unknown as { document?: PageDocument };
  const onVisible = () => {
    if (doc?.visibilityState !== 'visible') return;
    if (vnDay(serverNow()) === seenDay()) return schedule();
    retries = 0;
    gaveUpDay = null;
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
