import { VITAL_MAX } from '@tubutree/shared-types';

/** Đồng hồ của bộ đo; tách ra để test dựng được lúc bận và lúc rảnh. */
export interface BlockClock {
  now: () => number;
  later: (fn: () => void, ms: number) => void;
  /** `requestIdleCallback`; Safari và iPhone không có. */
  idle?: (fn: () => void) => void;
}

export interface MainThreadWatch {
  /** Lần khoá dài nhất tới lúc gọi, mili giây, tính cả lần đang diễn ra. */
  longest: () => number;
  stop: () => void;
}

/** Nhịp hỏi "máy có rảnh không" khi có `requestIdleCallback`. */
const IDLE_EVERY = 200;
/** Nhịp hẹn giờ khi không có `requestIdleCallback`. */
const TICK = 100;
/** Hẹn giờ trễ từ ngần này mới là bận: trang rảnh trễ 0 tới 6 ms, iPhone ở chế độ tiết kiệm pin dồn hẹn giờ theo nhịp 30 ms. */
const LATE = 40;
/** Ngần này nhịp đúng giờ liền nhau thì lần khoá đã hết. */
const CALM_TICKS = 3;
/** Phần trễ tối thiểu trên cả lần khoá: dưới mức này máy còn rảnh phần lớn thời gian. */
const MIN_LATE_SHARE = 0.25;
/** Hai long task cách nhau không quá ngần này là một lần khoá. */
const TASK_GAP = 50;

const browserClock = (): BlockClock => ({
  now: () => performance.now(),
  later: (fn, ms) => void setTimeout(fn, ms),
  idle: typeof window.requestIdleCallback === 'function' ? (fn) => void window.requestIdleCallback(() => fn()) : undefined,
});

/**
 * Đo quãng luồng chính bận LIÊN TỤC dài nhất, không phải tác vụ dài nhất: trang dựng đi dựng lại bằng hàng trăm tác vụ ngắn vẫn đứng hình với khách
 * mà không tác vụ nào quá 1 giây. Chrome: đo thời gian không có lúc rảnh nào. Safari, iPhone: đo hẹn giờ bị trễ (chuỗi tác vụ từ 30 ms trở
 * xuống không thấy được, cỡ 50 ms chỉ thấy một phần). Khoá xảy ra trước khi bộ đo chạy chỉ biết được ở trình duyệt có lưu long task. Trang nằm nền không tính.
 */
export function watchMainThread(clock: BlockClock = browserClock()): MainThreadWatch {
  let best = 0;
  /** Lớn hơn trần là máy ngủ, không phải khoá. */
  const note = (ms: number) => {
    if (ms > best && ms <= VITAL_MAX.BLOCK) best = ms;
  };

  let run = 0;
  let paused = true;
  let last = 0;
  let start: number | null = null;
  let lateSum = 0;
  let calm = 0;

  const lateTick = (now: number, late: number) => {
    if (late > VITAL_MAX.BLOCK) {
      start = null;
    } else {
      if (start === null) {
        start = last;
        lateSum = 0;
      }
      lateSum += late;
      calm = 0;
      if (lateSum >= (now - start) * MIN_LATE_SHARE) note(now - start - TICK);
    }
    last = now;
  };

  const noteOngoing = () => {
    const now = clock.now();
    if (clock.idle) return note(now - last - IDLE_EVERY);
    const late = now - last - TICK;
    if (late >= LATE) lateTick(now, late);
  };

  const loop = (id: number) => {
    const { idle } = clock;
    if (idle) {
      clock.later(() => {
        if (id !== run) return;
        idle(() => {
          if (id !== run) return;
          noteOngoing();
          last = clock.now();
          loop(id);
        });
      }, IDLE_EVERY);
      return;
    }
    clock.later(() => {
      if (id !== run) return;
      const now = clock.now();
      const late = now - last - TICK;
      if (late >= LATE) lateTick(now, late);
      else {
        calm += 1;
        if (calm >= CALM_TICKS) start = null;
        last = now;
      }
      loop(id);
    }, TICK);
  };

  const pause = () => {
    if (paused) return;
    noteOngoing();
    paused = true;
    run += 1;
  };
  const resume = () => {
    if (!paused) return;
    paused = false;
    run += 1;
    last = clock.now();
    start = null;
    loop(run);
  };
  const onVisibility = () => (document.visibilityState === 'hidden' ? pause() : resume());

  let taskStart = 0;
  let taskEnd = Number.NEGATIVE_INFINITY;
  let observer: PerformanceObserver | undefined;
  if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
    try {
      observer = new PerformanceObserver((list) => {
        if (document.visibilityState === 'hidden') return;
        for (const e of list.getEntries()) {
          if (e.startTime - taskEnd > TASK_GAP) taskStart = e.startTime;
          taskEnd = Math.max(taskEnd, e.startTime + e.duration);
          note(taskEnd - taskStart);
        }
      });
      observer.observe({ type: 'longtask', buffered: true });
    } catch {
      observer = undefined;
    }
  }

  document.addEventListener('visibilitychange', onVisibility, true);
  onVisibility();

  return {
    longest: () => {
      if (!paused) noteOngoing();
      return best;
    },
    stop: () => {
      run += 1;
      paused = true;
      document.removeEventListener('visibilitychange', onVisibility, true);
      observer?.disconnect();
    },
  };
}
