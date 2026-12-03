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

describe('ReviewReminderCardView (Mini, hộp thông báo)', () => {
  it('nêu tiêu đề và số món chưa đánh giá kèm mã đơn; tên biến thể chỉ hiện khi có', () => {
    render(<ReviewReminderCardView card={CARD} navigate={vi.fn()} />);
    expect(screen.getByText('Đánh giá món đã mua')).toBeInTheDocument();
    expect(screen.getByText('2 món của đơn TB2345 chưa có đánh giá. Chạm một món để viết.')).toBeInTheDocument();
    expect(screen.getByText('Nước rửa chén · 500ml')).toBeInTheDocument();
    expect(screen.getByText('Dầu gội')).toBeInTheDocument();
    expect(screen.queryByText(/món khác trong đơn/)).toBeNull();
  });

  it('chạm một món → mở trang sản phẩm đó mang reviewOrderId của đơn (cùng đường với chi tiết đơn), một lần', () => {
    const navigate = vi.fn();
    render(<ReviewReminderCardView card={CARD} navigate={navigate} />);
    fireEvent.click(screen.getByLabelText('Viết đánh giá Dầu gội'));
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('/product/dau-goi', { state: { reviewOrderId: 'o1' } });
  });

  it('có món gộp: tổng gồm cả phần gộp; "và N món khác" mở chi tiết đơn ?review=1', () => {
    const navigate = vi.fn();
    render(<ReviewReminderCardView card={{ ...CARD, more: 3 }} navigate={navigate} />);
    expect(screen.getByText(/5 món của đơn TB2345/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('và 3 món khác trong đơn'));
    expect(navigate).toHaveBeenCalledWith('/order/TB2345?review=1');
  });
});
