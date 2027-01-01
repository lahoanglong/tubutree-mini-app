import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Trang Bộ quà tặng & combo khởi đầu (Mini App): cùng dữ liệu và luật với web /bo-qua-tang.

const mocks = vi.hoisted(() => ({ navigate: vi.fn(), coreGet: vi.fn(), addAll: vi.fn(), notify: vi.fn(), share: vi.fn(), referralCode: 'CTV123' as string | null }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div className="zaui-page">{children}</div>,
  useNavigate: () => mocks.navigate,
}));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.coreGet } }));
vi.mock('../services/cart-batch', () => ({ addAllToCart: mocks.addAll }));
vi.mock('../hooks/use-notify', () => ({ useNotify: () => ({ notify: mocks.notify }) }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../components/share-sheet', () => ({ useShareWithFallback: () => mocks.share }));
vi.mock('../store/auth', () => {
  const state = () => ({ status: 'authenticated', user: mocks.referralCode ? { referralCode: mocks.referralCode } : { referralCode: null } });
  return { useAuthStore: (sel?: (s: ReturnType<typeof state>) => unknown) => (sel ? sel(state()) : state()) };
});

import GiftCombosPage from './gift-combos';
import { OrderingPausedContext } from '../components/consult/ordering-paused';

const card = (id: string, price: number) => ({ id, slug: `sp-${id}`, brand: 'Tubu', name: `Sản phẩm ${id}`, thumbnail: null, basePrice: price, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}` });
const combo = (id: string, a: [string, number], b: [string, number], pct = 10) => ({
  id, kind: 'BUNDLE_PCT', title: `Combo ${id}`, pct, endAt: new Date(Date.now() + 86_400_000).toISOString(), anchorProductId: null,
  items: [a, b].map(([pid, price]) => ({ productId: pid, variationId: `v-${pid}`, maxQty: 1, addonPrice: null, inStock: true, product: card(pid, price) })),
});
let landing: Record<string, unknown>;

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
// Chữ hiện ra trên nút là "+ Thêm"; nút thêm cả bộ tìm theo tên đọc "Thêm cả combo …".
const addAllButtons = () => screen.getAllByRole('button', { name: /^Thêm cả combo/ });

beforeEach(() => {
  vi.clearAllMocks();
  landing = {
    combos: [combo('c1', ['a', 120_000], ['b', 85_000]), combo('c2', ['c', 300_000], ['d', 100_000], 15)],
    freeshipThreshold: 199_000,
    giftTrialMinOrder: 299_000,
  };
  mocks.coreGet.mockImplementation(async (path: string) => {
    if (path === '/bundles/gift-landing') return landing;
    throw new Error(`đường dẫn lạ ${path}`);
  });
  mocks.addAll.mockResolvedValue({});
});

describe('GiftCombosPage (Mini App): chia sẻ thẻ Zalo kèm mã giới thiệu (tubu-w119)', () => {
  it('nút chia sẻ ở đầu trang: thẻ có tên, lời mời, ảnh món đầu; link /gift-combos kèm mã của người chia sẻ, chép dự phòng là link zalo.me đủ mã', async () => {
    const c1 = combo('c1', ['a', 120_000], ['b', 85_000]);
    c1.items[0]!.product = { ...c1.items[0]!.product, thumbnail: 'https://img.test/a.jpg' } as never;
    landing = { ...landing, combos: [c1] };
    renderPage();
    await screen.findByTestId('gift-combos-list');
    fireEvent.click(screen.getByRole('button', { name: 'Chia sẻ Bộ quà tặng' }));
    await waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    const [params, fallback] = mocks.share.mock.calls[0]!;
    expect(params).toMatchObject({ title: 'Bộ quà tặng & combo khởi đầu', thumbnail: 'https://img.test/a.jpg', path: '/gift-combos?ref=CTV123' });
    expect(String(params.description).length).toBeGreaterThan(0);
    expect(fallback).toMatch(/^https:\/\/zalo\.me\/s\/\d+\/gift-combos\?ref=CTV123$/);
  });

  it('khách chưa có mã: link thường, không đứng tên mã nào; bấm đúp chỉ chia sẻ một lần', async () => {
    mocks.referralCode = null;
    renderPage();
    const btn = await screen.findByRole('button', { name: 'Chia sẻ Bộ quà tặng' });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(mocks.share).toHaveBeenCalled());
    expect(mocks.share).toHaveBeenCalledTimes(1);
    expect(mocks.share.mock.calls[0]![0].path).toBe('/gift-combos');
    mocks.referralCode = 'CTV123';
  });
});

describe('GiftCombosPage (Mini App)', () => {
  it('h1 tiêu đề, mỗi combo một thẻ với giá cả bộ tính từ giá thật của món', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Bộ quà tặng & combo khởi đầu' })).toBeTruthy();
    const list = await screen.findByTestId('gift-combos-list');
    expect(within(list).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Combo c1', 'Combo c2']);
    expect(list.textContent).toContain('184.500đ');
    expect(list.textContent).toContain('Tiết kiệm 20.500đ');
    expect(list.textContent).toContain('340.000đ');
    expect(list.style.fontVariantNumeric).toBe('tabular-nums');
    expect(mocks.coreGet).toHaveBeenCalledWith('/bundles/gift-landing', { anonymous: true });
  });

  it('hai mốc đọc từ máy chủ; mốc null thì không hứa', async () => {
    landing.giftTrialMinOrder = null;
    landing.freeshipThreshold = 250_000;
    renderPage();
    await screen.findByTestId('gift-combos-list');
    expect(screen.getAllByTestId('gift-combos-callout').map((el) => el.textContent)).toEqual(['Miễn phí giao hàng từ 250.000đ']);
  });

  it('tạm ngưng đặt hàng: câu dẫn và thẻ chia sẻ bỏ vế "thêm vào giỏ một chạm"; mở bán thì còn', async () => {
    const open = renderPage();
    await screen.findByTestId('gift-combos-list');
    expect(screen.getByText('Combo xanh chọn sẵn, giá cả bộ đã giảm, thêm vào giỏ một chạm.')).toBeTruthy();
    open.unmount();
    render(
      <OrderingPausedContext.Provider value={true}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter initialEntries={['/gift-combos']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <GiftCombosPage />
          </MemoryRouter>
        </QueryClientProvider>
      </OrderingPausedContext.Provider>,
    );
    await screen.findByTestId('gift-combos-list');
    expect(screen.getByText('Combo xanh chọn sẵn, giá cả bộ đã giảm.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Chia sẻ Bộ quà tặng' }));
    await waitFor(() => expect(mocks.share).toHaveBeenCalled());
    expect(mocks.share.mock.calls[0]![0].description).toBe('Bộ quà tặng và combo khởi đầu sống xanh của Tubu Tree: giá cả bộ đã giảm.');
  });

  it('tạm ngưng đặt hàng: không còn mốc miễn phí giao và quà 0đ', async () => {
    render(
      <OrderingPausedContext.Provider value={true}>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter initialEntries={['/gift-combos']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <GiftCombosPage />
          </MemoryRouter>
        </QueryClientProvider>
      </OrderingPausedContext.Provider>,
    );
    await screen.findByTestId('gift-combos-list');
    expect(screen.queryAllByTestId('gift-combos-callout')).toHaveLength(0);
  });

  it('"Thêm cả combo" một chạm thêm đúng món của combo đó và báo thành công', async () => {
    renderPage();
    await screen.findByTestId('gift-combos-list');
    fireEvent.click(addAllButtons()[1]!);
    await waitFor(() => expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v-c', quantity: 1 }, { variationId: 'v-d', quantity: 1 }]));
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', text: 'Đã thêm cả combo vào giỏ' })));
  });

  it('sau khi thêm: ngay dưới thẻ vừa bấm là câu còn thiếu tới Miễn phí giao hàng, đọc từ giỏ máy chủ trả về', async () => {
    mocks.addAll.mockResolvedValue({ items: [{ stock: 5, total: 150_000 }], freeship: false, freeshipThreshold: 199_000 });
    renderPage();
    await screen.findByTestId('gift-combos-list');
    fireEvent.click(addAllButtons()[1]!);
    const cues = screen.getAllByTestId('gift-combos-cue');
    await waitFor(() => expect(cues[1]!.textContent).toBe('Mua thêm 49.000đ để được Miễn phí giao hàng'));
    expect(cues[0]!.textContent).toBe('');
    expect(cues[1]!.getAttribute('role')).toBe('status');
  });

  it('đủ Miễn phí giao hàng, còn mốc quà: câu nói số còn thiếu tới quà dùng thử 0đ; lần thêm sau xoá câu cũ', async () => {
    const giftTrial = { base: 220_000, minOrder: 299_000, nextMinOrder: 299_000, shortfall: 79_000, options: [{ variationId: 'g1' }], selectedVariationId: null, declined: false };
    mocks.addAll.mockResolvedValueOnce({ items: [{ stock: 5, total: 220_000 }], freeship: true, freeshipThreshold: 199_000, giftTrial });
    renderPage();
    await screen.findByTestId('gift-combos-list');
    fireEvent.click(addAllButtons()[0]!);
    const cues = screen.getAllByTestId('gift-combos-cue');
    await waitFor(() => expect(cues[0]!.textContent).toBe('🎁 Thêm 79.000đ để nhận quà dùng thử 0đ'));
    mocks.addAll.mockResolvedValueOnce({});
    fireEvent.click(addAllButtons()[1]!);
    await waitFor(() => expect(mocks.addAll).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(cues[0]!.textContent).toBe(''));
    expect(cues[1]!.textContent).toBe('');
  });

  it('"Tiết kiệm" là số máy chủ (cùng hàm giỏ trừ): bộ bị kẹp trần hứa đúng số kẹp, nhãn % là mức thật', async () => {
    landing.combos = [{ ...combo('c1', ['a', 120_000], ['b', 85_000], 50), saving: 30_000 }];
    renderPage();
    const list = await screen.findByTestId('gift-combos-list');
    expect(list.textContent).toContain('Tiết kiệm 30.000đ');
    expect(list.textContent).toContain('175.000đ');
    expect(list.textContent).not.toContain('Combo -');
    // Giỏ cắt phần giảm theo dòng, không theo %: thẻ không ghi giá trong bộ của từng món.
    const lines = screen.getAllByTestId('combo-item-price').map((r) => r.textContent!);
    expect(lines[0]).toContain('120.000đ');
    expect(lines[0]).not.toContain('60.000đ');
  });

  it('số máy chủ khớp phép % từng món: thẻ ghi giá lẻ và giá trong bộ của từng món (cộng lại bằng giá cả bộ)', async () => {
    landing.combos = [{ ...combo('c1', ['a', 120_000], ['b', 85_000], 10), saving: 20_500 }];
    renderPage();
    await screen.findByTestId('gift-combos-list');
    const rows = screen.getAllByTestId('combo-item-price').map((r) => r.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('108.000đ');
    expect(rows[1]).toContain('76.500đ');
  });

  it('0 combo: trạng thái trống, nút sang trang Sản phẩm; hai mốc vẫn hiện', async () => {
    landing.combos = [];
    renderPage();
    expect(await screen.findByText('Chưa có combo nào đang mở bán')).toBeTruthy();
    expect(screen.getAllByTestId('gift-combos-callout')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Xem sản phẩm khác' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/browse');
  });

  it('tải lỗi: báo lỗi kèm Thử lại, không vẽ danh sách', async () => {
    mocks.coreGet.mockRejectedValue(new Error('down'));
    renderPage();
    expect(await screen.findByRole('button', { name: 'Thử lại' })).toBeTruthy();
    expect(screen.queryByTestId('gift-combos-list')).toBeNull();
  });
});
