import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ORDERING_PAUSED_CTA } from '@tubutree/app-core/commerce/ordering-pause';
import { OrderingPausedContext } from './ordering-paused';
import { ConsultButton, OrderingNotice } from './consult-button';
import { AddOnRow } from '../ui/add-on-row';

const ITEMS = [{ slug: 'a', variationId: 'v1', name: 'Món A', price: 1000, thumbnail: null, inStock: true }];

function row(paused: boolean) {
  return render(
    <OrderingPausedContext.Provider value={paused}>
      <AddOnRow items={ITEMS} onAdd={vi.fn()} tileTestId="t" addTestId="add-btn" />
    </OrderingPausedContext.Provider>,
  );
}

describe('tạm ngưng đặt hàng', () => {
  it('cờ tắt: hàng gợi ý còn nút thêm', () => {
    row(false);
    expect(screen.queryByTestId('add-btn')).not.toBeNull();
  });

  it('cờ bật: hàng gợi ý không còn nút thêm', () => {
    row(true);
    expect(screen.queryByTestId('add-btn')).toBeNull();
  });

  it('nút tư vấn và dòng thông báo mang đúng chữ', () => {
    render(
      <>
        <OrderingNotice />
        <ConsultButton />
      </>,
    );
    expect(screen.getByTestId('ordering-paused-notice').textContent).toBe('Tubu Tree đang nhận tư vấn, chưa nhận đặt hàng.');
    expect(screen.getByTestId('consult-button').textContent).toBe(ORDERING_PAUSED_CTA);
  });
});
