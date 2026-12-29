import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ phase: 'guest', getSubscriptions: vi.fn() }));
vi.mock('../hooks/use-auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('../services/subscriptions-api', () => ({ getSubscriptions: mocks.getSubscriptions }));

import SubscriptionsRedirect from './subscriptions-redirect';

function Landed() {
  const location = useLocation();
  return <output data-testid="landed" data-type={useNavigationType()}>{`${location.pathname}${location.search}`}</output>;
}

const tree = (qc: QueryClient) => (
  <QueryClientProvider client={qc}>
    <MemoryRouter initialEntries={['/subscriptions?utm_source=zns']}>
      <Routes>
        <Route path="/subscriptions" element={<SubscriptionsRedirect />} />
        <Route path="*" element={<Landed />} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>
);
const open = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { qc, ...render(tree(qc)) };
};

describe('link cũ /subscriptions khi Mini App ẩn đặt định kỳ', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.phase = 'guest';
    mocks.getSubscriptions.mockResolvedValue([]);
  });

  it.each(['guest', 'unavailable'])('%s: về Trang chủ ngay, thay mục lịch sử, không hỏi danh sách gói', (phase) => {
    mocks.phase = phase;
    open();
    expect(screen.getByTestId('landed').textContent).toBe('/');
    expect(screen.getByTestId('landed')).toHaveAttribute('data-type', 'REPLACE');
    expect(mocks.getSubscriptions).not.toHaveBeenCalled();
  });

  it('đã đăng nhập mà chưa có gói, hoặc chỉ còn gói đã huỷ: về Trang chủ', async () => {
    mocks.phase = 'authenticated';
    mocks.getSubscriptions.mockResolvedValue([{ status: 'CANCELLED' }]);
    open();
    expect((await screen.findByTestId('landed')).textContent).toBe('/');
  });

  it.each(['ACTIVE', 'PAUSED'])('khách có gói %s đặt trên web: tới tab Định kỳ của Đơn hàng để xem và huỷ', async (status) => {
    mocks.phase = 'authenticated';
    mocks.getSubscriptions.mockResolvedValue([{ status }]);
    open();
    expect((await screen.findByTestId('landed')).textContent).toBe('/orders?tab=subscriptions');
    expect(screen.getByTestId('landed')).toHaveAttribute('data-type', 'REPLACE');
  });

  it('không tải được danh sách gói: về Trang chủ, không kẹt màn chờ', async () => {
    mocks.phase = 'authenticated';
    mocks.getSubscriptions.mockRejectedValue(new Error('500'));
    open();
    expect((await screen.findByTestId('landed')).textContent).toBe('/');
  });

  it('đang khôi phục phiên: có khung chờ (không trắng trang), biết phiên rồi mới chuyển', () => {
    mocks.phase = 'loading';
    const { qc, rerender } = open();
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByTestId('landed')).toBeNull();
    mocks.phase = 'guest';
    rerender(tree(qc));
    expect(screen.getByTestId('landed').textContent).toBe('/');
  });

  it('app.tsx: chỉ nạp trang Mua xoay vòng khi cờ bật (bản build không có chunk trang đó), cờ tắt thì route là trang chuyển hướng', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'components', 'app.tsx'), 'utf8');
    expect(src).toContain("const SubscriptionsPage = SUBSCRIPTIONS_IN_MINIAPP ? lazy(() => import('../pages/subscriptions')) : lazy(() => import('../pages/subscriptions-redirect'));");
    expect(src).toContain('<Route path="/subscriptions" element={<RouteShell><SubscriptionsPage /></RouteShell>} />');
  });
});
