// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ counts: vi.fn(), page: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('@/lib/core-http', () => ({ coreHttp: {} }));
vi.mock('@/lib/use-public-config', async (orig) => ({ ...(await orig<typeof import('@/lib/use-public-config')>()), useArticleCommentsEnabled: () => false }));
vi.mock('@/lib/article-comments', async (orig) => ({ ...(await orig<typeof import('@/lib/article-comments')>()), fetchCommentCounts: m.counts }));
vi.mock('@/lib/articles', async (orig) => ({ ...(await orig<typeof import('@/lib/articles')>()), fetchArticlePage: m.page }));

import { ArticleList } from './article-list';

const a = (n: number) => ({ slug: `bai-${n}`, title: `Bài ${n}`, description: 'mô tả', coverImage: `https://example.test/c${n}.webp`, coverAlt: null, publishedAt: '2026-11-30T15:00:00.000Z', updatedAt: '2026-11-30T15:00:00.000Z' });
const initial = { data: [a(1), a(2), a(3), a(4)], meta: { page: 1, limit: 12, total: 4 } };

let r: Rendered;
beforeEach(() => m.counts.mockReset().mockResolvedValue({}));
afterEach(() => r?.unmount());

const high = (c: HTMLElement) => [...c.querySelectorAll('img')].filter((i) => i.getAttribute('fetchpriority') === 'high' || i.getAttribute('fetchPriority') === 'high');

describe('LCP trang Cẩm nang: đúng 1 ảnh ưu tiên', () => {
  it('có bài nổi bật (skipFirst=1): danh sách không ảnh nào ưu tiên, mọi ảnh lười tải (bài nổi bật là ảnh ưu tiên duy nhất của trang)', () => {
    r = render(<ArticleList initial={initial} skipFirst={1} />);
    const imgs = [...r.container.querySelectorAll('img')];
    expect(imgs).toHaveLength(3);
    expect(high(r.container)).toHaveLength(0);
    expect(imgs.every((i) => i.getAttribute('loading') === 'lazy')).toBe(true);
  });

  it('không có bài nổi bật (tìm kiếm / chủ đề): chỉ ảnh đầu tiên ưu tiên', () => {
    r = render(<ArticleList initial={initial} />);
    const imgs = [...r.container.querySelectorAll('img')];
    expect(high(r.container)).toHaveLength(1);
    expect(imgs[0]!.getAttribute('loading')).toBe('eager');
    expect(imgs.slice(1).every((i) => i.getAttribute('loading') === 'lazy')).toBe(true);
  });

  it('ảnh thẻ khai kích thước gốc 1200x675 và height:auto để giữ khung 16:9 (không bị thuộc tính height kéo thành 675px)', () => {
    r = render(<ArticleList initial={initial} />);
    const img = r.container.querySelector('img')!;
    expect(img.getAttribute('width')).toBe('1200');
    expect(img.getAttribute('height')).toBe('675');
    expect(img.style.height).toBe('auto');
    expect(img.style.aspectRatio).toBe('16 / 9');
  });
});
