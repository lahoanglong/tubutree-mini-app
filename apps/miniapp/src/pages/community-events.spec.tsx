import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { CommunityEvent, FeedItem } from '../services/feed-api';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  login: vi.fn(),
  haptic: vi.fn(),
  listEvents: vi.fn(),
  eventPosts: vi.fn(),
  auth: { status: 'authenticated' as 'loading' | 'authenticated' | 'anonymous' },
}));

vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Page: ({ children }: { children: ReactNode }) => <div data-testid="page">{children}</div>,
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/feed/events', search: '', state: null }),
}));
vi.mock('../services/feed-api', () => ({
  listEvents: mocks.listEvents,
  eventPosts: mocks.eventPosts,
}));
vi.mock('../services/api', () => ({ getErrorMessage: (e: unknown) => (e instanceof Error ? e.message : 'lỗi'), getLoadErrorMessage: (e: unknown) => (e instanceof Error ? e.message : 'lỗi') }));
vi.mock('../store/auth', () => ({
  useAuthStore: (sel?: (s: unknown) => unknown) => {
    const state = { status: mocks.auth.status, login: mocks.login };
    return sel ? sel(state) : state;
  },
}));
vi.mock('../utils/haptic', () => ({ haptic: mocks.haptic }));
vi.mock('../components/community/post-card', () => ({
  default: ({ post, onClick }: { post: FeedItem; onClick: () => void }) => (
    <button type="button" onClick={onClick}>{`Bài ${post.id}`}</button>
  ),
}));
import CommunityEventsPage from './community-events';

const DAY = 24 * 3600 * 1000;
const NOW = Date.now();
const EVENT = (id: string, over: Partial<CommunityEvent> = {}): CommunityEvent => ({
  id,
  title: `Sự kiện ${id}`,
  description: `Mô tả ${id}`,
  coverUrl: null,
  startAt: new Date(NOW - 2 * DAY).toISOString(),
  endAt: new Date(NOW + 5 * DAY).toISOString(),
  rewardPoints: 5,
  status: 'ACTIVE',
  winnerUserId: null,
  createdAt: new Date(NOW - 3 * DAY).toISOString(),
  ...over,
});
const POST = (id: string) => ({ id }) as FeedItem;
const fmt = (iso: string) =>
  new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CommunityEventsPage />
    </QueryClientProvider>,
  );
}

const openEvent = async (title: string) => {
  fireEvent.click(await screen.findByText(title));
  await screen.findByText('Bài dự thi');
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.status = 'authenticated';
  mocks.listEvents.mockResolvedValue([EVENT('e1'), EVENT('e2', { rewardPoints: 0 })]);
  mocks.eventPosts.mockResolvedValue({ posts: [POST('p1'), POST('p2')], nextCursor: null });
});

describe('CommunityEventsPage — danh sách sự kiện', () => {
  it('chưa đăng nhập: cổng đăng nhập, bấm nút gọi login, không tải sự kiện', () => {
    mocks.auth.status = 'anonymous';
    renderPage();
    expect(screen.getByText('Đăng nhập để xem cộng đồng')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục với Zalo' }));
    expect(mocks.login).toHaveBeenCalledTimes(1);
    expect(mocks.listEvents).not.toHaveBeenCalled();
  });

  it('đang khôi phục phiên: không hiện cổng đăng nhập và không tải sự kiện', () => {
    mocks.auth.status = 'loading';
    renderPage();
    expect(screen.queryByText('Đăng nhập để xem cộng đồng')).toBeNull();
    expect(mocks.listEvents).not.toHaveBeenCalled();
  });

  it('hiện tiêu đề, mô tả, hạn kết thúc và thưởng của từng sự kiện (chỉ khi thưởng > 0)', async () => {
    renderPage();
    expect(await screen.findByText('Sự kiện e1')).toBeInTheDocument();
    expect(screen.getByText('Mô tả e1')).toBeInTheDocument();
    expect(screen.getAllByText(`Kết thúc: ${fmt(EVENT('e1').endAt)}`, { exact: false })).toHaveLength(2);
    expect(screen.getAllByText(/điểm/)).toHaveLength(1);
    expect(screen.getByText(/5 điểm/)).toBeInTheDocument();
  });

  it('mỗi thẻ ghi cách tham gia ("Tham gia trên web Tubu Tree") ở dòng chính; điểm thưởng là dòng phụ, không đứng trước', async () => {
    renderPage();
    await screen.findByText('Sự kiện e1');
    expect(screen.getAllByText('Tham gia trên web Tubu Tree')).toHaveLength(2);
    const how = screen.getAllByText('Tham gia trên web Tubu Tree')[0]!;
    const reward = screen.getByText(/5 điểm/);
    expect(how.compareDocumentPosition(reward) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('chỉ đọc: danh sách sự kiện không có liên kết ra ngoài (thẻ a) và không có nút dự thi', async () => {
    const { container } = renderPage();
    await screen.findByText('Sự kiện e1');
    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^(Dự thi|Đăng bài|Tham gia)/ })).toBeNull();
    expect(container.textContent).not.toMatch(/https?:|tubutree\.(com|vn)/);
  });

  it('sự kiện đã qua hạn có nhãn "Đã kết thúc"', async () => {
    mocks.listEvents.mockResolvedValue([EVENT('e1', { endAt: new Date(Date.now() - DAY).toISOString() }), EVENT('e2')]);
    renderPage();
    await screen.findByText('Sự kiện e1');
    expect(screen.getAllByText('Đã kết thúc')).toHaveLength(1);
  });

  it('sự kiện đã kết thúc không mời tham gia: chỉ còn nhãn "Đã kết thúc", sự kiện còn hạn vẫn có cách tham gia', async () => {
    mocks.listEvents.mockResolvedValue([EVENT('e1', { endAt: new Date(Date.now() - DAY).toISOString() }), EVENT('e2')]);
    renderPage();
    await screen.findByText('Sự kiện e1');
    expect(screen.getAllByText('Đã kết thúc')).toHaveLength(1);
    expect(screen.getAllByText('Tham gia trên web Tubu Tree')).toHaveLength(1);

    fireEvent.click(screen.getByText('Sự kiện e1'));
    await screen.findByText('Bài dự thi');
    expect(screen.queryByText('Tham gia trên web Tubu Tree')).toBeNull();
    expect(screen.getByText('Đã kết thúc')).toBeInTheDocument();
  });

  it('không có sự kiện: hiện trạng thái trống', async () => {
    mocks.listEvents.mockResolvedValue([]);
    renderPage();
    expect(await screen.findByText('Chưa có sự kiện nào')).toBeInTheDocument();
  });

  it('lỗi tải: báo lỗi và Thử lại tải lại', async () => {
    mocks.listEvents.mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValue([EVENT('e1')]);
    renderPage();
    expect(await screen.findByText('mất mạng')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Sự kiện e1')).toBeInTheDocument();
  });

  it('bấm thẻ sự kiện: rung nhẹ và tải bài dự thi của sự kiện đó', async () => {
    renderPage();
    await openEvent('Sự kiện e1');
    expect(mocks.haptic).toHaveBeenCalledWith('light');
    await waitFor(() => expect(mocks.eventPosts).toHaveBeenCalledWith('e1', undefined));
  });
});

describe('CommunityEventsPage — chi tiết sự kiện', () => {
  it('hiện bài dự thi; bấm bài mở /feed/:id', async () => {
    renderPage();
    await openEvent('Sự kiện e1');
    expect(screen.getByText('Bài dự thi')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Bài p1' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/feed/p1');
  });

  it('nút quay lại danh sách trở về danh sách và rung nhẹ', async () => {
    renderPage();
    await openEvent('Sự kiện e1');
    mocks.haptic.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Sự kiện' }));
    expect(mocks.haptic).toHaveBeenCalledWith('light');
    expect(await screen.findByText('Sự kiện e2')).toBeInTheDocument();
  });

  it('chỉ đọc: không có nút "Đăng bài dự thi" kể cả khi sự kiện còn hạn, không có khung soạn', async () => {
    renderPage();
    await openEvent('Sự kiện e1');
    await screen.findByRole('button', { name: 'Bài p1' });
    expect(screen.queryByRole('button', { name: 'Đăng bài dự thi' })).toBeNull();
    expect(screen.queryByTestId('composer')).toBeNull();
  });

  it('chi tiết sự kiện: dòng chính là cách tham gia trên web, điểm thưởng chỉ là dòng phụ', async () => {
    renderPage();
    await openEvent('Sự kiện e1');
    await screen.findByRole('button', { name: 'Bài p1' });
    expect(screen.getByText('Tham gia trên web Tubu Tree')).toBeInTheDocument();
    expect(screen.queryByText(/Thưởng/)).toBeNull();
    const how = screen.getByText('Tham gia trên web Tubu Tree');
    const reward = screen.getByText(/5 điểm/);
    expect(how.compareDocumentPosition(reward) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('chỉ đọc: chi tiết sự kiện không có liên kết ra ngoài và không có nút dự thi', async () => {
    const { container } = renderPage();
    await openEvent('Sự kiện e1');
    await screen.findByRole('button', { name: 'Bài p1' });
    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^(Dự thi|Đăng bài|Tham gia)/ })).toBeNull();
  });

  it('chưa có bài dự thi: hiện trạng thái trống', async () => {
    mocks.eventPosts.mockResolvedValueOnce({ posts: [], nextCursor: null });
    renderPage();
    await openEvent('Sự kiện e1');
    expect(await screen.findByText('Chưa có bài dự thi nào.')).toBeInTheDocument();
  });

  it('lỗi tải bài dự thi: báo lỗi và Thử lại tải lại', async () => {
    mocks.eventPosts.mockRejectedValueOnce(new Error('mất mạng')).mockResolvedValue({ posts: [POST('p1')], nextCursor: null });
    renderPage();
    await openEvent('Sự kiện e1');
    expect(await screen.findByText('mất mạng')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('button', { name: 'Bài p1' })).toBeInTheDocument();
  });

  it('phân trang: "Xem thêm bài dự thi" nạp trang kế bằng cursor', async () => {
    mocks.eventPosts
      .mockResolvedValueOnce({ posts: [POST('p1')], nextCursor: 'cur-2' })
      .mockResolvedValue({ posts: [POST('p3')], nextCursor: null });
    renderPage();
    await openEvent('Sự kiện e1');
    fireEvent.click(await screen.findByRole('button', { name: 'Xem thêm bài dự thi' }));
    expect(await screen.findByRole('button', { name: 'Bài p3' })).toBeInTheDocument();
    expect(mocks.eventPosts).toHaveBeenLastCalledWith('e1', 'cur-2');
    expect(screen.queryByRole('button', { name: 'Xem thêm bài dự thi' })).toBeNull();
  });
});

describe('CommunityEventsPage — tiêu đề, vùng chạm, biểu tượng (C-076, C-113, C-114)', () => {
  it('có đúng một h1 "Sự kiện" ở mọi trạng thái, kể cả khi xem chi tiết', async () => {
    mocks.auth.status = 'loading';
    const restoring = renderPage();
    expect(restoring.container.querySelectorAll('h1')).toHaveLength(1);
    restoring.unmount();

    mocks.auth.status = 'anonymous';
    const gate = renderPage();
    expect(gate.container.querySelectorAll('h1')).toHaveLength(1);
    gate.unmount();

    mocks.auth.status = 'authenticated';
    mocks.listEvents.mockReturnValue(new Promise(() => {}));
    const fetching = renderPage();
    expect(fetching.container.querySelectorAll('h1')).toHaveLength(1);
    fetching.unmount();

    mocks.listEvents.mockResolvedValue([EVENT('e1')]);
    const loaded = renderPage();
    await screen.findByText('Sự kiện e1');
    expect(loaded.container.querySelectorAll('h1')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sự kiện');

    await openEvent('Sự kiện e1');
    expect(loaded.container.querySelectorAll('h1')).toHaveLength(1);
  });

  it('thẻ sự kiện là nút bàn phím (Enter mở chi tiết)', async () => {
    renderPage();
    const card = (await screen.findByText('Sự kiện e1')).closest('[role="button"]') as HTMLElement | null;
    expect(card).not.toBeNull();
    expect(card!.tabIndex).toBe(0);
    fireEvent.keyDown(card!, { key: 'Enter' });
    await screen.findByText('Bài dự thi');
  });

  it('nút "Sự kiện" quay lại cao >= 44px', async () => {
    renderPage();
    await openEvent('Sự kiện e1');
    const back = screen.getByRole('button', { name: 'Sự kiện' });
    expect(Number.parseFloat(back.style.minHeight)).toBeGreaterThanOrEqual(44);
  });

  it('không dùng emoji 🎁 / 🎉 làm biểu tượng', async () => {
    mocks.auth.status = 'anonymous';
    const gate = renderPage();
    expect(gate.container.textContent).not.toContain('🎉');
    gate.unmount();

    mocks.auth.status = 'authenticated';
    const list = renderPage();
    await screen.findByText('Sự kiện e1');
    expect(list.container.textContent).not.toContain('🎁');
    await openEvent('Sự kiện e1');
    expect(list.container.textContent).not.toContain('🎁');
  });
});

describe('CommunityEventsPage: trang trống có lối đi tiếp', () => {
  it('chưa có sự kiện: nút sang cộng đồng', async () => {
    mocks.listEvents.mockResolvedValue([]);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Xem cộng đồng' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/feed');
  });
  it('sự kiện chưa có bài dự thi: nút sang cộng đồng', async () => {
    mocks.eventPosts.mockResolvedValue({ posts: [], nextCursor: null });
    renderPage();
    await openEvent('Sự kiện e1');
    fireEvent.click(await screen.findByRole('button', { name: 'Xem cộng đồng' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/feed');
  });
});

describe('CommunityEventsPage: "Thử lại" chạm đúp (W74A)', () => {
  const deferred = () => {
    let resolve!: (v: unknown) => void;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  };

  it('lỗi tải danh sách: chạm đúp "Thử lại" chỉ tải lại một lần', async () => {
    const d = deferred();
    mocks.listEvents.mockRejectedValueOnce(new Error('mất mạng')).mockReturnValueOnce(d.promise);
    renderPage();
    await screen.findByText('mất mạng');
    const retry = screen.getByRole('button', { name: 'Thử lại' });
    await act(async () => {
      fireEvent.click(retry);
      fireEvent.click(retry);
    });
    expect(mocks.listEvents).toHaveBeenCalledTimes(2);
    await act(async () => d.resolve([EVENT('e1')]));
    expect(await screen.findByText('Sự kiện e1')).toBeInTheDocument();
  });

  it('lỗi tải bài dự thi: chạm đúp "Thử lại" chỉ tải lại một lần', async () => {
    const d = deferred();
    mocks.eventPosts.mockRejectedValueOnce(new Error('mất mạng')).mockReturnValueOnce(d.promise);
    renderPage();
    await openEvent('Sự kiện e1');
    await screen.findByText('mất mạng');
    const retry = screen.getByRole('button', { name: 'Thử lại' });
    await act(async () => {
      fireEvent.click(retry);
      fireEvent.click(retry);
    });
    expect(mocks.eventPosts).toHaveBeenCalledTimes(2);
    await act(async () => d.resolve({ posts: [POST('p1')], nextCursor: null }));
    expect(await screen.findByRole('button', { name: 'Bài p1' })).toBeInTheDocument();
  });
});
