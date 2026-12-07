// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { ArticleCard } from '@/components/articles/article-card';

const m = vi.hoisted(() => ({ counts: vi.fn(), page: vi.fn(), on: { value: true } }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('@/lib/core-http', () => ({ coreHttp: {} }));
vi.mock('@/lib/use-public-config', async (orig) => ({ ...(await orig<typeof import('@/lib/use-public-config')>()), useArticleCommentsEnabled: () => m.on.value }));
vi.mock('@/lib/article-comments', async (orig) => ({ ...(await orig<typeof import('@/lib/article-comments')>()), fetchCommentCounts: m.counts }));
vi.mock('@/lib/articles', async (orig) => ({ ...(await orig<typeof import('@/lib/articles')>()), fetchArticlePage: m.page }));

import { ArticleList } from './article-list';

const a = (n: number) => ({ slug: `bai-${n}`, title: `Bài ${n}`, description: 'mô tả', coverImage: null, coverAlt: null, publishedAt: '2026-11-30T15:00:00.000Z', updatedAt: '2026-11-30T15:00:00.000Z' });
const initial = { data: [a(1), a(2), a(3)], meta: { page: 1, limit: 12, total: 3 } };

let r: Rendered;
beforeEach(() => {
  m.on.value = true;
  m.counts.mockReset().mockResolvedValue({ 'bai-1': 12, 'bai-2': 0 });
});
afterEach(() => r?.unmount());

describe('số bình luận trên thẻ bài', () => {
  it('ArticleCard: có số thì hiện "N bình luận", 0 hoặc thiếu thì không hiện gì', () => {
    r = render(<ArticleCard article={a(1)} commentCount={1234} />);
    expect(r.container.textContent).toContain('1.234 bình luận');
    r.unmount();
    r = render(<ArticleCard article={a(1)} commentCount={0} />);
    expect(r.container.textContent).not.toContain('bình luận');
    r.unmount();
    r = render(<ArticleCard article={a(1)} />);
    expect(r.container.textContent).not.toContain('bình luận');
  });

  it('danh sách hỏi số theo đúng các slug đang hiện, một lần, và gắn vào thẻ', async () => {
    r = render(<ArticleList initial={initial} />);
    await flush();
    expect(m.counts).toHaveBeenCalledTimes(1);
    expect(m.counts.mock.calls[0]![1]).toEqual(['bai-1', 'bai-2', 'bai-3']);
    const cards = [...r.container.querySelectorAll('[data-testid="article-card"]')];
    expect(cards[0]!.textContent).toContain('12 bình luận');
    expect(cards[1]!.textContent).not.toContain('bình luận');
    expect(cards[2]!.textContent).not.toContain('bình luận');
  });

  it('L12-20: cấu hình công khai chưa bật cờ bình luận: KHÔNG hỏi số (không sinh request 404), danh sách vẫn đủ thẻ', async () => {
    m.on.value = false;
    r = render(<ArticleList initial={initial} />);
    await flush();
    expect(m.counts).not.toHaveBeenCalled();
    expect(r.container.querySelectorAll('[data-testid="article-card"]')).toHaveLength(3);
    expect(r.container.textContent).not.toContain('bình luận');
  });

  it('cờ tắt (số rỗng): danh sách vẫn đủ thẻ, không báo lỗi', async () => {
    m.counts.mockResolvedValue({});
    r = render(<ArticleList initial={initial} />);
    await flush();
    expect(r.container.querySelectorAll('[data-testid="article-card"]')).toHaveLength(3);
    expect(r.container.querySelector('[role="alert"]')).toBeNull();
    expect(r.container.textContent).not.toContain('bình luận');
  });
});
