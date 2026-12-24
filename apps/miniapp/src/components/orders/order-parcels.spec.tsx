import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Các kiện của lần đặt tách theo nơi giao ở Chi tiết đơn Mini App: cùng luật và chữ với web OrderParcels.

const mocks = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useNavigate: () => mocks.navigate }));

import { OrderParcels } from './order-parcels';

const NOW = Date.parse('2026-12-16T03:00:00Z');
const order = {
  code: 'TB100',
  status: 'SHIPPING',
  parcel: { kind: 'tubu' as const, deliveryDate: null, slot: null },
  siblings: [
    { code: 'TB102', status: 'CONFIRMED', parcel: { kind: 'flower' as const, deliveryDate: '2026-12-16', slot: '10:00-12:00' } },
    { code: 'TB101', status: 'CONFIRMED', parcel: { kind: 'food' as const, deliveryDate: '2026-12-17', slot: null } },
  ],
};

const mount = (o: Parameters<typeof OrderParcels>[0]['order'] = order) => render(<OrderParcels order={o} now={NOW} currentTubuEta="Dự kiến giao 18/12" />);

beforeEach(() => vi.clearAllMocks());

describe('OrderParcels (Mini App)', () => {
  it('đơn không tách thì không vẽ gì', () => {
    mount({ ...order, siblings: [] });
    expect(screen.queryByTestId('order-parcels')).toBeNull();
  });

  it('mỗi kiện một dòng theo thứ tự Tubu, Thực phẩm, Hoa, kèm lịch giao riêng', () => {
    mount();
    const kinds = [...document.querySelectorAll('[data-kind]')].map((n) => n.getAttribute('data-kind'));
    expect(kinds).toEqual(['tubu', 'food', 'flower']);
    expect([...document.querySelectorAll('[data-testid="parcel-eta"]')].map((n) => n.textContent)).toEqual(['Dự kiến giao 18/12', 'Dự kiến giao 17/12', 'Giao hôm nay, khung 10:00–12:00']);
  });

  it('không nhồi nút: không có nút hỏi hỗ trợ riêng từng kiện (trang đã có khối Hỗ trợ), không vẽ lại tiến trình', () => {
    mount();
    const section = screen.getByTestId('order-parcels');
    expect(section.querySelectorAll('button')).toHaveLength(0);
    expect(section.querySelector('[data-testid="parcel-support"]')).toBeNull();
    expect(section.querySelector('ol, [data-testid="order-timeline"]')).toBeNull();
  });

  it('chạm kiện khác mở đơn đó; kiện đang xem không chạm được', () => {
    mount();
    fireEvent.click(screen.getByLabelText('Xem kiện TB101'));
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TB101');
    expect(screen.queryByLabelText('Xem kiện TB100')).toBeNull();
  });
});
