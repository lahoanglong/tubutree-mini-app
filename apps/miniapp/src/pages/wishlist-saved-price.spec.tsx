import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  getWishlist: vi.fn(),
  getCart: vi.fn(),
  snackbar: vi.fn(),
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
}));

vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/wishlist', search: '', state: null }),
  useSnackbar: () => ({ openSnackbar: mocks.snackbar }),
}));
vi.mock('../services/shop-api', () => ({
  fetchProduct: vi.fn(),
  addToCart: vi.fn(),
  getCart: mocks.getCart,
  fetchActiveFlashSales: async () => [],
}));
vi.mock('../services/wishlist-api', () => ({ getWishlist: mocks.getWishlist }));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post, delete: mocks.del } }));
vi.mock('../store/auth', () => ({ useAuthStore: (sel: (s: { status: string }) => unknown) => sel({ status: 'authenticated' }) }));
vi.mock('../components/ui/product-card', () => ({
  ProductCard: ({ product, imageOverlay, note }: { product: { id: string; name: string }; imageOverlay?: ReactNode; note?: string }) => (
    <div data-testid="product-card" data-id={product.id}>
      <span>{product.name}</span>
      {note && <span data-testid="note">{note}</span>}
      {imageOverlay}
    </div>
  ),
}));

import WishlistPage from './wishlist';

const row = (id: string, savedPrice: number | null | undefined, basePrice = 100_000, inStock = true) => ({
  id, slug: `sp-${id}`, name: `SP ${id}`, basePrice, salePrice: null, inStock, ...(savedPrice === undefined ? {} : { savedPrice }),
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <WishlistPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCart.mockResolvedValue({ items: [], itemCount: 0 });
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/me/restock-alerts') return { enabled: false, items: [] };
    throw new Error(`GET lạ ${path}`);
  });
});

describe('Yêu thích: nhãn giá lúc lưu (W166)', () => {
  it('giá giảm ≥ 3% so với lúc lưu: thẻ có dòng "Giảm X% từ khi bạn lưu"', async () => {
    mocks.getWishlist.mockResolvedValue([row('a', 125_000)]);
    renderPage();
    expect(await screen.findByTestId('note')).toHaveTextContent('Giảm 20% từ khi bạn lưu');
  });

  it('không nhãn: giá tăng, dòng cũ (null), cờ tắt (không có trường), hết hàng', async () => {
    mocks.getWishlist.mockResolvedValue([row('a', 80_000), row('b', null), row('c', undefined), row('d', 200_000, 100_000, false)]);
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('product-card')).toHaveLength(4));
    expect(screen.queryByTestId('note')).toBeNull();
  });
});
