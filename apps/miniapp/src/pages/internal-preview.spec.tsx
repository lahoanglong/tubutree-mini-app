import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), authStatus: 'authenticated' as string }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/internal-preview', search: '', state: null }),
}));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('../store/auth', () => ({ useAuthStore: (sel: (s: { status: string }) => unknown) => sel({ status: mocks.authStatus }) }));
vi.mock('../components/ui/product-card', () => ({ ProductCard: ({ product }: { product: { name: string } }) => <div data-testid="product-card">{product.name}</div> }));

import InternalPreviewPage from './internal-preview';

const card = (id: string, name: string) => ({ id, slug: `sp-${id}`, brand: 'Tubu', name, thumbnail: null, basePrice: 100000, salePrice: null, isFeatured: false, inStock: true });
const serve = (status: { eligible: boolean; zones: string[] }, byZone: Record<string, unknown[]> = {}) =>
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/zones/internal-preview') return status;
    const m = /^\/zones\/internal-preview\/([a-z]+)\/products$/.exec(path);
    if (m) return { data: byZone[m[1]!] ?? [], page: 1, limit: 24, total: 0, totalPages: 0 };
    throw new Error(`lời gọi lạ ${path}`);
  });
const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <InternalPreviewPage />
    </QueryClientProvider>,
  );

describe('Mini App: Thử nghiệm nội bộ', () => {
  beforeEach(() => {
    mocks.authStatus = 'authenticated';
    mocks.get.mockReset();
  });
  it('khách chưa đăng nhập: không gọi API nào', async () => {
    mocks.authStatus = 'guest';
    renderPage();
    await new Promise((r) => setTimeout(r, 30));
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it('không có quyền: trang trống, không gọi API lấy hàng', async () => {
    serve({ eligible: false, zones: [] });
    renderPage();
    expect(await screen.findByText('Chưa có khu nào để thử nghiệm.')).toBeTruthy();
    expect(mocks.get.mock.calls.map((x) => x[0])).toEqual(['/zones/internal-preview']);
  });
  it('có quyền, một khu: hiện hàng, không có thanh chọn khu', async () => {
    serve({ eligible: true, zones: ['food'] }, { food: [card('a', 'Cá thu một nắng')] });
    renderPage();
    expect(await screen.findByText('Cá thu một nắng')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Hoa' })).toBeNull();
  });
  it('có quyền, hai khu: đổi khu thì đổi hàng', async () => {
    serve({ eligible: true, zones: ['food', 'flower'] }, { food: [card('a', 'Cá thu một nắng')], flower: [card('b', 'Bó hồng đỏ')] });
    renderPage();
    expect(await screen.findByText('Cá thu một nắng')).toBeTruthy();
    fireEvent.click(screen.getByText('Hoa'));
    await waitFor(() => expect(screen.getByText('Bó hồng đỏ')).toBeTruthy());
  });
});
