// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { render } from '@/test-utils/dom';
import { FoodCutoffCountdown } from './food-cutoff-countdown';

afterEach(() => vi.useRealTimers());

describe('FoodCutoffCountdown', () => {
  it('HTML máy chủ theo giờ máy chủ truyền vào (không theo giờ máy khách): hết lệch hydrate', () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T20:00:00Z') });
    const html = renderToStaticMarkup(<FoodCutoffCountdown serverNow="2026-12-09T11:45:00.000Z" />);
    expect(html).toContain('Đặt trong 2h15p nữa');
    expect(html).toContain('role="timer"');
  });

  it('chạy trên trình duyệt: sau mỗi nhịp tự đếm xuống, quá 21:00 tự chuyển sang ngày kia', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T13:58:00Z') }); // 20:58 giờ VN
    const { container } = render(<FoodCutoffCountdown serverNow="2026-12-09T13:58:00.000Z" />);
    expect(container.textContent).toContain('Đặt trong 2 phút nữa');
    await act(async () => {
      vi.setSystemTime(new Date('2026-12-09T14:00:30Z'));
      vi.advanceTimersByTime(30_000);
    });
    expect(container.textContent).toContain('Đã quá giờ chốt 21:00');
    expect(container.textContent).toContain('giao ngày kia (11/12)');
    expect(container.querySelector('[data-zone-cutoff="closed"]')).not.toBeNull();
  });
});
