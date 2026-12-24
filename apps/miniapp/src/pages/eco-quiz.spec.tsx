import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Bài hỏi "Chọn đồ sạch cho nhà bạn" (Mini App): cùng luật, cùng chữ với web /chon-do-sach. Kết quả là một ComboCard, không dùng khối Mua kèm.

const mocks = vi.hoisted(() => ({ coreGet: vi.fn(), addAll: vi.fn(), notify: vi.fn(), navigate: vi.fn(), flash: vi.fn(), cart: vi.fn(), flag: true as unknown }));
vi.mock('../services/shop-api', () => ({ fetchActiveFlashSales: mocks.flash, getCart: mocks.cart }));
vi.mock('../hooks/use-auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
// Suất còn lại đã trộn sẵn trong dữ liệu Giờ vàng giả: không gọi /flash-sales/me/allowance.
vi.mock('../hooks/use-flash-allowance', () => ({ useFlashAllowance: (f: unknown[] | undefined) => f ?? [] }));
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
const addButton = () => within(screen.getByTestId('eco-quiz-result')).getByRole('button', { name: /^Thêm cả combo/ });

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
  mocks.cart.mockResolvedValue({ items: [] });
});

describe('EcoQuizPage (Mini App)', () => {
  it('cờ tắt: báo chưa mở, không hỏi, không gọi API', () => {
    mocks.flag = false;
    renderPage();
    expect(screen.getByText('Bài hỏi này chưa mở')).toBeTruthy();
    expect(screen.queryByTestId('eco-quiz-q-kids')).toBeNull();
    expect(mocks.coreGet).not.toHaveBeenCalled();
  });

  it('chưa đủ 3 câu thì chưa gọi API; đủ 3 câu thì gọi đúng tham số và hiện một thẻ bộ 3 món với đúng một nút thêm', async () => {
    renderPage();
    answer('kids', 'Có');
    answer('skin', 'Không');
    expect(mocks.coreGet).not.toHaveBeenCalled();
    answer('cook', 'Có');
    await screen.findByText('Bộ 3 món hợp với nhà bạn');
    expect(mocks.coreGet).toHaveBeenCalledWith('/eco-home-quiz', { query: { kids: '1', skin: '0', cook: '1' } });
    const area = screen.getByTestId('eco-quiz-result');
    expect(within(area).getAllByTestId('combo-thumb')).toHaveLength(3);
    expect(within(area).getAllByRole('button')).toHaveLength(1);
    expect(addButton().getAttribute('aria-label')).toBe('Thêm cả combo Bộ 3 món hợp với nhà bạn, 3 món, 265.000đ');
  });

  it('thêm cả bộ một chạm: một lệnh lô đủ 3 món, báo đã thêm', async () => {
    renderPage();
    answer('kids', 'Không');
    answer('skin', 'Không');
    answer('cook', 'Không');
    await screen.findByText('Bộ 3 món hợp với nhà bạn');
    fireEvent.click(addButton());
    await waitFor(() => expect(mocks.addAll).toHaveBeenCalledTimes(1));
    expect(mocks.addAll.mock.calls[0]![0]).toEqual([
      { variationId: 'v-a', quantity: 1 },
      { variationId: 'v-b', quantity: 1 },
      { variationId: 'v-c', quantity: 1 },
    ]);
    await waitFor(() => expect(JSON.stringify(mocks.notify.mock.calls)).toContain('Đã thêm 3 món vào giỏ'));
  });

  it('món đang Giờ vàng: thêm đúng phân loại có Giờ vàng và tổng trên nút theo giá Giờ vàng (giỏ tính đúng số đó)', async () => {
    mocks.flash.mockResolvedValue([
      { productSlug: 'sp-a', variationId: 'v-a-flash', flashPrice: 90_000, retailPrice: 120_000, salePrice: null, endAt: new Date(Date.now() + 3_600_000).toISOString() },
    ]);
    renderPage();
    answer('kids', 'Không');
    answer('skin', 'Không');
    answer('cook', 'Không');
    await waitFor(() => expect(addButton().getAttribute('aria-label')).toContain('235.000đ'));
    fireEvent.click(addButton());
    await waitFor(() => expect(mocks.addAll).toHaveBeenCalledTimes(1));
    expect(mocks.addAll.mock.calls[0]![0][0]).toEqual({ variationId: 'v-a-flash', quantity: 1 });
  });

  it('món Giờ vàng mà phân loại đó đã có trong giỏ thì không vào bộ (thêm nữa có thể vượt suất, tổng sẽ lệch giỏ)', async () => {
    mocks.flash.mockResolvedValue([
      { productSlug: 'sp-a', variationId: 'v-a-flash', flashPrice: 90_000, retailPrice: 120_000, salePrice: null, perUserLimit: 1, endAt: new Date(Date.now() + 3_600_000).toISOString() },
    ]);
    mocks.cart.mockResolvedValue({ items: [{ variationId: 'v-a-flash', quantity: 1 }] });
    renderPage();
    answer('kids', 'Không');
    answer('skin', 'Không');
    answer('cook', 'Không');
    await waitFor(() => expect(screen.queryByText('Bộ 2 món hợp với nhà bạn')).toBeTruthy());
    fireEvent.click(addButton());
    await waitFor(() => expect(mocks.addAll).toHaveBeenCalledTimes(1));
    expect(mocks.addAll.mock.calls[0]![0]).toEqual([
      { variationId: 'v-b', quantity: 1 },
      { variationId: 'v-c', quantity: 1 },
    ]);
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

  it('đổi câu trả lời thì tải bộ mới', async () => {
    renderPage();
    answer('kids', 'Không');
    answer('skin', 'Không');
    answer('cook', 'Không');
    await screen.findByText('Bộ 3 món hợp với nhà bạn');
    quiz = [card('x', 50_000), card('y', 70_000)];
    answer('skin', 'Có');
    await waitFor(() => expect(mocks.coreGet).toHaveBeenLastCalledWith('/eco-home-quiz', { query: { kids: '0', skin: '1', cook: '0' } }));
    expect(await screen.findByText('Bộ 2 món hợp với nhà bạn')).toBeTruthy();
  });

  it('máy chủ không đủ món: báo trống kèm lối xem sản phẩm; lỗi tải: báo lỗi', async () => {
    quiz = [card('a', 100_000)];
    renderPage();
    answer('kids', 'Có');
    answer('skin', 'Có');
    answer('cook', 'Có');
    expect(await screen.findByText('Chưa đủ món phù hợp lúc này')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Xem sản phẩm' }));
    mocks.coreGet.mockRejectedValue(new Error('mạng'));
    answer('cook', 'Không');
    expect(await screen.findByText('Chưa tải được gợi ý')).toBeTruthy();
  });
});
