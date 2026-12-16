import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), navigate: vi.fn(), fetchProducts: vi.fn() }));
vi.mock('zmp-ui', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), useNavigate: () => mocks.navigate }));
vi.mock('../../services/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('../../services/shop-api', () => ({ fetchProducts: mocks.fetchProducts }));
vi.mock('../../utils/haptic', () => ({ haptic: vi.fn() }));
vi.mock('./home-story-reel', () => ({ HomeStoryReel: () => <div data-testid="story-reel-stub">Câu chuyện</div> }));

import { HomeStories } from './home-stories';

const clip = (id: string, title = `Mẹo ${id}`) => ({
  id,
  mp4Url: `https://video.test/${id}.mp4`,
  posterUrl: `https://video.test/${id}.jpg`,
  durationSec: 20,
  title,
  caption: '',
  indexable: false,
  publishedAt: '2026-12-01T00:00:00Z',
  products: [],
});

function renderBlock() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <HomeStories />
    </QueryClientProvider>,
  );
}

describe('HomeStories (khối stories của Trang chủ Mini)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('chờ danh sách video thì giữ khung cao đúng khối thật, chưa vẽ dải nào', () => {
    mocks.get.mockReturnValue(new Promise(() => undefined));
    mocks.fetchProducts.mockReturnValue(new Promise(() => undefined));
    renderBlock();
    expect(screen.getByTestId('home-stories-wait')).toBeInTheDocument();
    expect(screen.queryByTestId('story-reel-stub')).toBeNull();
  });

  it('kệ Bán chạy đã về mà không có món nào cho vòng: không giữ khung chờ (giữ rồi co về 0 làm khối dưới nhảy)', async () => {
    mocks.get.mockReturnValue(new Promise(() => undefined));
    mocks.fetchProducts.mockResolvedValue({ data: [], meta: { page: 1, limit: 10, total: 0 }, basis: 'days30' });
    renderBlock();
    await waitFor(() => expect(screen.queryByTestId('home-stories-wait')).toBeNull());
  });

  it('kệ Bán chạy lỗi: cũng không giữ khung chờ', async () => {
    mocks.get.mockReturnValue(new Promise(() => undefined));
    mocks.fetchProducts.mockRejectedValue(new Error('mạng'));
    renderBlock();
    await waitFor(() => expect(screen.queryByTestId('home-stories-wait')).toBeNull());
  });

  it('2 video thì vẫn là vòng Câu chuyện', async () => {
    mocks.get.mockResolvedValue([clip('a'), clip('b')]);
    renderBlock();
    expect(await screen.findByTestId('story-reel-stub')).toBeInTheDocument();
    expect(screen.queryByText('Video mẹo')).toBeNull();
  });

  it('3 video thì "Video mẹo"; bấm vòng thứ 2 mở /clips/<mã thứ 2> và đánh dấu đã xem', async () => {
    mocks.get.mockResolvedValue([clip('a'), clip('b'), clip('c')]);
    renderBlock();
    expect(await screen.findByText('Video mẹo')).toBeInTheDocument();
    expect(screen.queryByTestId('story-reel-stub')).toBeNull();
    const rings = screen.getAllByTestId('story-reel-item');
    expect(rings).toHaveLength(3);
    expect(rings[1]).toHaveAccessibleName(/Xem video: Mẹo b/);
    fireEvent.click(rings[1]!);
    expect(mocks.navigate).toHaveBeenCalledWith('/clips/b');
    await waitFor(() => expect(screen.getAllByTestId('story-reel-item')[1]).toHaveAttribute('data-seen', 'true'));
    expect(screen.getAllByTestId('story-reel-item')[0]).toHaveAttribute('data-seen', 'false');
  });

  it('gọi API công khai không phiên', async () => {
    mocks.get.mockResolvedValue([]);
    renderBlock();
    await screen.findByTestId('story-reel-stub');
    expect(mocks.get).toHaveBeenCalledWith('/clips/home', { anonymous: true });
  });

  it('lỗi tải (hay API cũ chưa có endpoint) thì về vòng Câu chuyện, không thử lại', async () => {
    mocks.get.mockRejectedValue(Object.assign(new Error('404'), { isHttpError: true, response: { status: 404 } }));
    renderBlock();
    expect(await screen.findByTestId('story-reel-stub')).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledTimes(1);
  });

  it('dòng hỏng (địa chỉ không phải http) không tính vào số video đủ để đổi dải', async () => {
    mocks.get.mockResolvedValue([clip('a'), clip('b'), { ...clip('bad'), mp4Url: 'javascript:alert(1)' }]);
    renderBlock();
    expect(await screen.findByTestId('story-reel-stub')).toBeInTheDocument();
  });

  it('video không tên dùng chữ "Video mẹo" làm nhãn', async () => {
    mocks.get.mockResolvedValue([clip('a', ''), clip('b'), clip('c')]);
    renderBlock();
    const rings = await screen.findAllByTestId('story-reel-item');
    expect(rings[0]).toHaveAccessibleName('Xem video: Video mẹo');
  });
});
