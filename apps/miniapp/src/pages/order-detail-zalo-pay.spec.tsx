import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchOrder: vi.fn(),
  navigate: vi.fn(),
  zaloConfig: vi.fn(),
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useParams: () => ({ code: 'TT001' }),
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/orders/TT001', search: '', state: null }),
  useSnackbar: () => ({ openSnackbar: vi.fn(), closeSnackbar: vi.fn() }),
}));
vi.mock('zmp-sdk/apis', () => ({ openWebview: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../services/payment-api', () => ({ getZaloCheckoutConfig: mocks.zaloConfig }));
vi.mock('../services/shop-api', () => ({
  fetchOrder: mocks.fetchOrder,
  fetchOrders: vi.fn().mockResolvedValue({ data: [], meta: { page: 1, limit: 1, total: 0 } }),
  getPublicConfig: vi.fn().mockResolvedValue({}),
  fetchMyReturns: vi.fn().mockResolvedValue([]),
  cancelOrder: vi.fn(),
  fetchMyRefunds: vi.fn().mockResolvedValue([]),
  fetchRefundBank: vi.fn(),
  chooseRefundDestination: vi.fn(),
  requestReturn: vi.fn(),
  addToCart: vi.fn(),
  repurchaseOrder: vi.fn(),
  getCart: vi.fn().mockResolvedValue({ items: [] }),
}));
vi.mock('../services/zmp-bridge', () => ({
  hasOA: false,
  openOAChat: vi.fn(),
  openExternal: vi.fn(),
  followOA: vi.fn(),
  requestNotifyPermission: vi.fn(),
  getOaPromptState: vi.fn().mockResolvedValue({ promptSeen: true, followed: true }),
  setOaPromptState: vi.fn(),
  shouldShowFollowOaPrompt: () => false,
}));
vi.mock('../store/auth', () => {
  const state = { status: 'authenticated', user: { id: 'u1' } };
  return { useAuthStore: (sel?: (s: typeof state) => unknown) => (sel ? sel(state) : state) };
});
vi.mock('../components/image-upload', () => ({ MultiImageUpload: () => null }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import OrderDetailPage from './order-detail';

const ORDER = {
  id: 'o1', code: 'TT001', status: 'PENDING_PAYMENT', paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID', createdAt: '2026-11-17T03:00:00.000Z',
  paymentDeadline: new Date(Date.now() + 3_600_000).toISOString(),
  subtotal: 100_000, discount: 0, pointsUsed: 0, pointsEarned: 0, shippingFee: 20_000, total: 120_000, hasRecyclingPickup: false,
  shippingAddress: { recipient: 'Ánh', phone: '0911111111', street: '1 Lê Lợi', ward: 'Phường Bến Nghé', province: 'TP. Hồ Chí Minh' },
  items: [{ id: 'oi1', productName: 'Xà bông thảo mộc', variationName: 'Sả', productSlug: 'xa-bong', quantity: 2, total: 100_000, backorderedQty: 0 }],
};

async function renderWith(order: Record<string, unknown>) {
  mocks.fetchOrder.mockResolvedValue(order);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <OrderDetailPage />
    </QueryClientProvider>,
  );
  await screen.findAllByText(/TT001/);
}

describe('Chi tiết đơn Mini: nút Thanh toán ngay cho đơn ZALOPAY chưa trả', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.zaloConfig.mockResolvedValue({ enabled: true });
  });

  it('cổng Zalo bật: có nút, bấm mở màn thanh toán Zalo (không phải màn chuyển khoản)', async () => {
    await renderWith(ORDER);
    const btn = await screen.findByRole('button', { name: /Thanh toán ngay/ });
    fireEvent.click(btn);
    expect(mocks.navigate).toHaveBeenCalledWith('/zalo-payment/TT001');
  });

  it('cổng Zalo tắt: không có nút Thanh toán ngay', async () => {
    mocks.zaloConfig.mockResolvedValue({ enabled: false });
    await renderWith(ORDER);
    await waitFor(() => expect(mocks.zaloConfig).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Thanh toán ngay/ })).toBeNull();
  });

  it('đơn COD: không hỏi cấu hình cổng Zalo', async () => {
    await renderWith({ ...ORDER, paymentMethod: 'COD', status: 'CONFIRMED' });
    expect(mocks.zaloConfig).not.toHaveBeenCalled();
  });
});
