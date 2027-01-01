import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FbtBundle, FbtLine } from '@tubutree/app-core/commerce/frequently-bought';
import { frequentlyBoughtSummary } from '@tubutree/app-core/commerce/frequently-bought';

const mocks = vi.hoisted(() => ({ notify: vi.fn(), addAll: vi.fn(), haptic: vi.fn(), feedback: vi.fn() }));

vi.mock('zmp-ui', async (orig) => ({ ...(await orig<Record<string, unknown>>()), useNavigate: () => vi.fn() }));
vi.mock('../../utils/haptic', () => ({ haptic: mocks.haptic }));
vi.mock('../../utils/cart-feedback', () => ({ playCartFeedback: mocks.feedback }));
vi.mock('../../hooks/use-notify', () => ({ useNotify: () => ({ notify: mocks.notify }) }));
vi.mock('../../services/cart-batch', () => ({ addAllToCart: mocks.addAll }));

import { PdpFbt, useFbtCartProductIds } from './pdp-fbt';
import { OrderingPausedContext } from '../consult/ordering-paused';

const line = (n: number, over: Partial<FbtLine> = {}): FbtLine => ({
  key: `v${n}`, productId: `p${n}`, slug: `sp-${n}`, variationId: `v${n}`, name: `Món ${n}`, thumbnail: null, price: 50_000, compareAt: null, isCurrent: n === 0, ...over,
});
const bundleOf = (lines: FbtLine[]): FbtBundle => ({ lines, ...frequentlyBoughtSummary(lines, new Set(lines.map((l) => l.key))) });
const BUNDLE = bundleOf([line(0), line(1), line(2)]);

function renderHost(bundle: FbtBundle = BUNDLE) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const ui = (b: FbtBundle) => (
    <QueryClientProvider client={qc}>
      <PdpFbt bundle={b} />
    </QueryClientProvider>
  );
  const out = render(ui(bundle));
  return { ...out, qc, rerenderWith: (b: FbtBundle) => out.rerender(ui(b)) };
}

const addBtn = (n: number) => screen.getByRole('button', { name: `Thêm Món ${n}, 50.000đ vào giỏ` });
const doneBtn = (n: number) => screen.getByRole('button', { name: `Đã thêm Món ${n} vào giỏ` });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.addAll.mockResolvedValue({});
});

describe('PdpFbt: mỗi nút "+" thêm đúng một món', () => {
  it('món đang xem không phải ô; bấm "+" của món 1: một lệnh chỉ có biến thể món đó (SL 1), báo "Đã thêm vào giỏ", chấm bay từ nút của ô đó', async () => {
    renderHost();
    expect(screen.getAllByTestId('fbt-row')).toHaveLength(2);
    expect(screen.queryByText('Món 0')).toBeNull();
    fireEvent.click(addBtn(1));
    await waitFor(() => expect(mocks.addAll).toHaveBeenCalledWith([{ variationId: 'v1', quantity: 1 }]));
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith({ type: 'success', text: 'Đã thêm vào giỏ' }));
    const tile = screen.getAllByTestId('fbt-row').find((el) => el.dataset.slug === 'sp-1')!;
    expect(mocks.feedback).toHaveBeenCalledWith(tile.querySelector('[data-testid="fbt-add"]'));
  });

  it('thêm xong: ô đó thành dấu ✓ và khoá; ô còn lại vẫn thêm được và chỉ thêm món của nó', async () => {
    renderHost();
    fireEvent.click(addBtn(1));
    const done = await screen.findByRole('button', { name: 'Đã thêm Món 1 vào giỏ' });
    expect(done).toHaveAttribute('aria-disabled', 'true');
    expect(done).toHaveAttribute('data-added', 'true');
    fireEvent.click(done);
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    fireEvent.click(addBtn(2));
    await waitFor(() => expect(mocks.addAll).toHaveBeenLastCalledWith([{ variationId: 'v2', quantity: 1 }]));
    expect(await screen.findByRole('button', { name: 'Đã thêm Món 2 vào giỏ' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('đổi sang sản phẩm khác: dấu ✓ bị xoá, các ô thêm được lại', async () => {
    const { rerenderWith } = renderHost();
    fireEvent.click(addBtn(1));
    await screen.findByRole('button', { name: 'Đã thêm Món 1 vào giỏ' });
    rerenderWith(bundleOf([line(7, { name: 'Món 7', isCurrent: true }), line(1), line(2)]));
    expect(addBtn(1)).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('đổi phân loại cùng sản phẩm (cùng productId): dấu ✓ giữ nguyên', async () => {
    const { rerenderWith } = renderHost();
    fireEvent.click(addBtn(1));
    await screen.findByRole('button', { name: 'Đã thêm Món 1 vào giỏ' });
    rerenderWith(bundleOf([line(9, { name: 'Món 9', isCurrent: true, productId: 'p0' }), line(1), line(2)]));
    expect(doneBtn(1)).toHaveAttribute('aria-disabled', 'true');
  });

  it('câu miễn phí giao: mở bán thì có, tạm ngưng đặt hàng thì không', () => {
    const view = (paused: boolean) => (
      <QueryClientProvider client={new QueryClient()}>
        <OrderingPausedContext.Provider value={paused}>
          <PdpFbt bundle={BUNDLE} cartLines={[]} threshold={90_000} />
        </OrderingPausedContext.Provider>
      </QueryClientProvider>
    );
    const open = render(view(false));
    expect(screen.getByTestId('fbt-freeship')).toBeInTheDocument();
    open.unmount();
    render(view(true));
    expect(screen.getAllByTestId('fbt-row')).toHaveLength(2);
    expect(screen.queryByTestId('fbt-freeship')).toBeNull();
  });

  it('đang thêm: nút ô đó báo bận, bấm lại hay bấm ô khác đều không gửi lệnh thứ hai; xong thì mở lại', async () => {
    let release: (v: unknown) => void = () => {};
    mocks.addAll.mockImplementation(() => new Promise((r) => { release = r; }));
    renderHost();
    const first = addBtn(1);
    fireEvent.click(first);
    await waitFor(() => expect(first).toHaveAttribute('aria-busy', 'true'));
    expect(first).toHaveAttribute('aria-disabled', 'true');
    expect(addBtn(2)).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(first);
    fireEvent.click(addBtn(2));
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    await act(async () => release({}));
    await waitFor(() => expect(addBtn(2)).not.toHaveAttribute('aria-busy', 'true'));
    expect(addBtn(2)).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('chạm đúp nút "+" trong cùng một khung hình (trước khi vẽ lại): chỉ một lệnh, đã khoá sẵn bằng ref (W72A)', async () => {
    let release: (v: unknown) => void = () => {};
    mocks.addAll.mockImplementation(() => new Promise((r) => { release = r; }));
    renderHost();
    const add = addBtn(1);
    await act(async () => {
      fireEvent.click(add);
      fireEvent.click(add);
    });
    expect(mocks.addAll).toHaveBeenCalledTimes(1);
    await act(async () => release({}));
  });

  it('lỗi: báo câu cố định, không báo thành công, không chấm bay, ô không thành ✓ và vẫn bấm lại được', async () => {
    mocks.addAll.mockRejectedValue(new Error('boom'));
    renderHost();
    fireEvent.click(addBtn(2));
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith({ type: 'error', text: 'Chưa thêm được vào giỏ. Bạn thử lại nhé.' }));
    expect(mocks.notify).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
    expect(mocks.feedback).not.toHaveBeenCalled();
    await waitFor(() => expect(addBtn(2)).not.toHaveAttribute('aria-disabled', 'true'));
    expect(screen.queryByRole('button', { name: 'Đã thêm Món 2 vào giỏ' })).toBeNull();
  });
});

describe('useFbtCartProductIds: giỏ lúc trang mở, đóng băng', () => {
  const hook = (init: { slug: string; items: { productId?: string }[] | undefined; settled: boolean }) =>
    renderHook((p: typeof init) => useFbtCartProductIds(p.slug, p.items, p.settled), { initialProps: init });

  it('chưa chờ xong giỏ (đang tải): null, trang chưa chọn món nào', () => {
    const { result } = hook({ slug: 'a', items: undefined, settled: false });
    expect(result.current).toBeNull();
  });

  it('khách chưa đăng nhập (settled, không giỏ): tập rỗng', () => {
    const { result } = hook({ slug: 'a', items: undefined, settled: true });
    expect(result.current).toEqual(new Set());
  });

  it('giỏ về: lấy productId của các dòng (bỏ dòng API cũ chưa trả productId)', () => {
    const { result, rerender } = hook({ slug: 'a', items: undefined, settled: false });
    rerender({ slug: 'a', items: [{ productId: 'p1' }, {}, { productId: 'p2' }], settled: true });
    expect(result.current).toEqual(new Set(['p1', 'p2']));
  });

  it('thêm món kèm xong giỏ tải lại có món mới: tập vẫn như lúc trang mở (ô không biến mất giữa trang)', () => {
    const { result, rerender } = hook({ slug: 'a', items: [{ productId: 'p1' }], settled: true });
    const first = result.current;
    rerender({ slug: 'a', items: [{ productId: 'p1' }, { productId: 'p5' }, { productId: 'p6' }], settled: true });
    expect(result.current).toBe(first);
    expect(result.current).toEqual(new Set(['p1']));
  });

  it('đổi sản phẩm: chụp lại giỏ theo trang mới', () => {
    const { result, rerender } = hook({ slug: 'a', items: [{ productId: 'p1' }], settled: true });
    rerender({ slug: 'b', items: [{ productId: 'p1' }, { productId: 'p5' }], settled: true });
    expect(result.current).toEqual(new Set(['p1', 'p5']));
    rerender({ slug: 'c', items: undefined, settled: false });
    expect(result.current).toBeNull();
  });
});
