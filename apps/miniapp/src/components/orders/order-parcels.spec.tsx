import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Các kiện của lần đặt tách theo nơi giao ở Chi tiết đơn Mini App: cùng luật và chữ với web OrderParcels.

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), call: vi.fn(), chat: false, phase: 'authenticated' }));

vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useNavigate: () => mocks.navigate }));
vi.mock('../../hooks/use-public-config', () => ({ usePublicConfig: () => ({ chat: { enabled: mocks.chat } }) }));
vi.mock('../../hooks/use-auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('../../services/zmp-bridge', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), callPhone: mocks.call }));
vi.mock('../../pages/about-data', () => ({
  DEFAULT_SUPPORT: { hotline: '0984 606 774', email: null, zaloOaName: null },
  fetchSupportContact: () => Promise.resolve({ hotline: '0984 606 774', email: null, zaloOaName: null }),
}));

import { OrderParcels } from './order-parcels';

const NOW = Date.parse('2026-12-16T03:00:00Z');
const order = {
  code: 'TB100',
  status: 'SHIPPING',
  total: 300_000,
  fulfilment: { name: 'Tubu Tree' },
  parcel: { kind: 'tubu' as const, deliveryDate: null, slot: null },
  siblings: [
    { code: 'TB102', status: 'CONFIRMED', total: 90_000, fulfillerName: 'La Vie Est Belle', parcel: { kind: 'flower' as const, deliveryDate: '2026-12-16', slot: '10:00-12:00' } },
    { code: 'TB101', status: 'CONFIRMED', total: 150_000, fulfillerName: 'Chợ Deli', parcel: { kind: 'food' as const, deliveryDate: '2026-12-17', slot: null } },
  ],
};

function mount(o: Parameters<typeof OrderParcels>[0]['order'] = order) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <OrderParcels order={o} now={NOW} currentTubuEta="Dự kiến giao 18/12" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.chat = false;
  mocks.phase = 'authenticated';
});

describe('OrderParcels (Mini App)', () => {
  it('đơn không tách thì không vẽ gì', () => {
    mount({ ...order, siblings: [] });
    expect(screen.queryByTestId('order-parcels')).toBeNull();
  });

  it('ba kiện theo thứ tự Tubu, Thực phẩm, Hoa kèm lịch giao riêng', () => {
    mount();
    const kinds = [...document.querySelectorAll('[data-kind]')].map((n) => n.getAttribute('data-kind'));
    expect(kinds).toEqual(['tubu', 'food', 'flower']);
    expect([...document.querySelectorAll('[data-testid="parcel-eta"]')].map((n) => n.textContent)).toEqual(['Dự kiến giao 18/12', 'Dự kiến giao 17/12', 'Giao hoả tốc trong ngày (10:00–12:00)']);
    expect(screen.getByText('3 kiện giao riêng, mỗi kiện có mã và lịch giao riêng.')).toBeTruthy();
  });

  it('chạm kiện khác mở đơn đó; kiện đang xem không chạm được', () => {
    mount();
    fireEvent.click(screen.getByLabelText('Xem kiện TB101'));
    expect(mocks.navigate).toHaveBeenCalledWith('/order/TB101');
    expect(screen.queryByLabelText('Xem kiện TB100')).toBeNull();
  });

  it('hỗ trợ một chạm vào chat kèm mã đơn của đúng kiện khi chat bật', () => {
    mocks.chat = true;
    mount();
    fireEvent.click(screen.getByLabelText('Hỏi Tubu về kiện TB102'));
    expect(mocks.navigate).toHaveBeenCalledWith('/chat?order=TB102');
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it('chat tắt thì gọi hotline', () => {
    mount();
    fireEvent.click(screen.getByLabelText('Hỏi Tubu về kiện TB101'));
    expect(mocks.call).toHaveBeenCalledWith('0984 606 774');
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
