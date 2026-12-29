import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ReviewReminderCard } from '@tubutree/shared-types';
import { ReviewReminderCardView } from './review-reminder-card';

const CARD: ReviewReminderCard = {
  orderId: 'o1',
  orderCode: 'TB2345',
  deliveredAt: '2026-12-01T03:00:00.000Z',
  items: [
    { productId: 'p1', slug: 'nuoc-rua-chen', name: 'Nước rửa chén', variationName: '500ml', thumbnail: null },
    { productId: 'p2', slug: 'dau-goi', name: 'Dầu gội', variationName: '', thumbnail: null },
  ],
  more: 0,
};

describe('thẻ nhắc đánh giá Mini: phân loại đặt bằng tên món', () => {
  it('không lặp tên', () => {
    render(<ReviewReminderCardView card={{ ...CARD, items: [{ ...CARD.items[0]!, name: 'Hoa ly trắng', variationName: 'Hoa ly trắng' }] }} navigate={vi.fn()} />);
    expect(screen.getByText('Hoa ly trắng')).toBeInTheDocument();
    expect(screen.queryByText('Hoa ly trắng · Hoa ly trắng')).toBeNull();
  });
});

describe('ReviewReminderCardView (Mini, hộp thông báo)', () => {
  it('nêu tiêu đề và số món chưa đánh giá kèm mã đơn; tên biến thể chỉ hiện khi có', () => {
    render(<ReviewReminderCardView card={CARD} navigate={vi.fn()} />);
    expect(screen.getByText('Đánh giá món đã mua')).toBeInTheDocument();
    expect(screen.getByText('2 món của đơn TB2345 chưa có đánh giá. Chọn một món để viết đánh giá nhé.')).toBeInTheDocument();
    expect(screen.getByText('Nước rửa chén · 500ml')).toBeInTheDocument();
    expect(screen.getByText('Dầu gội')).toBeInTheDocument();
    expect(screen.queryByText(/món khác trong đơn/)).toBeNull();
  });

  it('chạm một món → mở trang sản phẩm đó mang reviewOrderId của đơn (cùng đường với chi tiết đơn), một lần', () => {
    const navigate = vi.fn();
    render(<ReviewReminderCardView card={CARD} navigate={navigate} />);
    fireEvent.click(screen.getByLabelText('Dầu gội, viết đánh giá'));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('/product/dau-goi', { state: { reviewOrderId: 'o1' } });
  });

  it('tiêu đề thẻ là heading cấp 2; hàng chỉ chuyển trang là role="link" (không phải button), có tên đọc bắt đầu bằng chữ nhìn thấy (WCAG 2.5.3)', () => {
    render(<ReviewReminderCardView card={{ ...CARD, more: 2 }} navigate={vi.fn()} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Đánh giá món đã mua' })).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toEqual([]);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(3);
    for (const l of links.filter((x) => x.hasAttribute('data-review-item'))) {
      const visible = (l.textContent ?? '').replace(/\s+/g, ' ').trim();
      expect(l.getAttribute('aria-label')!.startsWith(visible)).toBe(true);
    }
    expect(screen.getByRole('link', { name: 'Nước rửa chén · 500ml, viết đánh giá' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'và 2 món khác trong đơn' })).toBeInTheDocument();
  });

  it('bàn phím: Enter trên hàng chuyển trang, Space không kích hoạt (để trình duyệt cuộn trang)', () => {
    const navigate = vi.fn();
    render(<ReviewReminderCardView card={{ ...CARD, more: 2 }} navigate={navigate} />);
    const link = screen.getByRole('link', { name: 'Dầu gội, viết đánh giá' });
    expect(link).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(link, { key: ' ' });
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.keyDown(link, { key: 'Enter' });
    expect(navigate).toHaveBeenCalledWith('/product/dau-goi', { state: { reviewOrderId: 'o1' } });
    fireEvent.keyDown(screen.getByRole('link', { name: 'và 2 món khác trong đơn' }), { key: 'Enter' });
    expect(navigate).toHaveBeenLastCalledWith('/order/TB2345?review=1');
  });

  it('có món gộp: tổng gồm cả phần gộp; "và N món khác" mở chi tiết đơn ?review=1', () => {
    const navigate = vi.fn();
    render(<ReviewReminderCardView card={{ ...CARD, more: 3 }} navigate={navigate} />);
    expect(screen.getByText(/5 món của đơn TB2345/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('và 3 món khác trong đơn'));
    expect(navigate).toHaveBeenCalledWith('/order/TB2345?review=1');
  });
});
