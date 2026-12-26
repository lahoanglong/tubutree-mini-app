import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// "AI lắp combo quà Tết" ở trang Bộ quà tặng (tubu-w87-01): lối vào theo cờ AI, tấm nạp lười, chọn đủ hai nhóm là gọi máy chủ, một nút thêm cả combo.

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), coreGet: vi.fn(), corePost: vi.fn(), addAll: vi.fn(), notify: vi.fn(), aiEnabled: true }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div className="zaui-page">{children}</div>,
  useNavigate: () => mocks.navigate,
}));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.coreGet, post: mocks.corePost } }));
vi.mock('../services/cart-batch', () => ({ addAllToCart: mocks.addAll }));
vi.mock('../hooks/use-notify', () => ({ useNotify: () => ({ notify: mocks.notify }) }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../hooks/use-public-config', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAiAdvisorEnabled: () => mocks.aiEnabled,
}));

import GiftCombosPage from './gift-combos';

const card = (id: string, price: number) => ({ id, slug: `sp-${id}`, brand: 'Tubu', name: `Món ${id}`, thumbnail: null, basePrice: price, salePrice: null, inStock: true, repVariationId: `v-${id}` });
const aiReply = (source: 'ai' | 'pick' = 'ai') => ({
  source,
  combos: [
    {
      id: 'partner-500k-1m-1',
      title: 'Combo Tết thanh tao',
      reason: source === 'ai' ? 'Trà và mật ong ấm áp, hợp biếu đối tác.' : null,
      items: [
        { productId: 'tra', variationId: 'v-tra', quantity: 1, product: card('tra', 245_000) },
        { productId: 'mat', variationId: 'v-mat', quantity: 2, product: card('mat', 160_000) },
      ],
      total: 565_000,
      coupon: { code: 'XANH10', discount: 50_000 },
    },
  ],
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/gift-combos']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <GiftCombosPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function openSheet() {
  renderPage();
  fireEvent.click(within(await screen.findByTestId('gift-ai-entry')).getByRole('button'));
  return screen.findByRole('group', { name: 'Tặng ai?' });
}
const choose = (group: string, label: string) => fireEvent.click(within(screen.getByRole('group', { name: group })).getByRole('button', { name: label }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.aiEnabled = true;
  mocks.coreGet.mockImplementation(async (path: string) => {
    if (path === '/bundles/gift-landing') return { combos: [], freeshipThreshold: null, giftTrialMinOrder: null };
    throw new Error(`đường dẫn lạ ${path}`);
  });
  mocks.corePost.mockResolvedValue(aiReply());
  mocks.addAll.mockResolvedValue({});
});

describe('Bộ quà tặng: AI lắp combo quà Tết (Mini App)', () => {
  it('cờ AI tắt thì không có lối vào, không gọi máy chủ', async () => {
    mocks.aiEnabled = false;
    renderPage();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByTestId('gift-ai-entry')).toBeNull();
    expect(mocks.corePost).not.toHaveBeenCalled();
  });

  it('lối vào đứng sau combo thứ ba; ít combo hơn thì sau combo cuối', async () => {
    const combo = (id: string) => ({
      id, kind: 'BUNDLE_PCT', title: `Combo ${id}`, pct: 10, endAt: new Date(Date.now() + 86_400_000).toISOString(), anchorProductId: null,
      items: [`${id}a`, `${id}b`].map((p) => ({ productId: p, variationId: `v-${p}`, maxQty: 1, addonPrice: null, inStock: true, product: card(p, 100_000) })),
    });
    const order = async (ids: string[]) => {
      mocks.coreGet.mockResolvedValue({ combos: ids.map(combo), freeshipThreshold: null, giftTrialMinOrder: null });
      const { container, unmount } = renderPage();
      await screen.findByTestId('gift-combos-list');
      const seen = Array.from(container.querySelectorAll('h3, [data-testid="gift-ai-entry"]')).map((e) => (e.tagName === 'H3' ? e.textContent : 'AI'));
      unmount();
      return seen;
    };
    expect(await order(['1', '2', '3', '4', '5'])).toEqual(['Combo 1', 'Combo 2', 'Combo 3', 'AI', 'Combo 4', 'Combo 5']);
    expect(await order(['1', '2'])).toEqual(['Combo 1', 'Combo 2', 'AI']);
  });

  it('đang tải combo thì chưa hiện lối vào (tránh chạm nhầm khi thẻ combo thế chỗ); tải lỗi thì vẫn có', async () => {
    let fail!: (e: Error) => void;
    mocks.coreGet.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    renderPage();
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByTestId('gift-ai-entry')).toBeNull();
    fail(new Error('mạng'));
    await screen.findByRole('button', { name: /Thử lại/ });
    expect(screen.getByTestId('gift-ai-entry')).toBeTruthy();
  });

  it('chưa chọn đủ hai nhóm thì chỉ có lời nhắc; chọn đủ thì POST đúng lựa chọn, công khai', async () => {
    await openSheet();
    expect(screen.getByTestId('gift-ai-status').textContent).toContain('Chọn người nhận và ngân sách');
    choose('Tặng ai?', 'Đối tác');
    expect(mocks.corePost).not.toHaveBeenCalled();
    choose('Ngân sách', '500k – 1 triệu');
    await waitFor(() => expect(mocks.corePost).toHaveBeenCalledWith('/bundles/ai-gift-combo', { recipient: 'partner', budget: '500k-1m' }, { anonymous: true }));
    expect(within(screen.getByRole('group', { name: 'Tặng ai?' })).getByRole('button', { name: 'Đối tác' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('combo hiện tổng, tên có "× 2", lý do, mã giảm giá; một nút thêm cả lô đúng số lượng', async () => {
    await openSheet();
    choose('Tặng ai?', 'Đối tác');
    choose('Ngân sách', '500k – 1 triệu');
    const list = await screen.findByTestId('gift-ai-list');
    expect(within(list).getByRole('heading', { level: 3 }).textContent).toBe('Combo Tết thanh tao');
    expect(list.textContent).toContain('565.000đ');
    expect(list.textContent).toContain('Món mat × 2');
    expect(list.textContent).toContain('Trà và mật ong ấm áp, hợp biếu đối tác.');
    expect(within(list).getByTestId('gift-ai-coupon').textContent).toBe('Nhập mã XANH10 khi thanh toán để giảm thêm 50.000đ');
    expect(within(list).queryByText('Xem từng món')).toBeNull();
    const buttons = within(list).getAllByRole('button');
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    await waitFor(() =>
      expect(mocks.addAll).toHaveBeenCalledWith([
        { variationId: 'v-tra', quantity: 1 },
        { variationId: 'v-mat', quantity: 2 },
      ]),
    );
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith({ type: 'success', text: expect.any(String) }));
  });

  it('máy chủ dùng bộ chọn dự phòng thì nói thật "AI đang bận"', async () => {
    mocks.corePost.mockResolvedValue(aiReply('pick'));
    await openSheet();
    choose('Tặng ai?', 'Gia đình');
    choose('Ngân sách', 'Dưới 500k');
    await screen.findByTestId('gift-ai-list');
    expect(screen.getByTestId('gift-ai-status').textContent).toBe('AI đang bận, Tubu gợi ý theo món bán chạy.');
  });

  it('lỗi mạng thì khối lỗi có "Thử lại"; không combo hợp thì lời mời đổi mức', async () => {
    mocks.corePost.mockRejectedValueOnce(new Error('mạng'));
    await openSheet();
    choose('Tặng ai?', 'Đồng nghiệp');
    choose('Ngân sách', 'Trên 1 triệu');
    const retry = await screen.findByRole('button', { name: /Thử lại/ });
    mocks.corePost.mockResolvedValue({ combos: [], source: 'pick' });
    fireEvent.click(retry);
    await screen.findByText('Chưa lắp được combo hợp mức này. Bạn thử mức khác nhé.');
  });
});
