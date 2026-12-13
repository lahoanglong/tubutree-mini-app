// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { accessibleName, headingLevels, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import type { Sale1212View } from '@tubutree/app-core/sale-1212-view';
import { Sale1212Strip } from './sale-1212-strip';

const view = (offsetMs: number, coupon = true): Sale1212View => ({
  endsAtMs: Date.now() + offsetMs,
  coupon: coupon ? { code: 'TUBU1212', type: 'AMOUNT' as const, value: 50_000, minOrder: 499_000, maxDiscount: null, endAt: new Date(Date.now() + 3 * 86_400_000).toISOString() } : null,
});
const TWO_DAYS_FIVE_HOURS = 2 * 86_400_000 + 5 * 3_600_000 + 30_000;

let mounted: Rendered[] = [];
const mount = (v = view(TWO_DAYS_FIVE_HOURS)) => {
  const r = render(<Sale1212Strip view={v} />);
  mounted.push(r);
  return r;
};
const PINNED_NOW = new Date('2026-12-11T05:00:00.000Z');
const writeText = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(PINNED_NOW);
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('Sale1212Strip (web, tubu-w140)', () => {
  it('đếm ngược là role="timer": tên đọc theo phút (không có giây), chữ nhìn thấy ẩn khỏi trình đọc', async () => {
    const { container } = mount();
    await flush();
    const timer = container.querySelector<HTMLElement>('[role="timer"]')!;
    expect(timer).not.toBeNull();
    expect(timer.getAttribute('aria-label')).toBe('Kết thúc sau 2 ngày 5 giờ');
    expect(container.querySelector('[data-testid="sale1212-countdown"]')!.contains(timer)).toBe(true);
    expect(timer.textContent).not.toMatch(/giây|\d{2}:\d{2}:\d{2}/);
    expect(timer.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('nhãn đọc của đồng hồ không đổi khi qua vài giây (chỉ đổi khi sang phút mới)', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: PINNED_NOW });
    try {
      const { container } = mount();
      await vi.advanceTimersByTimeAsync(10);
      const label = () => container.querySelector('[role="timer"]')!.getAttribute('aria-label');
      const first = label();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(label()).toBe(first);
      expect(container.querySelector('[role="timer"]')!.textContent).not.toMatch(/\d{2}:\d{2}:\d{2}/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('"Đã sao chép" được thông báo trong vùng role="status" luôn có mặt; lỗi cũng vào đúng vùng đó', async () => {
    const { container } = mount();
    await flush();
    const status = container.querySelector<HTMLElement>('[role="status"]')!;
    expect(status.textContent).toBe('');
    click(container.querySelector('button'));
    await flush();
    expect(writeText).toHaveBeenCalledWith('TUBU1212');
    expect(container.querySelector('[role="status"]')).toBe(status);
    expect(status.textContent).toBe('Đã sao chép');
    writeText.mockRejectedValue(new Error('denied'));
    click(container.querySelector('button'));
    await flush();
    expect(status.textContent).toContain('Không sao chép được');
    expect(status.textContent).not.toContain('Đã sao chép');
  });

  it('truy cập: vùng có tên, một h2, nút có tên và vùng chạm 44px, không điều khiển thiếu tên', async () => {
    const { container } = mount();
    await flush();
    const region = container.querySelector('section[data-testid="sale1212"]')!;
    expect(accessibleName(region)).toBe('12.12 Siêu ưu đãi');
    expect(headingLevels(container)).toEqual([2]);
    expect(container.querySelectorAll('button')).toHaveLength(1);
    expect(unnamedControls(container)).toEqual([]);
    expect(smallTouchTargets(container)).toEqual([]);
  });
});
