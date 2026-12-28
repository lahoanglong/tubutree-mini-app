import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), navigate: vi.fn(), add: vi.fn(), share: vi.fn(), track: vi.fn(), params: {} as { id?: string } }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/clips' }),
  useParams: () => mocks.params,
}));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('../services/content-tracker', () => ({ trackContent: mocks.track }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('../components/share-sheet', () => ({ useShareWithFallback: () => mocks.share }));
vi.mock('../components/ui/product-card', () => ({
  ProductCard: ({ product, addLabel, onAdd, onOpen }: { product: { name: string }; addLabel?: string; onAdd?: () => void; onOpen?: () => void }) => (
    <div>
      <button type="button" onClick={onOpen}>
        {product.name}
      </button>
      {onAdd && (
        <button type="button" onClick={onAdd}>
          {addLabel}
        </button>
      )}
    </div>
  ),
}));
vi.mock('../components/home/home-quick-add', async () => {
  const { ProductCardQuickAddContext } = await import('../components/ui/product-card-quick-add');
  return { HomeQuickAddProvider: ({ children }: { children: ReactNode }) => <ProductCardQuickAddContext.Provider value={{ add: mocks.add, busyId: null }}>{children}</ProductCardQuickAddContext.Provider> };
});

import ClipsPage from './clips';

const product = (n: number) => ({ id: `p${n}`, slug: `sp-${n}`, name: `Sản phẩm ${n}`, price: 100_000, salePrice: null, image: null });
const clip = (id: string, products = [product(1)], over: Record<string, unknown> = {}) => ({
  id,
  mp4Url: `https://video.test/${id}.mp4`,
  posterUrl: `https://video.test/${id}.jpg`,
  durationSec: 20,
  title: `Video ${id}`,
  caption: `Chú thích ${id}`,
  indexable: false,
  publishedAt: '2026-12-01T00:00:00Z',
  products,
  ...over,
});
const httpError = (status: number) => Object.assign(new Error(String(status)), { isHttpError: true, response: { status } });

function route(over: { list?: unknown; one?: Record<string, unknown> | Error } = {}) {
  mocks.get.mockImplementation(async (path: string) => {
    if (path === '/clips') {
      if (over.list instanceof Error) throw over.list;
      return over.list ?? { items: [clip('a'), clip('b', [])], nextCursor: null };
    }
    const m = /^\/clips\/(.+)$/.exec(path);
    if (m) {
      const r = over.one ?? clip(m[1]!);
      if (r instanceof Error) throw r;
      return r;
    }
    throw new Error(`không mock ${path}`);
  });
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ClipsPage />
    </QueryClientProvider>,
  );
}

describe('ClipsPage (Mini /clips)', () => {
  beforeAll(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = {};
  });

  it('mỗi video một ô, có thẻ video với ảnh bìa; gọi API công khai không phiên', async () => {
    route();
    renderPage();
    const slides = await screen.findAllByTestId('clip-slide');
    expect(slides).toHaveLength(2);
    expect(within(slides[0]!).getByTestId('clip-video')).toHaveAttribute('src', 'https://video.test/a.mp4');
    expect(mocks.get).toHaveBeenCalledWith('/clips', expect.objectContaining({ anonymous: true }));
  });

  it('video có 1 sản phẩm thì ô có đúng một nút "Thêm giỏ"; video không sản phẩm thì không có thanh sản phẩm', async () => {
    route();
    renderPage();
    const [first, second] = await screen.findAllByTestId('clip-slide');
    expect(within(first!).getAllByText('Thêm giỏ')).toHaveLength(1);
    expect(within(second!).queryByTestId('clip-product-bar')).toBeNull();
  });

  it('bấm "Thêm giỏ" đi qua hàm thêm giỏ nhanh của Mini với sản phẩm của video', async () => {
    route();
    renderPage();
    const [first] = await screen.findAllByTestId('clip-slide');
    fireEvent.click(within(first!).getByText('Thêm giỏ'));
    expect(mocks.add).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1', slug: 'sp-1', name: 'Sản phẩm 1', basePrice: 100_000 }), null);
  });

  it('đo: bấm tên sản phẩm là PRODUCT_TAP, bấm "Thêm giỏ" là ADD_TO_CART, cùng mã video và sản phẩm', async () => {
    route();
    renderPage();
    const [first] = await screen.findAllByTestId('clip-slide');
    fireEvent.click(within(first!).getByText('Sản phẩm 1'));
    expect(mocks.track).toHaveBeenLastCalledWith({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: 'a', productId: 'p1' });
    fireEvent.click(within(first!).getByText('Thêm giỏ'));
    expect(mocks.track).toHaveBeenLastCalledWith({ kind: 'ADD_TO_CART', contentType: 'VIDEO', contentId: 'a', productId: 'p1' });
    expect(mocks.add).toHaveBeenCalledTimes(1);
  });

  it('đo: phát đủ 3 giây là VIDEO_VIEW_3S, tới cuối video là VIDEO_COMPLETE; chưa đủ 3 giây thì chưa ghi', async () => {
    route();
    renderPage();
    const [first] = await screen.findAllByTestId('clip-slide');
    const video = within(first!).getByTestId('clip-video') as HTMLVideoElement;
    Object.defineProperty(video, 'duration', { configurable: true, value: 20 });
    const at = (t: number) => {
      Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: t });
      fireEvent.timeUpdate(video);
    };
    at(2.5);
    expect(mocks.track).not.toHaveBeenCalled();
    at(3.1);
    expect(mocks.track).toHaveBeenCalledWith({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'a' });
    at(19.8);
    expect(mocks.track).toHaveBeenCalledWith({ kind: 'VIDEO_COMPLETE', contentType: 'VIDEO', contentId: 'a' });
  });

  it('nút loa bật/tắt tiếng chung; chia sẻ gửi link /clips/<id> của đúng video', async () => {
    route();
    renderPage();
    const [first] = await screen.findAllByTestId('clip-slide');
    const video = within(first!).getByTestId('clip-video') as HTMLVideoElement;
    expect(video.muted).toBe(true);
    fireEvent.click(within(first!).getByTestId('clip-mute'));
    expect(video.muted).toBe(false);
    expect(within(first!).getByTestId('clip-mute')).toHaveAccessibleName('Tắt tiếng');
    fireEvent.click(within(first!).getByTestId('clip-share'));
    expect(mocks.share).toHaveBeenCalledWith(expect.objectContaining({ path: '/clips/a', thumbnail: 'https://video.test/a.jpg' }), expect.stringContaining('/clips/a'));
  });

  it('/clips/:id bắt đầu từ video đó rồi nối danh sách, không lặp lại video đó', async () => {
    mocks.params = { id: 'b' };
    route();
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('clip-slide')).toHaveLength(2));
    expect(screen.getAllByTestId('clip-slide').map((s) => s.getAttribute('data-clip-id'))).toEqual(['b', 'a']);
    expect(mocks.get).toHaveBeenCalledWith('/clips/b', { anonymous: true });
  });

  it('video của /clips/:id không còn (404) thì vẫn lướt danh sách chung', async () => {
    mocks.params = { id: 'gone' };
    route({ one: httpError(404) });
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('clip-slide')).toHaveLength(2));
    expect(screen.getAllByTestId('clip-slide')[0]).toHaveAttribute('data-clip-id', 'a');
  });

  it('video không còn (404) và dải chung trống: nói "Không tìm thấy video này"', async () => {
    mocks.params = { id: 'gone' };
    route({ list: { items: [], nextCursor: null }, one: httpError(404) });
    renderPage();
    expect(await screen.findByText('Không tìm thấy video này')).toBeInTheDocument();
    expect(screen.queryByText('Chưa có video nào')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Xem sản phẩm' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/browse');
  });

  it('chưa có video: màn sáng có lời và đường sang sản phẩm, không màn đen trống', async () => {
    route({ list: { items: [], nextCursor: null } });
    renderPage();
    expect(await screen.findByText('Chưa có video nào')).toBeInTheDocument();
    expect(screen.queryByTestId('clips-screen')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Xem sản phẩm' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/browse');
  });

  it('lỗi tải: báo lỗi có Thử lại', async () => {
    route({ list: httpError(500) });
    renderPage();
    expect(await screen.findByRole('button', { name: /Thử lại/ })).toBeInTheDocument();
  });

  it('lướt tới ô thứ hai (≥ 70% trong màn): ô đó phát, ô trước dừng, ô kế tiếp được tải trước', async () => {
    const observers: { cb: IntersectionObserverCallback; targets: Element[] }[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        targets: Element[] = [];
        constructor(public cb: IntersectionObserverCallback) {
          observers.push(this);
        }
        observe(el: Element) {
          this.targets.push(el);
        }
        disconnect() {}
        unobserve() {}
      },
    );
    route({ list: { items: [clip('a'), clip('b'), clip('c')], nextCursor: null } });
    renderPage();
    const slides = await screen.findAllByTestId('clip-slide');
    const io = observers[observers.length - 1]!;
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    const pause = vi.mocked(HTMLMediaElement.prototype.pause);
    play.mockClear();
    pause.mockClear();
    act(() => io.cb([{ target: slides[1]!, isIntersecting: true, intersectionRatio: 0.9 } as unknown as IntersectionObserverEntry], io as unknown as IntersectionObserver));
    expect(play).toHaveBeenCalled();
    expect(pause).toHaveBeenCalled();
    expect(within(slides[2]!).getByTestId('clip-video')).toHaveAttribute('preload', 'auto');
    expect(within(slides[0]!).getByTestId('clip-video')).toHaveAttribute('preload', 'metadata');
    vi.unstubAllGlobals();
  });

  it('dòng hỏng (địa chỉ video không phải http) bị bỏ', async () => {
    route({ list: { items: [clip('a'), clip('bad', [], { mp4Url: 'javascript:alert(1)' })], nextCursor: null } });
    renderPage();
    await waitFor(() => expect(screen.getAllByTestId('clip-slide')).toHaveLength(1));
  });
});
