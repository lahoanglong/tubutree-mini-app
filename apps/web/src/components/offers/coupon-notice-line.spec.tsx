// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, render, type Rendered } from '@/test-utils/dom';
import { CouponNoticeLine } from './coupon-notice-line';

let mounted: Rendered | null = null;
const scroll = vi.fn();
beforeEach(() => {
  scroll.mockReset();
  window.HTMLElement.prototype.scrollIntoView = scroll;
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('CouponNoticeLine: câu báo của "Dùng ngay" (CP-2)', () => {
  it('không có câu báo thì không vẽ gì', () => {
    mounted = render(<CouponNoticeLine notice={null} onCart={vi.fn()} />);
    expect(mounted.container.innerHTML).toBe('');
  });

  it('lỗi có cartLink: role=alert, có nút "Tới giỏ hàng" gọi onCart, và tự cuộn vào tầm nhìn', () => {
    const onCart = vi.fn();
    mounted = render(<CouponNoticeLine notice={{ code: 'A', text: 'Chưa chọn sẵn được mã: hết lượt', error: true, cartLink: true }} onCart={onCart} />);
    const alert = mounted.container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('Chưa chọn sẵn được mã: hết lượt');
    const btn = byText(mounted.container, 'button', 'Tới giỏ hàng') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    expect(btn.className).toContain('min-h-11');
    click(btn);
    expect(onCart).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('câu báo thường (không cartLink, như "Đã sao chép mã" hay lỗi sao chép): không có nút, không cuộn', () => {
    mounted = render(<CouponNoticeLine notice={{ code: 'A', text: 'Đã sao chép mã', error: false }} onCart={vi.fn()} />);
    expect(mounted.container.querySelector('[role="status"]')!.textContent).toContain('Đã sao chép mã');
    expect(mounted.container.querySelector('button')).toBeNull();
    expect(scroll).not.toHaveBeenCalled();
  });

  it('câu mới thay câu cũ thì cuộn lại; cùng câu vẽ lại thì không cuộn thêm', () => {
    const n1 = { code: 'A', text: 'lỗi 1', error: true, cartLink: true };
    const client = new QueryClient();
    // Cùng QueryClientProvider ở gốc như `render`: vẽ lại là cập nhật chứ không gắn mới, nên hiệu ứng cuộn chỉ chạy khi câu đổi.
    const again = (ui: React.ReactElement) => act(() => mounted!.root.render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>));
    mounted = render(<CouponNoticeLine notice={n1} onCart={vi.fn()} />, client);
    again(<CouponNoticeLine notice={n1} onCart={vi.fn()} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    again(<CouponNoticeLine notice={{ ...n1, text: 'lỗi 2' }} onCart={vi.fn()} />);
    expect(scroll).toHaveBeenCalledTimes(2);
  });
});
