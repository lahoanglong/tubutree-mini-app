import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type * as ZmpUi from 'zmp-ui';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  haptic: vi.fn(),
  user: null as null | { fullName: string; pointsBalance: number; pointsConvertedBalance?: number },
}));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<typeof ZmpUi>()),
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/', search: '', state: null }),
}));
vi.mock('../../services/shop-api', () => ({ fetchActiveFlashSales: vi.fn().mockResolvedValue([]), getCart: vi.fn() }));
vi.mock('../../store/auth', () => ({
  useAuthStore: (sel: (s: { status: string; user: typeof mocks.user }) => unknown) => sel({ status: 'idle', user: mocks.user }),
}));
vi.mock('../wishlist-heart', () => ({ WishlistHeart: () => null }));
vi.mock('../../utils/haptic', () => ({ haptic: mocks.haptic }));

import { HomeHeader } from './home-header';
import { HomeBlockError, HomeBlockErrorSuppressed } from './home-block-error';

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = null;
});

describe('HomeHeader', () => {
  it('chuông có nhãn kèm số chưa đọc (trình đọc màn hình nghe được) + huy hiệu số chưa đọc; giỏ hàng', () => {
    wrap(<HomeHeader unreadCount={3} />);
    fireEvent.click(screen.getByRole('button', { name: 'Thông báo, 3 chưa đọc' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/notifications');
    expect(mocks.haptic).toHaveBeenCalledWith('light');
    expect(screen.getByLabelText('3 thông báo chưa đọc')).toHaveTextContent('3');
    expect(screen.getByRole('button', { name: 'Giỏ hàng' })).toBeInTheDocument();
  });

  it('không có thông báo chưa đọc → không có huy hiệu; logo có kích thước giữ chỗ', () => {
    wrap(<HomeHeader unreadCount={0} />);
    expect(screen.queryByLabelText(/thông báo chưa đọc/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Thông báo' })).toBeInTheDocument();
    const logo = screen.getByAltText('Tubu Tree');
    expect(logo).toHaveAttribute('width');
    expect(logo).toHaveAttribute('height');
  });
});

describe('HomeHeader — một hàng dính 56px (logo, ô tìm, chuông, giỏ)', () => {
  it('cao đúng HOME_HEADER_HEIGHT, h1 là tên trang, ô tìm mở /browse?focus=search', () => {
    wrap(<HomeHeader unreadCount={0} />);
    expect(screen.getByTestId('home-header')).toHaveStyle({ height: '56px' });
    expect(screen.getByRole('heading', { level: 1 })).toContainElement(screen.getByAltText('Tubu Tree'));
    fireEvent.click(screen.getByRole('button', { name: 'Tìm sản phẩm' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/browse?focus=search', { replace: true });
  });

  it('chừa vùng viên thuốc của Zalo bên phải (96px) để chuông và giỏ không nằm dưới nó; lề trái là lề trang', () => {
    wrap(<HomeHeader unreadCount={0} />);
    expect(screen.getByTestId('home-header')).toHaveStyle({ paddingLeft: 'var(--space-gutter)', paddingRight: '96px' });
  });

  it('W46: chữ gợi ý "Tìm sản phẩm" luôn hiện (cả 360px), một dòng 13px cắt "…" chứ không xuống dòng; dưới 375px dấu logo nhường chỗ nhưng h1 vẫn đọc được', () => {
    const original = window.matchMedia;
    const stub = (narrow: boolean) =>
      ((query: string) => ({ matches: narrow && query.includes('max-width: 374px'), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      window.matchMedia = stub(true);
      const { unmount } = wrap(<HomeHeader unreadCount={0} />);
      const narrow = screen.getByRole('button', { name: 'Tìm sản phẩm' });
      expect(narrow.textContent).toBe('Tìm sản phẩm');
      const h1 = screen.getByRole('heading', { level: 1 });
      expect(h1).toContainElement(screen.getByAltText('Tubu Tree'));
      expect(h1).toHaveStyle({ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden' });
      unmount();
      window.matchMedia = stub(false);
      wrap(<HomeHeader unreadCount={0} />);
      const wide = screen.getByRole('button', { name: 'Tìm sản phẩm' });
      expect(wide.textContent).toBe('Tìm sản phẩm');
      expect(screen.getByRole('heading', { level: 1 })).not.toHaveStyle({ position: 'absolute' });
      const text = wide.querySelector('span:last-child') as HTMLElement;
      expect(text).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden', fontSize: 'var(--type-caption-size)' });
      expect(text.style.webkitLineClamp).toBe('');
    } finally {
      window.matchMedia = original;
    }
  });

  it('W46: khổ ≤344px (320px) ô tìm không đủ chỗ cho cả chữ: chỉ còn kính lúp ở giữa, không cắt "Tìm s…", tên truy cập vẫn "Tìm sản phẩm"', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 374px') || query.includes('max-width: 344px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      wrap(<HomeHeader unreadCount={0} />);
      const search = screen.getByRole('button', { name: 'Tìm sản phẩm' });
      expect(search.textContent).toBe('');
      expect(search).toHaveStyle({ justifyContent: 'center' });
      expect(search.querySelector('svg')).not.toBeNull();
    } finally {
      window.matchMedia = original;
    }
  });

  it('W46: chuông và giỏ là một cụm khe 4px (ô tìm thêm chỗ cho chữ gợi ý một dòng)', () => {
    wrap(<HomeHeader unreadCount={0} />);
    const bell = screen.getByRole('button', { name: 'Thông báo' });
    const cart = screen.getByRole('button', { name: 'Giỏ hàng' });
    const cluster = bell.parentElement!.parentElement!;
    expect(cluster).toContainElement(cart);
    expect(cluster).toHaveStyle({ display: 'flex', gap: 'calc(var(--space-inline-sm) / 2)' });
  });

  it('ô tìm, chuông, giỏ cùng một hàng và đều có vùng chạm ≥44px', () => {
    wrap(<HomeHeader unreadCount={0} />);
    const row = screen.getByTestId('home-header');
    for (const name of ['Tìm sản phẩm', 'Thông báo', 'Giỏ hàng']) {
      const btn = screen.getByRole('button', { name });
      expect(row).toContainElement(btn);
    }
    expect(screen.getByRole('button', { name: 'Tìm sản phẩm' })).toHaveStyle({ minHeight: '44px' });
  });
});

describe('HomeBlockError', () => {
  it('trang đã có dải lỗi cấp trang (HomeBlockErrorSuppressed) → khối lỗi từng kệ ẩn, không xếp chồng', () => {
    const { container } = wrap(
      <HomeBlockErrorSuppressed.Provider value>
        <HomeBlockError title="Bán chạy" error={new Error('x')} onRetry={vi.fn()} />
      </HomeBlockErrorSuppressed.Provider>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('tiêu đề + thông báo + nút "Thử lại", không mất khối im lặng (C-084)', () => {
    const refetch = vi.fn();
    wrap(<HomeBlockError title="Bán chạy" error={new Error('x')} onRetry={refetch} />);
    const region = screen.getByRole('region', { name: 'Bán chạy' });
    expect(within(region).getByRole('heading', { name: 'Bán chạy' })).toBeInTheDocument();
    expect(within(region).getByText('Có chút trục trặc, thử lại nhé')).toBeInTheDocument();
    fireEvent.click(within(region).getByRole('button', { name: 'Thử lại Bán chạy' }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(mocks.haptic).toHaveBeenCalledWith('light');
  });

  it('đang thử lại sau lỗi → nút ở trạng thái đang tải và bấm tiếp không gọi thêm', () => {
    const refetch = vi.fn();
    wrap(<HomeBlockError title="Bán chạy" error={new Error('x')} onRetry={refetch} retrying />);
    const btn = screen.getByRole('button', { name: 'Thử lại Bán chạy' });
    expect(btn).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(btn);
    expect(refetch).not.toHaveBeenCalled();
  });

  it('hai khối lỗi trở lên: chỉ MỘT khối chung không tiêu đề, "Thử lại" tải lại tất cả', () => {
    const a = vi.fn();
    const b = vi.fn();
    wrap(
      <>
        <HomeBlockError title="Bán chạy" error={new Error('x')} onRetry={a} />
        <HomeBlockError title="Giờ vàng" error={new Error('x')} onRetry={b} />
      </>,
    );
    expect(screen.getAllByTestId('home-block-error')).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: 'Bán chạy' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Giờ vàng' })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('một khối lỗi còn lại sau khi khối kia hết lỗi: về lại dạng có tiêu đề, nút đặc', () => {
    const qc = new QueryClient();
    const block = (title: string) => <HomeBlockError key={title} title={title} error={new Error('x')} onRetry={vi.fn()} />;
    const view = render(<QueryClientProvider client={qc}>{[block('Bán chạy'), block('Giờ vàng')]}</QueryClientProvider>);
    view.rerender(<QueryClientProvider client={qc}>{[block('Giờ vàng')]}</QueryClientProvider>);
    const btn = screen.getByRole('button', { name: 'Thử lại Giờ vàng' });
    expect(btn.className).toContain('zaui-btn-primary');
  });

  it('thông báo lỗi theo loại lỗi (mất mạng / máy chủ) giống getErrorMessage', () => {
    const server = Object.assign(new Error('x'), { isHttpError: true, response: { status: 503, data: {} } });
    wrap(<HomeBlockError title="Bán chạy" error={server} onRetry={vi.fn()} />);
    expect(screen.getByText('Máy chủ đang bận, thử lại nhé.')).toBeInTheDocument();
  });
});
