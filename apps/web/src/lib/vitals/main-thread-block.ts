import { VITAL_MAX } from '@tubutree/shared-types';

/** Đồng hồ của bộ đo; tách ra để test dựng được lúc bận và lúc rảnh. */
export interface BlockClock {
  now: () => number;
  later: (fn: () => void, ms: number) => void;
  /** Lúc này hàng đợi tác vụ có đang kín việc không. */
  probe: (done: (busy: boolean) => void) => void;
}

export interface MainThreadWatch {
  /** Lần khoá dài nhất tới lúc gọi, mili giây, tính cả lần đang diễn ra. */
  longest: () => number;
  stop: () => void;
}

const TICK = 100;
/** Hẹn giờ trễ từ ngần này là bận: trang rảnh trễ 0 tới 6 ms, iPhone ở chế độ tiết kiệm pin dồn hẹn giờ theo nhịp 30 ms. */
const LATE = 40;
/** Ngần này nhịp rảnh liền nhau thì lần khoá đã hết. */
const CALM_TICKS = 2;
/** Phần bận tối thiểu của cả lần khoá, để vài nhịp giật rời nhau không nối thành một lần khoá dài. */
const MIN_BUSY_SHARE = 0.7;
/** Hai long task cách nhau không quá ngần này là một lần khoá. */
const TASK_GAP = 50;

/** Một lượt gửi tin nhanh hơn ngần này nghĩa là không có việc nào chen vào. */
const PING_FAST = 3;
/**
 * Lượt gửi có một khung hình chen vào chỉ là bận khi lâu hơn ngần này: hoạt ảnh (tuyết rơi) 20 ms mỗi khung trên máy yếu vẫn bấm được. Đổi lại, một
 * chuỗi tác vụ đều đặn đúng cỡ 15 tới 25 ms bị bỏ sót, vì lượt nào cũng có khung hình chen vào.
 */
const PING_FRAME = 25;
const PING_MAX = 12;

/**
 * Gửi tin cho chính mình vài lượt liền. Máy rảnh thì tin tới ngay; React dựng trang theo lát 5 ms thì mỗi lượt phải nhường một lát, dù hẹn giờ
 * 100 ms vẫn đúng giờ nên không thấy gì.
 */
function probeQueue(done: (busy: boolean) => void): void {
  if (typeof MessageChannel === 'undefined') return done(false);
  const { port1, port2 } = new MessageChannel();
  let prev = performance.now();
  let fast = 0;
  let slow = 0;
  let sent = 0;
  let armed = false;
  let frame = false;
  let raf = 0;
  const onFrame = () => {
    frame = true;
    raf = requestAnimationFrame(onFrame);
  };
  const finish = (busy: boolean) => {
    if (armed) cancelAnimationFrame(raf);
    port1.close();
    done(busy);
  };
  port1.onmessage = () => {
    const now = performance.now();
    const gap = now - prev;
    prev = now;
    sent += 1;
    if (gap >= LATE) return finish(true);
    if (gap < PING_FAST) fast += 1;
    else if (armed && (!frame || gap >= PING_FRAME)) slow += 1;
    frame = false;
    if (fast >= 2) return finish(false);
    if (slow >= 3) return finish(true);
    if (sent >= PING_MAX) return finish(false);
    // Chỉ xin khung hình khi đã có một lượt chậm: trang rảnh thì phép dò không bắt máy vẽ thêm.
    if (!armed && gap >= PING_FAST) {
      armed = true;
      raf = requestAnimationFrame(onFrame);
    }
    port2.postMessage(0);
  };
  port2.postMessage(0);
}

const browserClock = (): BlockClock => ({
  now: () => performance.now(),
  later: (fn, ms) => void setTimeout(fn, ms),
  probe: probeQueue,
});

const DIALOGS = ['alert', 'confirm', 'prompt'] as const;

/**
 * Đo quãng luồng chính bận LIÊN TỤC dài nhất, không phải tác vụ dài nhất: trang dựng đi dựng lại bằng hàng nghìn lát ngắn vẫn đứng hình với khách
 * mà không tác vụ nào quá 1 giây. Cùng một cách đo cho mọi trình duyệt: hẹn giờ trễ thấy tác vụ dài, phép dò hàng đợi thấy chuỗi lát ngắn. Khoá xảy
 * ra trước khi bộ đo chạy chỉ biết được ở trình duyệt có lưu long task. Trang nằm nền và lúc hộp hỏi của trình duyệt đang mở không tính.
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
  let busySum = 0;
  let calm = 0;

  const tick = (busy: boolean) => {
    const now = clock.now();
    const span = now - last;
    if (span > VITAL_MAX.BLOCK) {
      start = null;
    } else if (busy) {
      if (start === null) {
        start = last;
        busySum = 0;
      }
      busySum += span;
      calm = 0;
      if (busySum >= (now - start) * MIN_BUSY_SHARE) note(now - start - TICK);
    } else {
      calm += 1;
      if (calm >= CALM_TICKS) start = null;
    }
    last = now;
  };
  const isLate = () => clock.now() - last - TICK >= LATE;

  const loop = (id: number) => {
    const next = (busy: boolean) => {
      if (id !== run) return;
      tick(busy);
      loop(id);
    };
    clock.later(() => {
      if (id !== run) return;
      if (isLate()) next(true);
      else clock.probe(next);
    }, TICK);
  };

  const pause = () => {
    if (paused) return;
    if (isLate()) tick(true);
    paused = true;
    run += 1;
  };
  const resume = () => {
    if (!paused || document.visibilityState === 'hidden') return;
    paused = false;
    run += 1;
    last = clock.now();
    start = null;
    loop(run);
  };
  const onVisibility = () => (document.visibilityState === 'hidden' ? pause() : resume());

  let dialogFrom = Number.POSITIVE_INFINITY;
  let dialogTo = Number.NEGATIVE_INFINITY;
  const restoreDialogs = DIALOGS.map((name) => {
    const original = window[name] as (...args: unknown[]) => unknown;
    if (typeof original !== 'function') return () => undefined;
    const wrapped = (...args: unknown[]) => {
      pause();
      dialogFrom = clock.now();
      try {
        return original.apply(window, args);
      } finally {
        dialogTo = clock.now();
        resume();
      }
    };
    const target = window as unknown as Record<string, unknown>;
    target[name] = wrapped;
    return () => {
      if (target[name] === wrapped) target[name] = original;
    };
  });

  let taskStart = 0;
  let taskEnd = Number.NEGATIVE_INFINITY;
  let observer: PerformanceObserver | undefined;
  if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
    try {
      observer = new PerformanceObserver((list) => {
        if (document.visibilityState === 'hidden') return;
        for (const e of list.getEntries()) {
          const end = e.startTime + e.duration;
          if (e.startTime < dialogTo && end > dialogFrom) continue;
          if (e.startTime - taskEnd > TASK_GAP) taskStart = e.startTime;
          taskEnd = Math.max(taskEnd, end);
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
      if (!paused && isLate()) tick(true);
      return best;
    },
    stop: () => {
      run += 1;
      paused = true;
      document.removeEventListener('visibilitychange', onVisibility, true);
      restoreDialogs.forEach((restore) => restore());
      observer?.disconnect();
    },
  };
}
