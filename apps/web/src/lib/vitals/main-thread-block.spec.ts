// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchMainThread, type BlockClock } from './main-thread-block';

/** Đồng hồ giả: `busy(ms)` là luồng chính bận, không hẹn giờ hay lúc rảnh nào được gọi; `rest(ms)` là máy rảnh. */
function fakeClock(withIdle: boolean) {
  let t = 0;
  let timer: { at: number; fn: () => void } | null = null;
  let idle: (() => void) | null = null;
  const runDueTimer = () => {
    if (!timer || timer.at > t) return;
    const { fn } = timer;
    timer = null;
    fn();
  };
  const clock: BlockClock = {
    now: () => t,
    later: (fn, ms) => {
      timer = { at: t + ms, fn };
    },
    idle: withIdle
      ? (fn) => {
          idle = fn;
        }
      : undefined,
  };
  return {
    clock,
    /** Một tác vụ liền; hẹn giờ tới hạn chạy ngay sau nó, lúc rảnh thì chưa. */
    busy: (ms: number) => {
      t += ms;
      runDueTimer();
    },
    rest: (ms: number) => {
      for (let i = 0; i < ms; i += 10) {
        t += 10;
        runDueTimer();
        const fn = idle;
        idle = null;
        fn?.();
      }
    },
  };
}

const visibility = (v: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

let stops: Array<() => void> = [];
const start = (clock: BlockClock) => {
  const w = watchMainThread(clock);
  stops.push(w.stop);
  return w;
};

beforeEach(() => visibility('visible'));
afterEach(() => {
  stops.forEach((s) => s());
  stops = [];
  vi.unstubAllGlobals();
});

for (const withIdle of [true, false]) {
  describe(withIdle ? 'máy có requestIdleCallback (Chrome)' : 'máy không có requestIdleCallback, không có long task (iPhone)', () => {
    it('trang rảnh: gần 0', () => {
      const c = fakeClock(withIdle);
      const w = start(c.clock);
      c.rest(5_000);
      expect(w.longest()).toBeLessThan(50);
    });

    it('một tác vụ 3 giây: đo được khoảng 3 giây', () => {
      const c = fakeClock(withIdle);
      const w = start(c.clock);
      c.rest(1_000);
      c.busy(3_000);
      c.rest(1_000);
      expect(w.longest()).toBeGreaterThan(2_700);
      expect(w.longest()).toBeLessThan(3_200);
    });

    it('trang dựng đi dựng lại 6 giây bằng tác vụ 80ms nối nhau (lỗi Trang chủ 25/12): vẫn là một lần khoá khoảng 6 giây', () => {
      const c = fakeClock(withIdle);
      const w = start(c.clock);
      c.rest(1_000);
      for (let i = 0; i < 75; i += 1) c.busy(80);
      c.rest(1_000);
      expect(w.longest()).toBeGreaterThan(5_500);
      expect(w.longest()).toBeLessThan(6_400);
    });

    it('khách thoát giữa lúc đang khoá: phần đã khoá vẫn được tính', () => {
      const c = fakeClock(withIdle);
      const w = start(c.clock);
      c.rest(1_000);
      for (let i = 0; i < 50; i += 1) c.busy(80);
      visibility('hidden');
      expect(w.longest()).toBeGreaterThan(3_600);
    });

    it('nhiều lần giật ngắn cách nhau lúc rảnh không cộng thành một lần khoá dài', () => {
      const c = fakeClock(withIdle);
      const w = start(c.clock);
      for (let i = 0; i < 20; i += 1) {
        c.busy(250);
        c.rest(500);
      }
      expect(w.longest()).toBeLessThan(400);
    });

    it('trang nằm nền hay máy ngủ không phải là khoá', () => {
      const c = fakeClock(withIdle);
      const w = start(c.clock);
      c.rest(500);
      visibility('hidden');
      c.busy(30_000);
      visibility('visible');
      c.rest(1_000);
      expect(w.longest()).toBeLessThan(200);
      c.busy(200_000);
      c.rest(500);
      expect(w.longest()).toBeLessThan(200);
    });
  });
}

it('khoá xảy ra trước khi bộ đo chạy: lấy từ long task đã lưu, các tác vụ sát nhau gộp làm một', () => {
  let emit: (list: { getEntries: () => Array<{ startTime: number; duration: number }> }) => void = () => undefined;
  const observe = vi.fn();
  class FakeObserver {
    static supportedEntryTypes = ['longtask'];
    constructor(cb: typeof emit) {
      emit = cb;
    }
    observe = observe;
    disconnect = vi.fn();
  }
  vi.stubGlobal('PerformanceObserver', FakeObserver);
  const w = start(fakeClock(true).clock);
  expect(observe).toHaveBeenCalledWith({ type: 'longtask', buffered: true });
  emit({
    getEntries: () => [
      { startTime: 100, duration: 1_500 },
      { startTime: 1_610, duration: 900 },
      { startTime: 5_000, duration: 700 },
    ],
  });
  expect(w.longest()).toBe(2_410);
});
