// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ auth: {} as { status: string; initialized: boolean; user: unknown }, push: vi.fn(), addToCart: vi.fn() }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }) }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  addToCart: mocks.addToCart,
  getProductStock: vi.fn().mockResolvedValue({ v1: 5 }),
  getActiveFlashSales: vi.fn().mockResolvedValue([]),
  getFlashAllowance: vi.fn().mockResolvedValue([]),
  getCart: vi.fn().mockResolvedValue({ items: [], itemCount: 0 }),
}));

import AddToCart, { QUEUE_WAIT_MS } from './add-to-cart';

const ui = () => <AddToCart slug="dau-goi" variations={[{ id: 'v1', name: '250ml', retailPrice: 200000, salePrice: 150000, stock: 5 }]} />;
let r: Rendered;
let client: QueryClient;
const btn = (id: string) => r.container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;

beforeEach(async () => {
  mocks.auth = { status: 'loading', initialized: false, user: null };
  mocks.push.mockReset();
  mocks.addToCart.mockReset().mockResolvedValue({ items: [{ id: 'l1', variationId: 'v1' }], itemCount: 1 });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  r = render(ui(), client);
  await flush();
});
afterEach(() => r.unmount());

const login = async () => {
  mocks.auth = { status: 'authenticated', initialized: true, user: { id: 'u1' } };
  act(() => r.root.render(<QueryClientProvider client={client}>{ui()}</QueryClientProvider>));
  await flush();
};

describe('bấm mua lúc trang còn đang khôi phục phiên', () => {
  it('nút không xám: trông như hết hàng', () => {
    expect(btn('pdp-add-to-cart').disabled).toBe(false);
    expect(btn('pdp-buy-now').disabled).toBe(false);
  });

  it('nhớ việc, báo bận, bấm thêm không tính, rồi thêm đúng một lần khi có phiên', async () => {
    await act(async () => {
      btn('pdp-add-to-cart').click();
    });
    await act(async () => {
      btn('pdp-add-to-cart').click();
    });
    expect(btn('pdp-add-to-cart').getAttribute('aria-busy')).toBe('true');
    expect(btn('pdp-add-to-cart').textContent).toContain('Đang thêm');
    expect(mocks.addToCart).not.toHaveBeenCalled();
    await login();
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
    expect(mocks.addToCart).toHaveBeenCalledWith('v1', 1);
    expect(btn('pdp-add-to-cart').getAttribute('aria-busy')).toBeNull();
  });

  it('khôi phục phiên quá lâu: thôi chờ, nói lý do, và không mua hộ khi phiên về muộn', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await act(async () => {
        btn('pdp-buy-now').click();
      });
      await act(async () => void vi.advanceTimersByTime(QUEUE_WAIT_MS + 10));
    } finally {
      vi.useRealTimers();
    }
    expect(btn('pdp-buy-now').getAttribute('aria-busy')).toBeNull();
    expect(r.container.textContent).toContain('Chưa kết nối được tới Tubu Tree nên chưa mua được');
    await login();
    expect(mocks.addToCart).not.toHaveBeenCalled();
  });

  it('Mua ngay: có phiên thì thêm rồi sang thanh toán', async () => {
    await act(async () => {
      btn('pdp-buy-now').click();
    });
    expect(btn('pdp-buy-now').textContent).toContain('Đang xử lý');
    await login();
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith('/thanh-toan');
  });
});
