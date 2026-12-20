import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Bài hỏi "Chọn đồ sạch cho nhà bạn" (Mini App): cùng luật, cùng chữ với web /chon-do-sach.

const mocks = vi.hoisted(() => ({ coreGet: vi.fn(), addAll: vi.fn(), notify: vi.fn(), navigate: vi.fn(), flash: vi.fn(), flag: true as unknown }));
vi.mock('../services/shop-api', () => ({ fetchActiveFlashSales: mocks.flash }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div className="zaui-page">{children}</div>,
  useNavigate: () => mocks.navigate,
}));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.coreGet } }));
vi.mock('../services/cart-batch', () => ({ addAllToCart: mocks.addAll }));
vi.mock('../hooks/use-notify', () => ({ useNotify: () => ({ notify: mocks.notify }) }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../hooks/use-public-config', () => ({
  usePublicConfig: () => ({ ecoHomeQuizEnabled: mocks.flag, isLoaded: true, isPending: false, isSettled: true }),
}));

import EcoQuizPage from './eco-quiz';

const card = (id: string, price: number) => ({ id, slug: `sp-${id}`, brand: 'Tubu', name: `Món ${id}`, thumbnail: null, basePrice: price, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}`, fulfiller: { kind: 'TUBU' } });
let quiz: unknown[];

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/eco-quiz']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <EcoQuizPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const answer = (q: 'kids' | 'skin' | 'cook', label: 'Có' | 'Không') => fireEvent.click(within(screen.getByTestId(`eco-quiz-q-${q}`)).getByRole('button', { name: label }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.flag = true;
  quiz = [card('a', 120_000), card('b', 85_000), card('c', 60_000)];
  mocks.coreGet.mockImplementation(async (path: string) => {
    if (path === '/eco-home-quiz') return quiz;
    throw new Error(`đường dẫn lạ ${path}`);
  });
  mocks.addAll.mockResolvedValue({});
  mocks.flash.mockResolvedValue([]);
});

describe('EcoQuizPage (Mini App)', () => {
  it('cờ tắt: báo chưa mở, không hỏi, không gọi API', () => {
    mocks.flag = false;
    renderPage();
    expect(screen.getByText('Bài hỏi này chưa mở')).toBeTruthy();
    expect(screen.queryByTestId('eco-quiz-q-kids')).toBeNull();
    expect(mocks.coreGet).not.toHaveBeenCalled();
  });

  it('chưa đủ 3 câu thì chưa gọi API; đủ 3 câu thì gọi đúng tham số và hiện bộ 3 món với một nút thêm cả bộ', async () => {
    renderPage();
    answer('kids', 'Có');
    answer('skin', 'Không');
    expect(mocks.coreGet).not.toHaveBeenCalled();
    answer('cook', 'Có');
    const block = await screen.findByTestId('fbt');
    expect(mocks.coreGet).toHaveBeenCalledWith('/eco-home-quiz', { query: { kids: '1', skin: '0', cook: '1' } });
    expect(within(block).getAllByText('Bộ 3 món hợp nhà bạn').length).toBeGreaterThan(0);
    expect(within(block).getAllByTestId('fbt-row')).toHaveLength(3);
    expect(within(block).getAllByTestId('fbt-add')).toHaveLength(1);
  });

  it('thêm cả bộ một chạm: một lệnh lô đủ 3 món; bỏ tick một món thì lệnh chỉ còn 2', async () => {
    renderPage();
    answer('kids', 'Không');
    answer('skin', 'Không');
    answer('cook', 'Không');
    const block = await screen.findByTestId('fbt');
    fireEvent.click(within(block).getByTestId('fbt-add'));
    await waitFor(() => expect(mocks.addAll).toHaveBeenCalledTimes(1));
    expect(mocks.addAll.mock.calls[0]![0]).toEqual([
      { variationId: 'v-a', quantity: 1 },
      { variationId: 'v-b', quantity: 1 },
      { variationId: 'v-c', quantity: 1 },
    ]);
    fireEvent.click(within(block).getAllByTestId('fbt-row')[1]!);
    await waitFor(() => expect(within(block).getByTestId('fbt-add').hasAttribute('disabled')).toBe(false));
    fireEvent.click(within(block).getByTestId('fbt-add'));
    await waitFor(() => expect(mocks.addAll).toHaveBeenCalledTimes(2));
    expect(mocks.addAll.mock.calls[1]![0]).toEqual([
      { variationId: 'v-a', quantity: 1 },
      { variationId: 'v-c', quantity: 1 },
    ]);
  });

  it('món đang Giờ vàng: thêm đúng phân loại có Giờ vàng, như khối mua kèm trang sản phẩm (giỏ tính đúng giá đó)', async () => {
    mocks.flash.mockResolvedValue([
      { productSlug: 'sp-a', variationId: 'v-a-flash', flashPrice: 90_000, retailPrice: 120_000, salePrice: null, endAt: new Date(Date.now() + 3_600_000).toISOString() },
    ]);
    renderPage();
    answer('kids', 'Không');
    answer('skin', 'Không');
    answer('cook', 'Không');
    await waitFor(() => expect(screen.getAllByTestId('fbt-row')[0]!.getAttribute('data-variation-id')).toBe('v-a-flash'));
    fireEvent.click(screen.getByTestId('fbt-add'));
    await waitFor(() => expect(mocks.addAll).toHaveBeenCalledTimes(1));
    expect(mocks.addAll.mock.calls[0]![0][0]).toEqual({ variationId: 'v-a-flash', quantity: 1 });
  });

  it('vùng kết quả báo đang tải cho trình đọc màn hình', async () => {
    let release: (v: unknown) => void = () => {};
    mocks.coreGet.mockImplementation(() => new Promise((r) => (release = r)));
    renderPage();
    answer('kids', 'Có');
    answer('skin', 'Có');
    answer('cook', 'Có');
    const area = screen.getByTestId('eco-quiz-result');
    expect(area.getAttribute('aria-live')).toBe('polite');
    await waitFor(() => expect(area.getAttribute('aria-busy')).toBe('true'));
    release(quiz);
    await waitFor(() => expect(area.getAttribute('aria-busy')).toBe('false'));
  });

  it('đổi câu trả lời thì tải bộ mới và chọn hết lại', async () => {
    renderPage();
    answer('kids', 'Không');
    answer('skin', 'Không');
    answer('cook', 'Không');
    const first = await screen.findByTestId('fbt');
    fireEvent.click(within(first).getAllByTestId('fbt-row')[0]!);
    quiz = [card('x', 50_000), card('y', 70_000), card('z', 90_000)];
    answer('skin', 'Có');
    await waitFor(() => expect(mocks.coreGet).toHaveBeenLastCalledWith('/eco-home-quiz', { query: { kids: '0', skin: '1', cook: '0' } }));
    await waitFor(() => expect(screen.getAllByTestId('fbt-row')[0]!.getAttribute('data-variation-id')).toBe('v-x'));
    expect(screen.getAllByTestId('fbt-row').every((r) => r.getAttribute('aria-checked') === 'true')).toBe(true);
  });

  it('máy chủ không có món nào: báo trống kèm lối xem sản phẩm; lỗi tải: báo lỗi', async () => {
    quiz = [];
    renderPage();
    answer('kids', 'Có');
    answer('skin', 'Có');
    answer('cook', 'Có');
    expect(await screen.findByText('Chưa có đủ món hợp lúc này')).toBeTruthy();
    mocks.coreGet.mockRejectedValue(new Error('mạng'));
    answer('cook', 'Không');
    expect(await screen.findByText('Chưa tải được gợi ý')).toBeTruthy();
  });
});
