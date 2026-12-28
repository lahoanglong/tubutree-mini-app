// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => {
  class FakeNotFound extends Error {}
  return { get: vi.fn(), FakeNotFound };
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/cam-nang' }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: vi.fn() } }));
vi.mock('@/lib/core-http-server', () => ({ ApiNotFoundError: mocks.FakeNotFound, createServerHttp: () => ({ get: mocks.get }) }));

import GuideListPage, { generateMetadata } from './page';
import { hasMoreArticles, mergeArticlePages } from '@/lib/articles';

const item = (n: number) => ({
  slug: `bai-${n}`,
  title: `Bài ${n}`,
  description: `Mô tả ${n}`,
  coverImage: n === 1 ? 'https://img.test/1.jpg' : null,
  coverAlt: null,
  publishedAt: '2026-11-30T15:00:00.000Z',
  updatedAt: '2026-11-30T15:00:00.000Z',
});

const render = async () => {
  const el = (await GuideListPage()) as ReactElement;
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{el}</QueryClientProvider>);
  return box;
};

beforeEach(() => {
  mocks.get.mockReset();
});
afterEach(() => vi.clearAllMocks());

describe('/cam-nang — danh sách bài (server)', () => {
  it('trang 1 có trong HTML: mỗi thẻ có link bài, ảnh, tiêu đề, mô tả, ngày; còn bài thì có nút "Xem thêm"', async () => {
    mocks.get.mockResolvedValue({ data: [item(1), item(2)], meta: { page: 1, limit: 12, total: 20 } });
    const box = await render();
    expect(mocks.get).toHaveBeenCalledWith('/articles', { query: { page: '1', limit: '12' }, anonymous: true });
    expect(box.querySelector('h1')!.textContent).toBe('Cẩm nang');
    const cards = box.querySelectorAll('[data-testid="article-card"]');
    expect(cards).toHaveLength(2);
    expect(cards[0]!.getAttribute('href')).toBe('/cam-nang/bai-1');
    expect(cards[0]!.querySelector('img')!.getAttribute('src')).toBe('https://img.test/1.jpg');
    expect(cards[0]!.textContent).toContain('Mô tả 1');
    expect(cards[0]!.querySelector('time')!.textContent).toBe('Đăng 30/11/2026');
    expect(box.textContent).toContain('Xem thêm');
  });

  it('chưa có bài (hay API bản cũ trả 404): trạng thái rỗng, không có nút "Xem thêm"', async () => {
    mocks.get.mockImplementation(() => Promise.reject(new mocks.FakeNotFound('/articles')));
    const box = await render();
    expect(box.querySelector('[data-testid="article-card"]')).toBeNull();
    expect(box.textContent).toContain('Cẩm nang chưa có bài nào');
    expect(box.textContent).not.toContain('Xem thêm');
  });

  it('metadata: canonical /cam-nang, JSON-LD CollectionPage + BreadcrumbList', async () => {
    mocks.get.mockResolvedValue({ data: [item(1)], meta: { page: 1, limit: 12, total: 1 } });
    const meta = await generateMetadata();
    expect(meta.alternates).toEqual({ canonical: '/cam-nang' });
    expect(meta.robots).toBeUndefined();
    mocks.get.mockResolvedValue({ data: [], meta: { page: 1, limit: 12, total: 0 } });
    const box = await render();
    const ld = JSON.parse(box.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld['@graph'].map((n: { '@type': string }) => n['@type'])).toEqual(['CollectionPage', 'BreadcrumbList']);
    expect(ld['@graph'][0]).not.toHaveProperty('mainEntity');
  });

  it('JSON-LD khai ItemList đúng các bài đang hiện (vị trí, URL tuyệt đối, tên), cùng @id với breadcrumb', async () => {
    mocks.get.mockResolvedValue({ data: [item(1), item(2)], meta: { page: 1, limit: 12, total: 2 } });
    const box = await render();
    const ld = JSON.parse(box.querySelector('script[type="application/ld+json"]')!.textContent!);
    const page = ld['@graph'][0];
    expect(page['@type']).toBe('CollectionPage');
    expect(page.mainEntity['@type']).toBe('ItemList');
    expect(page.mainEntity.numberOfItems).toBe(2);
    expect(page.mainEntity.itemListElement.map((e: { position: number }) => e.position)).toEqual([1, 2]);
    expect(page.mainEntity.itemListElement[0].url).toMatch(/^https?:\/\/.+\/cam-nang\/.+/);
    expect(page.breadcrumb['@id']).toBe(ld['@graph'][1]['@id']);
    expect(ld['@graph'][1].itemListElement.map((c: { name: string }) => c.name)).toEqual(['Trang chủ', 'Cẩm nang sống xanh']);
  });
});

describe('/cam-nang — dải chủ đề', () => {
  const topic = (slug: string, name: string, articleCount: number) => ({ slug, name, intro: `Giới thiệu ${name}`, coverImage: null, articleCount });
  const serve = (topics: unknown) =>
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/articles/topics') {
        if (topics instanceof Error) throw topics;
        return topics;
      }
      return { data: [item(1)], meta: { page: 1, limit: 12, total: 1 } };
    });

  it('mỗi chủ đề có bài là một ô link tới /cam-nang/chu-de/<slug> kèm số bài; chủ đề rỗng không có ô; "Bài mới" đứng dưới dải', async () => {
    serve([topic('me-va-be', 'Mẹ & bé', 3), topic('mua-lanh', 'Mùa lạnh', 0), topic('song-xanh', 'Sống xanh', 1)]);
    const box = await render();
    const tiles = [...box.querySelectorAll('[data-testid="guide-topic-pill"]')];
    expect(tiles.map((t) => t.getAttribute('href'))).toEqual(['/cam-nang/chu-de/me-va-be', '/cam-nang/chu-de/song-xanh']);
    expect(tiles[0]!.textContent).toContain('Mẹ & bé');
    expect(tiles[0]!.textContent).toContain('3');
    expect(box.querySelector('[data-testid="guide-topics"] ul')!.className).toContain('tubu-scroll-fade');
    expect(box.querySelector('[data-testid="guide-topics"] [aria-current="page"]')!.textContent).toBe('Bài mới');
    // Tiêu đề mục chỉ còn cho trình đọc màn hình.
    const headings = [...box.querySelectorAll('h2')];
    expect(headings.map((h) => h.textContent)).toEqual(['Bài mới']);
    expect(headings[0]!.className).toContain('sr-only');
    expect(box.querySelector('[data-testid="guide-topics"]')!.compareDocumentPosition(box.querySelector('[data-testid="article-card"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('chưa có chủ đề nào, API bản cũ (404) hoặc trả thân lạ: không có dải, danh sách bài vẫn hiện', async () => {
    for (const topics of [[], new mocks.FakeNotFound('/articles/topics'), { oops: true }]) {
      serve(topics);
      const box = await render();
      expect(box.querySelector('[data-testid="guide-topics"]')).toBeNull();
      expect(box.querySelectorAll('[data-testid="article-card"]')).toHaveLength(1);
    }
  });

  describe('mục Video', () => {
    const clip = { id: 'v1', mp4Url: 'https://v.test/1.mp4', posterUrl: 'https://v.test/1.jpg', durationSec: 20, title: 'Mẹo', caption: '', indexable: true, publishedAt: '2026-11-30T15:00:00.000Z', products: [] };
    const serveClips = (clips: unknown, topics: unknown[] = [topic('me-va-be', 'Mẹ & bé', 3)]) =>
      mocks.get.mockImplementation(async (path: string) => {
        if (path === '/articles/topics') return topics;
        if (path === '/clips') {
          if (clips instanceof Error) throw clips;
          return clips;
        }
        return { data: [item(1)], meta: { page: 1, limit: 12, total: 1 } };
      });

    it('có video đang đăng: mục "Video" đứng ngay sau "Bài mới", trỏ tới /cam-nang/video', async () => {
      serveClips({ items: [clip], nextCursor: null });
      const items = [...(await render()).querySelectorAll('[data-testid="guide-topics"] li')];
      expect(items.map((x) => x.textContent)).toEqual(['Bài mới', 'Video', 'Mẹ & bé3']);
      expect(items[1]!.querySelector('a')!.getAttribute('href')).toBe('/cam-nang/video');
    });

    it('chưa có chủ đề nào nhưng có video: hàng vẫn hiện để vào được trang video', async () => {
      serveClips({ items: [clip], nextCursor: null }, []);
      expect((await render()).querySelector('[data-testid="guide-topics"] a[href="/cam-nang/video"]')).not.toBeNull();
    });

    it('chưa có video, video thiếu ảnh bìa (trang video không vẽ), API cũ (404), thân lạ hay API video lỗi: không có mục Video, trang vẫn dựng đủ', async () => {
      for (const clips of [{ items: [], nextCursor: null }, { items: [{ ...clip, posterUrl: null }], nextCursor: null }, new mocks.FakeNotFound('/clips'), { oops: true }, new Error('503')]) {
        serveClips(clips);
        const box = await render();
        expect(box.querySelector('a[href="/cam-nang/video"]')).toBeNull();
        expect(box.querySelectorAll('[data-testid="article-card"]')).toHaveLength(1);
      }
    });
  });

  it('API chủ đề lỗi tạm lúc chạy: ném để Next giữ bản đã dựng, không lưu trang thiếu dải', async () => {
    serve(new Error('503'));
    await expect(render()).rejects.toThrow('503');
  });
});

describe('/cam-nang — trang rỗng', () => {
  it('chưa có bài thì noindex (vẫn follow), giữ canonical', async () => {
    mocks.get.mockResolvedValue({ data: [], meta: { page: 1, limit: 12, total: 0 } });
    const meta = await generateMetadata();
    expect(meta.robots).toEqual({ index: false, follow: true });
    expect(meta.alternates).toEqual({ canonical: '/cam-nang' });
  });
});

describe('ghép trang "Xem thêm"', () => {
  it('bỏ bài trùng giữa hai trang, biết còn trang sau', () => {
    const p1 = { data: [item(1), item(2)], meta: { page: 1, limit: 2, total: 3 } };
    const p2 = { data: [item(2), item(3)], meta: { page: 2, limit: 2, total: 3 } };
    expect(mergeArticlePages([p1, p2]).map((a) => a.slug)).toEqual(['bai-1', 'bai-2', 'bai-3']);
    expect(hasMoreArticles([p1])).toBe(true);
    expect(hasMoreArticles([p1, p2])).toBe(false);
    expect(hasMoreArticles([p1, undefined])).toBe(false);
  });
});
