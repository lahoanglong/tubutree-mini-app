import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), navigate: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/guides', search: '', hash: '', state: null, key: 'k' }),
}));
vi.mock('../services/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('../utils/haptic', () => ({ haptic: vi.fn() }));

import { resetReadLaterMemoryForTest, toggleReadLater } from '@tubutree/app-core/guide/read-later';
import GuidesPage from './guides';

const summary = (n: number) => ({
  slug: `bai-${n}`,
  title: `Bài ${n}`,
  description: `Mô tả ${n}`,
  coverImage: `https://img.test/${n}.jpg`,
  coverAlt: null,
  publishedAt: '2026-11-30T03:00:00.000Z',
  updatedAt: '2026-11-30T03:00:00.000Z',
  topic: null,
});
const page = (ns: number[], p: number, total: number) => ({ data: ns.map(summary), meta: { page: p, limit: 12, total } });
const TOPICS = [
  { slug: 'me-va-be', name: 'Mẹ & bé', intro: 'x', coverImage: null, articleCount: 3 },
  { slug: 'song-xanh', name: 'Sống xanh', intro: 'y', coverImage: null, articleCount: 1 },
  { slug: 'mua-lanh', name: 'Mùa lạnh', intro: 'z', coverImage: null, articleCount: 0 },
];
const httpError = (status: number) => Object.assign(new Error(String(status)), { isHttpError: true, response: { status } });

function route(over: { topics?: unknown; list?: (p: number) => unknown } = {}) {
  mocks.get.mockImplementation(async (path: string, opts?: { query?: { page?: string } }) => {
    if (path === '/articles/topics') {
      const t = 'topics' in over ? over.topics : TOPICS;
      if (t instanceof Error) throw t;
      return t;
    }
    if (path === '/articles') {
      const r = (over.list ?? ((p: number) => page([1, 2, 3], p, 3)))(Number(opts?.query?.page ?? 1));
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
      <GuidesPage />
    </QueryClientProvider>,
  );
}

describe('Cẩm nang (Mini): danh sách', () => {
  beforeEach(() => vi.clearAllMocks());

  it('tìm tức thì: gõ không dấu lọc ngay bài đã tải, chưa gọi API tìm; về máy chủ thì thay', async () => {
    route({ list: (p) => page([1, 2, 3], p, 3) });
    renderPage();
    await screen.findAllByTestId('guide-card');
    const callsBefore = mocks.get.mock.calls.filter((c) => c[0] === '/articles').length;
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bai 2' } });
    const instant = await screen.findByTestId('guide-instant');
    expect(within(instant).getAllByTestId('guide-card')).toHaveLength(1);
    expect(instant).toHaveTextContent('Bài 2');
    expect(mocks.get.mock.calls.filter((c) => c[0] === '/articles').length).toBe(callsBefore);
  });

  it('khối "Đọc sau" chỉ hiện khi đã lưu bài; bấm mở đúng bài', async () => {
    window.localStorage.clear();
    resetReadLaterMemoryForTest();
    route();
    const first = renderPage();
    await screen.findAllByTestId('guide-card');
    expect(screen.queryByTestId('guide-read-later')).toBeNull();
    first.unmount();
    toggleReadLater({ slug: 'bai-7', title: 'Bài đã lưu' }, 1, window.localStorage);
    renderPage();
    const shelf = await screen.findByTestId('guide-read-later');
    fireEvent.click(within(shelf).getByRole('button', { name: /Bài đã lưu/ }));
    expect(mocks.navigate).toHaveBeenLastCalledWith('/guides/bai-7');
  });

  it('tiêu đề trang là h1; chủ đề hiện lưới kèm số bài, chủ đề chưa có bài bị ẩn; bài mới là danh sách', async () => {
    route();
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Cẩm nang' })).toBeInTheDocument();
    const topics = await screen.findByRole('region', { name: 'Chủ đề' });
    expect(within(topics).getAllByRole('button').map((b) => b.textContent)).toEqual(['Mẹ & bé3 bài', 'Sống xanh1 bài']);
    expect(await screen.findAllByTestId('guide-card')).toHaveLength(3);
    expect(screen.getByRole('region', { name: 'Bài mới' })).toBeInTheDocument();
  });

  it('bấm chủ đề và bài mở đúng route Mini', async () => {
    route();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /Mẹ & bé/ }));
    expect(mocks.navigate).toHaveBeenLastCalledWith('/guides/topic/me-va-be');
    fireEvent.click((await screen.findAllByTestId('guide-card'))[1]!);
    expect(mocks.navigate).toHaveBeenLastCalledWith('/guides/bai-2');
  });

  it('thẻ bài có ảnh nhỏ, tiêu đề, mô tả và ngày đăng theo giờ Việt Nam', async () => {
    route();
    renderPage();
    const card = (await screen.findAllByTestId('guide-card'))[0]!;
    expect(card.querySelector('img')).toHaveAttribute('src', 'https://img.test/1.jpg');
    expect(card).toHaveTextContent('Bài 1');
    expect(card).toHaveTextContent('Mô tả 1');
    expect(card).toHaveTextContent('Đăng 30/11/2026');
  });

  it('chủ đề lỗi thì ẩn khối chủ đề, danh sách bài vẫn hiện', async () => {
    route({ topics: httpError(500) });
    renderPage();
    expect(await screen.findAllByTestId('guide-card')).toHaveLength(3);
    await waitFor(() => expect(screen.queryByTestId('guide-topics-loading')).toBeNull());
    expect(screen.queryByRole('region', { name: 'Chủ đề' })).toBeNull();
  });

  it('chưa có bài nào: màn rỗng có lối sang Danh mục', async () => {
    route({ topics: [], list: (p) => page([], p, 0) });
    renderPage();
    expect(await screen.findByText('Cẩm nang chưa có bài nào')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xem sản phẩm' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/browse');
  });

  it('danh sách lỗi: báo lỗi và thử lại được', async () => {
    let fail = true;
    route({ list: (p) => (fail ? httpError(500) : page([1], p, 1)) });
    renderPage();
    const retry = await screen.findByRole('button', { name: /thử lại/i });
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findAllByTestId('guide-card')).toHaveLength(1);
  });

  it('còn bài thì có "Xem thêm", bấm tải trang 2 và nối tiếp, bài trùng chỉ hiện một lần', async () => {
    route({ list: (p) => (p === 1 ? page([1, 2], p, 15) : page([2, 3], p, 15)) });
    renderPage();
    expect(await screen.findAllByTestId('guide-card')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Xem thêm' }));
    await waitFor(() => expect(screen.getAllByTestId('guide-card')).toHaveLength(3));
    expect(mocks.get).toHaveBeenCalledWith('/articles', expect.objectContaining({ query: expect.objectContaining({ page: '2', limit: '12' }) }));
    expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
  });
});

describe('Cẩm nang (Mini): tìm kiếm', () => {
  beforeEach(() => vi.clearAllMocks());
  const type = async (value: string) => {
    fireEvent.change(await screen.findByRole('searchbox', { name: 'Tìm trong Cẩm nang' }), { target: { value } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 350));
    });
  };
  const queries = () => mocks.get.mock.calls.filter((c) => c[0] === '/articles').map((c) => c[1]?.query as Record<string, string>);

  it('gõ chữ: chờ 300ms rồi gọi /articles kèm q (đã bỏ khoảng trắng thừa), ẩn lưới chủ đề, hiện kết quả', async () => {
    mocks.get.mockImplementation(async (path: string, opts?: { query?: { q?: string; page?: string } }) => {
      if (path === '/articles/topics') return TOPICS;
      return opts?.query?.q ? page([7], 1, 1) : page([1, 2, 3], 1, 3);
    });
    renderPage();
    expect(await screen.findAllByTestId('guide-card')).toHaveLength(3);
    expect(queries().every((q) => q.q === undefined)).toBe(true);
    await type('  rua rau ');
    await waitFor(() => expect(screen.getAllByTestId('guide-card')).toHaveLength(1));
    expect(queries().some((q) => q.q === 'rua rau')).toBe(true);
    expect(screen.queryByRole('region', { name: 'Chủ đề' })).toBeNull();
  });

  it('không có bài khớp: câu rỗng nêu từ khoá + gợi ý bài mới nhất; "Xoá tìm kiếm" quay về danh sách và chủ đề', async () => {
    mocks.get.mockImplementation(async (path: string, opts?: { query?: { q?: string } }) => {
      if (path === '/articles/topics') return TOPICS;
      return opts?.query?.q ? page([], 1, 0) : page([1, 2, 3], 1, 3);
    });
    renderPage();
    await screen.findAllByTestId('guide-card');
    await type('xyz');
    const empty = await screen.findByTestId('guide-search-empty');
    expect(empty).toHaveTextContent('Chưa có bài nào khớp “xyz”');
    expect(within(empty).getAllByTestId('guide-card')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Xoá tìm kiếm' }));
    await waitFor(() => expect(screen.queryByTestId('guide-search-empty')).toBeNull());
    expect(await screen.findByRole('region', { name: 'Chủ đề' })).toBeInTheDocument();
  });
});
