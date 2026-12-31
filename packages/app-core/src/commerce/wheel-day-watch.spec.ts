import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WheelState } from '../api/event-wheel';
import { ensureServerClock, resetServerClockForTests } from '../server-clock-sync';
import { watchWheelClock } from './wheel-day-watch';

/** 00:00 ngày 01/01/2027 giờ VN. */
const MIDNIGHT = Date.parse('2026-12-31T17:00:00Z');
const MIN = 60_000;

/** Máy chủ nhanh hơn đồng hồ điện thoại chừng này (âm: điện thoại nhanh). */
let serverAhead = 0;
const serverTime = () => Date.now() + serverAhead;
const state = (o: { tickets?: number; done?: boolean } = {}) =>
  ({
    event: { slug: 'x', open: true, endsAt: '2027-01-10T17:00:00Z' },
    me: { tickets: o.tickets ?? 0, groups: [{ items: [{ code: 'DAILY_CHECKIN', doneToday: o.done ?? serverTime() < MIDNIGHT }] }] },
  }) as unknown as WheelState;

let st: WheelState;
let stop: () => void = () => undefined;
let onVisible: () => void = () => undefined;
const load = vi.fn(async () => state());
const newDay = vi.fn();

const start = () => {
  st = state();
  stop = watchWheelClock({
    current: () => st,
    load,
    refresh: async () => true,
    busy: () => false,
    apply: (next) => (st = next),
    gone: () => undefined,
    newDay,
  });
};
const measure = () => ensureServerClock(async () => ({ serverNow: new Date(serverTime()).toISOString() }));
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ now: MIDNIGHT - 2 * MIN });
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  resetServerClockForTests();
  serverAhead = 0;
  load.mockReset().mockImplementation(async () => state());
  newDay.mockReset();
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: (_: string, fn: () => void) => (onVisible = fn),
    removeEventListener: () => undefined,
  });
});
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('watchWheelClock', () => {
  it('trả lời về sau khi màn đã đổi thì bỏ, hỏi lại', async () => {
    let answer!: (v: WheelState) => void;
    load.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    start();
    await pass(3 * MIN);
    st = state({ tickets: 1 });
    load.mockImplementation(async () => state({ tickets: 1 }));
    answer(state({ tickets: 0 }));
    await pass(0);
    expect(st.me!.tickets).toBe(1);
    await pass(5_000);
    expect(load).toHaveBeenCalledTimes(2);
    expect(newDay).toHaveBeenCalledTimes(1);
  });

  describe('điện thoại nhanh 10 phút, mở màn lúc 23:55 giờ máy chủ', () => {
    beforeEach(async () => {
      vi.setSystemTime(MIDNIGHT + 5 * MIN);
      serverAhead = -10 * MIN;
      start();
      await measure();
    });

    it('nửa đêm thật vẫn là ngày mới', async () => {
      await pass(6 * MIN);
      expect(load).toHaveBeenCalledTimes(1);
      expect(newDay).toHaveBeenCalledTimes(1);
    });

    it('mất mạng đúng nửa đêm vẫn chỉ thử tối đa 6 lần', async () => {
      load.mockRejectedValue(new Error('mất mạng'));
      await pass(60 * MIN);
      expect(load).toHaveBeenCalledTimes(6);
    });
  });

  it('đo giờ xong ngay sau nửa đêm không làm mất lượt hỏi nửa đêm', async () => {
    vi.setSystemTime(MIDNIGHT - 5_000);
    serverAhead = 3_000;
    start();
    await pass(3_000);
    await measure();
    await pass(MIN);
    expect(load).toHaveBeenCalledTimes(1);
    expect(newDay).toHaveBeenCalledTimes(1);
  });

  it('thử hết 5 lần rồi: màn hiện lại vẫn hỏi', async () => {
    load.mockRejectedValue(new Error('mất mạng'));
    start();
    await pass(20 * MIN);
    expect(load).toHaveBeenCalledTimes(6);
    load.mockReset().mockImplementation(async () => state());
    onVisible();
    await pass(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(newDay).toHaveBeenCalledTimes(1);
  });

  it('đã đo giờ máy chủ: điểm danh ở máy khác rồi thì không hỏi thêm', async () => {
    start();
    await measure();
    load.mockImplementation(async () => state({ done: true }));
    await pass(30 * MIN);
    expect(load).toHaveBeenCalledTimes(1);
    expect(newDay).toHaveBeenCalledTimes(1);
  });
});
