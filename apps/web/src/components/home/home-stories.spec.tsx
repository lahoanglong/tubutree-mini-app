// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BestSellersPage } from '@tubutree/app-core/api/browse';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';

const net = vi.hoisted(() => ({ apiFetch: vi.fn(), push: vi.fn() }));
vi.mock('@/lib/client-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/client-api')>()), apiFetch: net.apiFetch }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'authenticated', useAuthRestoring: () => false }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u1' }, status: 'authenticated', initialized: true }) }));
vi.mock('@/lib/use-flash-sales', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/use-flash-sales')>()), useActiveFlashSales: () => [] }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: net.push }) }));

import { HomeStories } from './home-stories';

const clip = (id: string, over: Record<string, unknown> = {}) => ({
  id, mp4Url: `https://media.test/${id}.mp4`, posterUrl: `https://media.test/${id}.jpg`, durationSec: 20, title: `Mẹo ${id}`, caption: '', indexable: true, publishedAt: '2026-12-01T00:00:00Z', products: [], ...over,
});
const card = (id: string) => ({ id, slug: id, brand: 'Tubu', name: `Món ${id}`, thumbnail: `https://img.test/${id}.webp`, basePrice: 50000, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}` });
const BEST = { data: ['a', 'b', 'c'].map(card), meta: { page: 1, limit: 10, total: 3 }, basis: 'days30' } as unknown as BestSellersPage;

let mounted: Rendered | null = null;
let clips: unknown = [];
const strip = () => mounted!.container.querySelector<HTMLElement>('[data-testid="story-reel-strip"]');
const rings = () => Array.from(mounted!.container.querySelectorAll<HTMLElement>('[data-testid="story-reel-item"]'));

beforeEach(() => {
  sessionStorage.clear();
  net.push.mockReset();
  clips = [];
  net.apiFetch.mockReset().mockImplementation(async (path: string) => {
    const key = path.split('?')[0]!;
    if (key === '/clips/home') {
      if (clips instanceof Error) throw clips;
      return clips;
    }
    if (key === '/products') return BEST;
    return {};
  });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('HomeStories (web)', () => {
  it('đủ 3 video đã đăng: dải "Video mẹo", chạm vòng mở trang video và nhớ đã xem', async () => {
    clips = [clip('c1'), clip('c2'), clip('c3')];
    mounted = render(<HomeStories initialBestSellers={BEST} />, newTestClient());
    await flush(3);
    expect(strip()?.textContent).toContain('Video mẹo');
    expect(rings().map((r) => r.dataset.slug)).toEqual(['c1', 'c2', 'c3']);
    click(rings()[1]!);
    expect(net.push).toHaveBeenCalledWith('/cam-nang/video/c2');
    await flush(1);
    expect(rings()[1]!.getAttribute('aria-label')).toContain('Mẹo c2');
  });

  it('dưới 3 video: về vòng Câu chuyện như cũ', async () => {
    clips = [clip('c1'), clip('c2')];
    mounted = render(<HomeStories initialBestSellers={BEST} />, newTestClient());
    await flush(3);
    expect(strip()?.textContent).toContain('Câu chuyện sản phẩm');
    expect(rings().map((r) => r.dataset.slug)).toEqual(['a', 'b', 'c']);
  });

  it('video thiếu mp4 hay ảnh bìa không được tính', async () => {
    clips = [clip('c1'), clip('c2'), clip('c3', { posterUrl: '' })];
    mounted = render(<HomeStories initialBestSellers={BEST} />, newTestClient());
    await flush(3);
    expect(strip()?.textContent).toContain('Câu chuyện sản phẩm');
  });

  it('API video lỗi: về vòng Câu chuyện, không thử lại', async () => {
    clips = new Error('mạng');
    mounted = render(<HomeStories initialBestSellers={BEST} />, newTestClient());
    await flush(4);
    expect(strip()?.textContent).toContain('Câu chuyện sản phẩm');
    expect(net.apiFetch.mock.calls.filter(([p]) => String(p).startsWith('/clips/home'))).toHaveLength(1);
  });

  it('đang chờ danh sách video: giữ khung cao đúng khối (reserve), hoặc không chiếm chỗ khi reserve=false', async () => {
    net.apiFetch.mockImplementation(() => new Promise(() => undefined));
    mounted = render(<HomeStories initialBestSellers={BEST} />, newTestClient());
    expect(mounted.container.querySelector('[data-testid="home-stories-wait"]')).not.toBeNull();
    mounted.unmount();
    mounted = render(<HomeStories initialBestSellers={BEST} reserve={false} />, newTestClient());
    expect(mounted.container.textContent).toBe('');
    expect(mounted.container.querySelector('[data-testid="home-stories-wait"]')).toBeNull();
  });

  it('kệ Bán chạy không đủ món cho vòng (dưới 3): không giữ khung chờ video, nên không có khung 144px rồi co về 0', async () => {
    const two = { ...BEST, data: BEST.data.slice(0, 2) } as BestSellersPage;
    net.apiFetch.mockImplementation(async (path: string) => (path.split('?')[0] === '/clips/home' ? new Promise(() => undefined) : two));
    mounted = render(<HomeStories initialBestSellers={two} />, newTestClient());
    expect(mounted.container.querySelector('[data-testid="home-stories-wait"]')).toBeNull();
    await flush(2);
    expect(mounted.container.querySelector('[data-testid="home-stories-wait"]')).toBeNull();
  });

  it('kệ Bán chạy lỗi khi video còn chờ: khung chờ tắt ngay khi biết lỗi (không đợi video rồi mới co)', async () => {
    net.apiFetch.mockImplementation(async (path: string) => {
      if (path.split('?')[0] === '/clips/home') return new Promise(() => undefined);
      throw new Error('mạng');
    });
    mounted = render(<HomeStories />, newTestClient());
    expect(mounted.container.querySelector('[data-testid="home-stories-wait"]')).not.toBeNull();
    await flush(4);
    expect(mounted.container.querySelector('[data-testid="home-stories-wait"]')).toBeNull();
  });
});
