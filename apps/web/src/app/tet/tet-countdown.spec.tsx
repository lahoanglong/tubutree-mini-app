// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TetCountdown, remainingUntil } from './tet-countdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const END = Date.parse('2026-12-12T16:59:59.000Z');

describe('remainingUntil', () => {
  it('tách ngày, giờ, phút, giây', () => {
    expect(remainingUntil(END, END - ((2 * 86_400 + 3 * 3600 + 4 * 60 + 5) * 1000))).toEqual({ d: 2, h: 3, m: 4, s: 5 });
  });
  it('đúng mốc, qua mốc, hoặc số hỏng: null (không bao giờ ra số âm)', () => {
    expect(remainingUntil(END, END)).toBeNull();
    expect(remainingUntil(END, END + 1000)).toBeNull();
    expect(remainingUntil(Number.NaN, END)).toBeNull();
  });
});

describe('TetCountdown', () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    vi.useRealTimers();
    host.remove();
  });

  const mount = (endsAt: string, initialNowMs: number) => {
    const root = createRoot(host);
    act(() => root.render(<TetCountdown endsAt={endsAt} initialNowMs={initialNowMs} />));
    return root;
  };

  it('chạy theo giờ máy mỗi giây và dừng ở dòng "đã kết thúc" khi qua mốc', () => {
    vi.setSystemTime(END - 2000);
    const root = mount('2026-12-12T16:59:59.000Z', END - 2000);
    expect(host.querySelector('[data-testid="tet-countdown"]')?.textContent).toContain('02giây');
    act(() => vi.advanceTimersByTime(1000));
    expect(host.querySelector('[data-testid="tet-countdown"]')?.textContent).toContain('01giây');
    act(() => vi.advanceTimersByTime(1500));
    expect(host.querySelector('[data-testid="tet-countdown"]')).toBeNull();
    expect(host.querySelector('[data-testid="tet-countdown-ended"]')?.textContent).toBe('Ưu đãi 12.12 đã kết thúc');
    act(() => root.unmount());
  });

  it('mốc đã qua ngay từ đầu: chỉ có dòng đã kết thúc', () => {
    vi.setSystemTime(END + 5000);
    const root = mount('2026-12-12T16:59:59.000Z', END + 5000);
    expect(host.querySelector('[data-testid="tet-countdown-ended"]')).not.toBeNull();
    act(() => root.unmount());
  });
});
