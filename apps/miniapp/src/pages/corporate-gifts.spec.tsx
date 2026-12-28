import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as baseRender, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ cfg: {} as Record<string, unknown>, get: vi.fn(), post: vi.fn(), notify: vi.fn(), navigate: vi.fn() }));
const render = (ui: ReactNode) => baseRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/corporate-gifts' }),
}));
vi.mock('../components/ui/page-header', () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock('../hooks/use-public-config', () => ({ usePublicConfig: () => mocks.cfg }));
vi.mock('../hooks/use-notify', () => ({ useNotify: () => ({ notify: mocks.notify }) }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));

import CorporateGiftsPage from './corporate-gifts';

const TIERS = [
  { minQty: 20, discountPct: 5 },
  { minQty: 50, discountPct: 8 },
  { minQty: 100, discountPct: 12 },
  { minQty: 300, discountPct: 15 },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cfg = { isSettled: true, b2bGifting: { tiers: TIERS } };
  mocks.get.mockResolvedValue({ combos: [{ items: [{ productId: 'a', product: { id: 'a', name: 'Quà a', thumbnail: 'https://x/a.jpg' } }] }] });
});

describe('/corporate-gifts', () => {
  it('có ảnh quà; 3 nút loại quà đứng ngoài khối "Thông tin công ty"', async () => {
    render(<CorporateGiftsPage />);
    expect(await screen.findByRole('img', { name: 'Quà a' })).toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Loại quà' });
    expect(group.closest('section[aria-labelledby="b2b-form-h"]')).toBeNull();
  });

  it('cờ tắt: đúng màn "không tìm thấy trang", không lộ tên trang', () => {
    mocks.cfg = { isSettled: true };
    const { container } = render(<CorporateGiftsPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Không tìm thấy trang');
    expect(container.textContent).not.toMatch(/doanh nghiệp/i);
  });

  it('chưa đọc xong cấu hình: chỉ có khung chờ, chưa hiện tên trang', () => {
    mocks.cfg = { isSettled: false };
    const { container } = render(<CorporateGiftsPage />);
    expect(container.textContent).not.toMatch(/doanh nghiệp/i);
  });

  it('gõ số phần quà thì hiện đúng mức; gửi xong hiện mức máy chủ trả', async () => {
    mocks.post.mockResolvedValue({ id: 'a', discountPct: 8 });
    render(<CorporateGiftsPage />);
    fireEvent.change(screen.getByLabelText('Số phần quà'), { target: { value: '99' } });
    expect(screen.getByTestId('b2b-qty-hint')).toHaveTextContent('99 phần được giảm 8%');
    fireEvent.click(screen.getByTestId('b2b-submit'));
    expect(mocks.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Tên công ty'), { target: { value: 'Lá Xanh' } });
    fireEvent.change(screen.getByLabelText('Số điện thoại'), { target: { value: '+84 901 234 567' } });
    fireEvent.click(screen.getByTestId('b2b-submit'));
    await waitFor(() => expect(screen.getByTestId('b2b-done')).toHaveTextContent('giảm 8%'));
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith('/b2b-gifting/inquiries', expect.objectContaining({ companyName: 'Lá Xanh', phone: '0901234567', quantity: 99, source: 'miniapp' }));
  });
});
