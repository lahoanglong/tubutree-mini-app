import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), navigate: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useNavigate: () => mocks.navigate }));
vi.mock('../../services/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));

import { RelatedGuides } from './related-guides';

const summary = (n: number) => ({ slug: `bai-${n}`, title: `Bài số ${n}`, description: '', coverImage: n === 1 ? 'https://img.test/1.jpg' : null, coverAlt: null, publishedAt: '2026-11-30T03:00:00.000Z', updatedAt: '2026-11-30T03:00:00.000Z' });

function renderBlock() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <RelatedGuides productSlug="nuoc-rua-chen" />
    </QueryClientProvider>,
  );
}

describe('RelatedGuides (trang sản phẩm Mini)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('không có bài nào thì không vẽ gì', async () => {
    mocks.get.mockResolvedValue([]);
    const { container } = renderBlock();
    await vi.waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('lỗi tải thì không vẽ gì, không báo lỗi trên trang mua hàng', async () => {
    mocks.get.mockRejectedValue(Object.assign(new Error('500'), { isHttpError: true, response: { status: 500 } }));
    const { container } = renderBlock();
    await vi.waitFor(() => expect(mocks.get).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it('hỏi đúng bài của sản phẩm, công khai không gửi phiên', async () => {
    mocks.get.mockResolvedValue([]);
    renderBlock();
    await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledWith('/articles/for-product/nuoc-rua-chen', { anonymous: true }));
  });

  it('3 bài thì 3 nút có tiêu đề, dưới tiêu đề khối "Cẩm nang liên quan"; bấm mở /guides/<slug>', async () => {
    mocks.get.mockResolvedValue([summary(1), summary(2), summary(3)]);
    renderBlock();
    expect(await screen.findByRole('heading', { level: 2, name: 'Cẩm nang liên quan' })).toBeInTheDocument();
    const rows = screen.getAllByRole('button', { name: /Bài số/ });
    expect(rows.map((r) => r.textContent)).toEqual(['Bài số 1', 'Bài số 2', 'Bài số 3']);
    fireEvent.click(rows[1]!);
    expect(mocks.navigate).toHaveBeenCalledWith('/guides/bai-2');
  });

  it('API trả quá 3 bài thì chỉ hiện 3', async () => {
    mocks.get.mockResolvedValue([1, 2, 3, 4, 5].map(summary));
    renderBlock();
    expect(await screen.findAllByRole('button', { name: /Bài số/ })).toHaveLength(3);
  });
});
