import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), navigate: vi.fn() }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: (...a: unknown[]) => mocks.get(...a) } }));
vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useNavigate: () => mocks.navigate }));

import BrandReviews from './brand-reviews';

const item = (i: number, rating = 5) => ({ id: `r${i}`, rating, comment: `Nhận xét số ${i}`, author: 'Khách A', images: [], createdAt: '2026-12-01T00:00:00Z', product: { name: `Sản phẩm ${i}`, slug: `sp-${i}` } });
const data = (over: Record<string, unknown> = {}) => ({ average: 4.76, count: 1234, distribution: { 5: 1000, 4: 200, 3: 20, 2: 10, 1: 4 }, items: [item(1), item(2, 2), item(3), item(4)], ...over });
const renderIt = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BrandReviews slug="fuwa3e" brandName="Fuwa3e" />
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue(data());
});

describe('BrandReviews Mini (tubu-w141)', () => {
  it('điểm + số đánh giá thật, ba nhận xét mới nhất; chạm "Về: …" mở đúng sản phẩm', async () => {
    renderIt();
    expect(await screen.findByText('Khách nói gì về Fuwa3e')).toBeInTheDocument();
    expect(screen.getByTestId('brand-reviews-summary').textContent).toContain('4,8 trên 5 sao · 1.234 đánh giá');
    expect(screen.getAllByTestId('brand-review')).toHaveLength(3);
    expect(screen.getByLabelText('2 trên 5 sao')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Về: Sản phẩm 1' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/product/sp-1');
  });

  it('chưa có đánh giá, không nhận xét, lỗi hay API cũ: ẩn hẳn', async () => {
    mocks.get.mockResolvedValue(data({ count: 0, items: [] }));
    const a = renderIt();
    await new Promise((r) => setTimeout(r, 20));
    expect(a.container.querySelector('[data-testid="brand-reviews"]')).toBeNull();
    a.unmount();
    mocks.get.mockRejectedValue(new Error('404'));
    const b = renderIt();
    await new Promise((r) => setTimeout(r, 20));
    expect(b.container.querySelector('[data-testid="brand-reviews"]')).toBeNull();
  });
});
