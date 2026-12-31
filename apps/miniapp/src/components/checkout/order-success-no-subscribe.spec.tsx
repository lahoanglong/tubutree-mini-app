import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { SubscribeRow, useSubscribeCandidate } from './order-success';
import { OrderingPausedContext } from '../consult/ordering-paused';
import type { OrderDTO } from '@tubutree/shared-types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

function Probe({ order }: { order: OrderDTO }) {
  return <div data-testid="c">{useSubscribeCandidate(order) ? 'co' : 'khong'}</div>;
}

describe('OrderSuccess khi đang tạm ngưng đặt hàng', () => {
  it('không còn dòng mời đặt định kỳ; bình thường thì vẫn có', () => {
    const row = (paused: boolean) => (
      <OrderingPausedContext.Provider value={paused}>
        <SubscribeRow candidate={{ variationId: 'v', quantity: 1, productName: 'Gạo' }} discountPct={null} onOpen={() => {}} />
      </OrderingPausedContext.Provider>
    );
    const { rerender } = render(row(false));
    expect(screen.getByRole('button')).toBeInTheDocument();
    rerender(row(true));
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('OrderSuccess khi giao định kỳ tạm ẩn ở Mini App (R-30)', () => {
  it('không tìm ứng viên định kỳ', () => {
    const order = { items: [{ productSlug: 'gao', variationId: 'v', quantity: 1, productName: 'Gạo' }] } as unknown as OrderDTO;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Probe order={order} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('c').textContent).toBe('khong');
  });
});
