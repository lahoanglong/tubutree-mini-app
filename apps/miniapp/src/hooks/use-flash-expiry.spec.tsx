import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFlashExpiry, useFlashListExpiry, useOnFlashEnd } from './use-flash-expiry';

const NOW = Date.parse('2026-11-01T05:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('useFlashExpiry', () => {
  it('vẽ lại đúng một lần sau mốc kết thúc để thẻ bỏ giá Giờ vàng', () => {
    let renders = 0;
    renderHook(() => {
      renders += 1;
      useFlashExpiry(new Date(NOW + 5_000).toISOString());
    });
    expect(renders).toBe(1);
    act(() => void vi.advanceTimersByTime(4_000));
    expect(renders).toBe(1);
    act(() => void vi.advanceTimersByTime(2_000));
    expect(renders).toBe(2);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(renders).toBe(2);
  });

  it('không hẹn giờ khi không có hạn, hạn đã qua hoặc không đọc được', () => {
    for (const endAt of [undefined, new Date(NOW - 1).toISOString(), 'khong-phai-ngay']) {
      let renders = 0;
      const { unmount } = renderHook(() => {
        renders += 1;
        useFlashExpiry(endAt);
      });
      act(() => void vi.advanceTimersByTime(120_000));
      expect(renders).toBe(1);
      unmount();
    }
  });

  it('huỷ hẹn giờ khi thẻ bị gỡ', () => {
    const { unmount } = renderHook(() => useFlashExpiry(new Date(NOW + 5_000).toISOString()));
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('useOnFlashEnd', () => {
  const at = (ms: number) => ({ endAt: new Date(NOW + ms).toISOString() });
  const mount = (list: { endAt?: string }[]) => {
    const onEnd = vi.fn();
    const h = renderHook((l: { endAt?: string }[]) => useOnFlashEnd(l, onEnd), { initialProps: list });
    return { onEnd, ...h };
  };
  const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it('màn vẽ lại ngay sau mốc, suất đã rời danh sách trước khi hẹn giờ kịp chạy: vẫn gọi đúng một lần', () => {
    const { onEnd, rerender } = mount([at(5_000)]);
    wait(5_020);
    rerender([]);
    wait(60_000);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('điện thoại chạy nhanh, máy chủ vẫn trả suất đó: hỏi lại mỗi 5 giây, thêm một lần khi suất đã rời danh sách, rồi thôi', () => {
    const { onEnd, rerender } = mount([at(5_000)]);
    wait(5_100);
    wait(5_000);
    expect(onEnd).toHaveBeenCalledTimes(2);
    rerender([]);
    wait(60_000);
    expect(onEnd).toHaveBeenCalledTimes(3);
  });

  it('suất quá giờ không bao giờ rời danh sách: không hỏi mãi', () => {
    const { onEnd } = mount([at(5_000)]);
    for (let i = 0; i < 60; i += 1) wait(5_000);
    expect(onEnd.mock.calls.length).toBeLessThanOrEqual(13);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('useFlashListExpiry', () => {
  const at = (ms: number) => ({ endAt: new Date(NOW + ms).toISOString() });

  it('màn vẽ lại ngay sau mốc, trước khi hẹn giờ kịp chạy: giá trị trả ra đã đổi để useMemo lọc lại', () => {
    const list = [at(5_000)];
    const h = renderHook(() => useFlashListExpiry(list));
    const before = h.result.current;
    act(() => void vi.advanceTimersByTime(5_020));
    h.rerender();
    expect(h.result.current).not.toBe(before);
  });

  it('vẽ lại ở mốc sớm nhất, rồi ở mốc kế khi suất đó hết', () => {
    let renders = 0;
    renderHook(() => {
      renders += 1;
      useFlashListExpiry([at(20_000), at(5_000), at(60_000)]);
    });
    act(() => void vi.advanceTimersByTime(6_000));
    expect(renders).toBe(2);
    act(() => void vi.advanceTimersByTime(15_000));
    expect(renders).toBe(3);
    act(() => void vi.advanceTimersByTime(40_000));
    expect(renders).toBe(4);
    act(() => void vi.advanceTimersByTime(120_000));
    expect(renders).toBe(4);
  });

  it('bỏ qua suất đã quá hạn, không hạn hoặc hạn không đọc được: không hẹn gì khi không còn mốc phía trước', () => {
    let renders = 0;
    renderHook(() => {
      renders += 1;
      useFlashListExpiry([at(-1_000), {}, { endAt: 'khong-phai-ngay' }]);
    });
    act(() => void vi.advanceTimersByTime(120_000));
    expect(renders).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('suất đã quá hạn đứng đầu danh sách không che mốc của suất còn chạy', () => {
    let renders = 0;
    renderHook(() => {
      renders += 1;
      useFlashListExpiry([at(-5_000), at(5_000)]);
    });
    act(() => void vi.advanceTimersByTime(6_000));
    expect(renders).toBe(2);
  });
});
