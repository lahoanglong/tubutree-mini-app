// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchMainThread, type BlockClock } from './main-thread-block';

/**
 * Đồng hồ giả. `task(ms)`: một tác vụ liền, hẹn giờ tới hạn chạy ngay sau nó. `slices(ms)`: chuỗi tác vụ 5 ms kiểu React, hẹn giờ vẫn đúng giờ, chỉ
 * phép dò hàng đợi thấy bận. `rest(ms)`: máy rảnh.
 */
function fakeClock() {
  let t = 0;
  let timer: { at: number; fn: () => void } | null = null;
  let queueBusy = false;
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
    probe: (done) => done(queueBusy),
  };
  const steps = (ms: number, step: number) => {
    for (let i = 0; i < ms; i += step) {
      t += step;
      runDueTimer();
    }
  };
  return {
    clock,
    task: (ms: number) => {
      t += ms;
      runDueTimer();
    },
    rest: (ms: number) => steps(ms, 10),
    slices: (ms: number) => {
      queueBusy = true;
      steps(ms, 5);
      queueBusy = false;
    },
  };
}

const visibility = (v: 'hidden' | 'visible') => {
  Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

let stops: Array<() => void> = [];
const start = (clock?: BlockClock) => {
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

describe('watchMainThread', () => {
  it('trang rảnh: 0', () => {
    const c = fakeClock();
    const w = start(c.clock);
    c.rest(5_000);
    expect(w.longest()).toBe(0);
  });

  it('một tác vụ 3 giây: đo được khoảng 3 giây', () => {
    const c = fakeClock();
    const w = start(c.clock);
    c.rest(1_000);
    c.task(3_000);
    c.rest(1_000);
    expect(w.longest()).toBeGreaterThan(2_800);
    expect(w.longest()).toBeLessThan(3_200);
  });

  it('trang dựng đi dựng lại 6 giây (lỗi Trang chủ 25/12), dù bằng tác vụ 80 ms hay lát 5 ms của React: một lần khoá khoảng 6 giây', () => {
    for (const kind of ['task', 'slices'] as const) {
      const c = fakeClock();
      const w = start(c.clock);
      c.rest(1_000);
      if (kind === 'slices') c.slices(6_000);
      else for (let i = 0; i < 75; i += 1) c.task(80);
      c.rest(1_000);
      expect(w.longest()).toBeGreaterThan(5_500);
      expect(w.longest()).toBeLessThan(6_400);
    }
  });

  it('tác vụ dài cách nhau vài chục mili giây rảnh vẫn là một lần khoá', () => {
    const c = fakeClock();
    const w = start(c.clock);
    for (let i = 0; i < 8; i += 1) {
      c.task(500);
      c.rest(30);
    }
    expect(w.longest()).toBeGreaterThan(3_500);
  });

  it('khách thoát giữa lúc đang khoá: phần đã khoá vẫn được tính', () => {
    const c = fakeClock();
    const w = start(c.clock);
    c.rest(1_000);
    for (let i = 0; i < 50; i += 1) c.task(80);
    visibility('hidden');
    expect(w.longest()).toBeGreaterThan(3_600);
  });

  it('nhiều lần giật ngắn cách nhau lúc rảnh không cộng thành một lần khoá dài', () => {
    const c = fakeClock();
    const w = start(c.clock);
    for (let i = 0; i < 20; i += 1) {
      c.task(250);
      c.rest(500);
    }
    expect(w.longest()).toBeLessThan(400);
  });

  it('trang nằm nền hay máy ngủ không phải là khoá', () => {
    const c = fakeClock();
    const w = start(c.clock);
    c.rest(500);
    visibility('hidden');
    c.task(30_000);
    visibility('visible');
    c.rest(1_000);
    expect(w.longest()).toBe(0);
    c.task(200_000);
    c.rest(500);
    expect(w.longest()).toBe(0);
  });

  it('khách đang đọc hộp hỏi "Huỷ hộp này?" không phải là khoá; thôi đo thì trả lại hàm gốc', () => {
    const c = fakeClock();
    const asked = vi.fn(() => {
      c.task(5_000);
      return true;
    });
    vi.stubGlobal('confirm', asked);
    const w = start(c.clock);
    c.rest(500);
    expect(window.confirm('Huỷ hộp này?')).toBe(true);
    expect(asked).toHaveBeenCalledWith('Huỷ hộp này?');
    c.rest(500);
    expect(w.longest()).toBe(0);
    w.stop();
    expect(window.confirm).toBe(asked);
  });

  it('phép dò thật (không đồng hồ giả) thấy chuỗi tác vụ 5 ms nối nhau', async () => {
    const w = start();
    const ch = new MessageChannel();
    const end = performance.now() + 1_500;
    await new Promise<void>((done) => {
      ch.port1.onmessage = () => {
        const s = performance.now();
        while (performance.now() - s < 5);
        if (performance.now() < end) ch.port2.postMessage(0);
        else done();
      };
      ch.port2.postMessage(0);
    });
    ch.port1.close();
    expect(w.longest()).toBeGreaterThan(900);
  });
});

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
  const w = start(fakeClock().clock);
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
