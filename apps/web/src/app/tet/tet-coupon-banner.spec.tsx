// @vitest-environment jsdom
import { act } from 'react';
import { createTestRoot as createRoot } from '@/test-utils/teardown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TetCouponBanner } from './tet-coupon-banner';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const coupon = { code: 'TET2027', type: 'AMOUNT' as const, value: 50_000, minOrder: 499_000, maxDiscount: null, endAt: '2026-12-12T16:59:59.000Z' };

describe('TetCouponBanner', () => {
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
  const mount = () => {
    const root = createRoot(host);
    act(() => root.render(<TetCouponBanner coupon={coupon} />));
    return root;
  };

  it('còn hạn: có mã và nút sao chép', () => {
    vi.setSystemTime(Date.parse('2026-12-12T10:00:00Z'));
    mount();
    expect(host.querySelector('[data-testid="tet-coupon"]')).not.toBeNull();
  });

  it('HTML dựng sẵn cũ hơn hạn mã: mở sau hạn thì ẩn cả khối, không còn nút sao chép mã chết', () => {
    vi.setSystemTime(Date.parse('2026-12-13T02:00:00Z'));
    mount();
    expect(host.querySelector('[data-testid="tet-coupon"]')).toBeNull();
    expect(host.querySelector('button')).toBeNull();
  });

  it('trang đang mở khi mã hết hạn: tới đúng mốc endAt (giờ máy chủ) thì khối tự ẩn, không để nút sao chép mã chết', () => {
    vi.setSystemTime(Date.parse('2026-12-12T16:55:00Z'));
    mount();
    expect(host.querySelector('[data-testid="tet-coupon"]')).not.toBeNull();
    act(() => void vi.advanceTimersByTime(4 * 60_000));
    expect(host.querySelector('[data-testid="tet-coupon"]')).not.toBeNull();
    act(() => void vi.advanceTimersByTime(60_000));
    expect(host.querySelector('[data-testid="tet-coupon"]')).toBeNull();
    expect(host.querySelector('button')).toBeNull();
  });

  it('khoảng cách phía trên nằm ở chính khối banner (mt-4): banner ẩn thì không để lại khoảng trống', () => {
    vi.setSystemTime(Date.parse('2026-12-12T10:00:00Z'));
    const first = mount();
    expect(host.querySelector('[data-testid="tet-coupon"]')!.className).toContain('mt-4');
    vi.setSystemTime(Date.parse('2026-12-13T02:00:00Z'));
    act(() => first.unmount());
    mount();
    expect(host.innerHTML).toBe('');
  });
});
