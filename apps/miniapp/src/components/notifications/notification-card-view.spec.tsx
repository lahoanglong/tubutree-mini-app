import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { notificationCardView } from '@tubutree/app-core/notification-card';
import { NotificationCardView } from './notification-card-view';

const view = (raw: unknown) => notificationCardView(raw)!;

describe('NotificationCardView (Mini)', () => {
  it('vẽ con số lớn và chi tiết trong Card phẳng, không ảnh', () => {
    const { container } = render(<NotificationCardView card={view({ kind: 'points', state: 'pending', title: 'T', points: '1.200', expectedDate: '2026-12-09' })} />);
    expect(screen.getByText('1.200 điểm')).toBeInTheDocument();
    expect(screen.getByText('Dự kiến cộng ngày 09/12/2026')).toBeInTheDocument();
    expect(screen.getByTestId('notification-card').dataset.cardState).toBe('pending');
    expect(container.querySelector('img, svg image, [style*="url("]')).toBeNull();
    expect((container.firstElementChild as HTMLElement).style.background).toBe('var(--color-bg-subtle)');
  });
  it('không chi tiết thì không có dòng phụ', () => {
    render(<NotificationCardView card={view({ kind: 'order', state: 'packed', title: 'T', orderCode: 'TT1' })} />);
    expect(screen.getByText('Đơn TT1')).toBeInTheDocument();
    expect(screen.getByTestId('notification-card').children).toHaveLength(1);
  });
});
