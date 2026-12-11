// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ counts: vi.fn(), page: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: {} }));
vi.mock('@/lib/article-comments', async (orig) => ({ ...(await orig<typeof import('@/lib/article-comments')>()), fetchCommentCounts: m.counts }));
vi.mock('@/lib/articles', async (orig) => ({ ...(await orig<typeof import('@/lib/articles')>()), fetchArticlePage: m.page }));

import { resetReadLaterMemoryForTest, toggleReadLater } from '@tubutree/app-core/guide/read-later';
import { ArticleSearch } from './article-search';

const a = (n: number, title = `Bài ${n}`) => ({ slug: `bai-${n}`, title, description: 'mô tả', coverImage: null, coverAlt: null, publishedAt: '2026-11-30T15:00:00.000Z', updatedAt: '2026-11-30T15:00:00.000Z' });
const initial = { data: [a(1), a(2)], meta: { page: 1, limit: 12, total: 2 } };

let r: Rendered;
const input = () => r.container.querySelector<HTMLInputElement>('input[type="search"]')!;
const titles = () => [...r.container.querySelectorAll('[data-testid="article-card"]')].map((c) => c.textContent);
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

beforeEach(() => {
  m.counts.mockReset().mockResolvedValue({});
  m.page.mockReset();
});
afterEach(() => {
  r?.unmount();
});

describe('tìm trong Cẩm nang (web)', () => {
  it('tìm tức thì: gõ không dấu là lọc ngay bài đã có, chưa đợi 300ms; máy chủ về thì thay kết quả', async () => {
    m.page.mockResolvedValue({ data: [a(9, 'Rửa rau củ từ máy chủ')], meta: { page: 1, limit: 12, total: 1 } });
    const withTitles = { data: [a(1, 'Cách rửa rau củ sạch'), a(2, 'Nước giặt hữu cơ')], meta: { page: 1, limit: 12, total: 2 } };
    r = render(<ArticleSearch initial={withTitles} />);
    await flush();
    typeInto(input(), 'rua rau');
    await flush();
    expect(m.page).not.toHaveBeenCalled();
    expect(r.container.querySelector('[data-testid="guide-instant"]')).not.toBeNull();
    expect(titles()).toEqual([expect.stringContaining('Cách rửa rau củ sạch')]);
    await wait(350);
    await flush();
    expect(r.container.querySelector('[data-testid="guide-instant"]')).toBeNull();
    expect(titles()).toEqual([expect.stringContaining('Rửa rau củ từ máy chủ')]);
  });

  it('ô trống: không có khối tìm tức thì; khối "Đọc sau" chỉ hiện khi đã lưu bài', async () => {
    window.localStorage.clear();
    resetReadLaterMemoryForTest();
    r = render(<ArticleSearch initial={initial} />);
    await flush();
    expect(r.container.querySelector('[data-testid="guide-instant"]')).toBeNull();
    expect(r.container.querySelector('[data-testid="guide-read-later"]')).toBeNull();
    r.unmount();
    toggleReadLater({ slug: 'bai-5', title: 'Bài đã lưu' }, 1, window.localStorage);
    r = render(<ArticleSearch initial={initial} />);
    await flush();
    const shelf = r.container.querySelector('[data-testid="guide-read-later"]')!;
    expect(shelf.textContent).toContain('Bài đã lưu');
    expect(shelf.querySelector('a')!.getAttribute('href')).toBe('/cam-nang/bai-5');
  });

  it('ô trống: danh sách mới nhất của máy chủ, không gọi API tìm', async () => {
    r = render(<ArticleSearch initial={initial} />);
    await flush();
    expect(r.container.querySelector('form[role="search"]')).not.toBeNull();
    expect(titles()).toHaveLength(2);
    expect(m.page).not.toHaveBeenCalled();
  });

  it('gõ "rua rau": chờ 300ms rồi gọi API với q đã bỏ khoảng trắng thừa, hiện kết quả (không dấu vẫn ra bài có dấu do API xử lý)', async () => {
    m.page.mockResolvedValue({ data: [a(9, 'Cách rửa rau củ sạch')], meta: { page: 1, limit: 12, total: 1 } });
    r = render(<ArticleSearch initial={initial} />);
    await flush();
    typeInto(input(), '  rua rau ');
    await wait(50);
    expect(m.page).not.toHaveBeenCalled();
    await wait(320);
    await flush();
    expect(m.page).toHaveBeenCalledTimes(1);
    expect(m.page.mock.calls[0]![1]).toMatchObject({ page: 1, q: 'rua rau' });
    expect(titles()).toEqual([expect.stringContaining('Cách rửa rau củ sạch')]);
  });

  it('không có bài khớp: câu rỗng nêu từ khoá + gợi ý bài mới nhất bên dưới', async () => {
    m.page.mockResolvedValue({ data: [], meta: { page: 1, limit: 12, total: 0 } });
    r = render(<ArticleSearch initial={initial} />);
    await flush();
    typeInto(input(), 'xyz');
    await wait(350);
    await flush();
    const empty = r.container.querySelector('[data-testid="guide-search-empty"]')!;
    expect(empty.textContent).toContain('Chưa có bài nào khớp “xyz”');
    expect(empty.textContent).toContain('Thử từ khoá ngắn hơn');
    expect(titles()).toHaveLength(2);
  });

  it('"Xoá tìm kiếm" xoá ô và quay về danh sách mới nhất', async () => {
    m.page.mockResolvedValue({ data: [], meta: { page: 1, limit: 12, total: 0 } });
    r = render(<ArticleSearch initial={initial} />);
    await flush();
    typeInto(input(), 'xyz');
    await wait(350);
    await flush();
    click([...r.container.querySelectorAll('button')].find((b) => b.textContent === 'Xoá tìm kiếm')!);
    await flush();
    expect(input().value).toBe('');
    expect(r.container.querySelector('[data-testid="guide-search-empty"]')).toBeNull();
    expect(titles()).toHaveLength(2);
  });

  it('API tìm lỗi: báo lỗi kèm Thử lại, không báo "chưa có bài"', async () => {
    m.page.mockRejectedValue(new Error('500'));
    r = render(<ArticleSearch initial={initial} />);
    await flush();
    typeInto(input(), 'rau');
    await wait(350);
    await flush();
    expect(r.container.querySelector('[data-testid="guide-search-empty"]')).toBeNull();
    expect(r.container.querySelector('[role="alert"]')).not.toBeNull();
  });
});

describe('bài nổi bật đầu trang Cẩm nang', () => {
  it('chưa tìm: bài mới nhất là bài nổi bật (kèm lối sang sản phẩm theo chủ đề), danh sách bên dưới không lặp bài đó', async () => {
    const withTopic = { ...initial, data: [{ ...initial.data[0]!, topic: { slug: 'me-va-be', name: 'Mẹ & bé' } }, ...initial.data.slice(1)] };
    r = render(<ArticleSearch initial={withTopic} />);
    await flush();
    const hero = r.container.querySelector('[data-testid="guide-featured"]')!;
    expect(hero.querySelector('[data-featured]')).not.toBeNull();
    expect(hero.querySelector('[data-testid="guide-featured-shop"]')!.getAttribute('href')).toBe('/san-pham?q=M%E1%BA%B9%20%26%20b%C3%A9');
    const all = [...r.container.querySelectorAll('[data-testid="article-card"]')];
    expect(all).toHaveLength(initial.data.length);
    const titlesShown = all.map((c) => c.querySelector('h3')!.textContent);
    expect(new Set(titlesShown).size).toBe(titlesShown.length);
  });

  it('bài nổi bật không có chủ đề: không có lối sản phẩm; đang tìm: không có bài nổi bật', async () => {
    r = render(<ArticleSearch initial={initial} />);
    await flush();
    expect(r.container.querySelector('[data-testid="guide-featured"]')).not.toBeNull();
    expect(r.container.querySelector('[data-testid="guide-featured-shop"]')).toBeNull();
    m.page.mockResolvedValue({ data: [], meta: { page: 1, limit: 12, total: 0 } });
    typeInto(input(), 'xyz');
    await wait(350);
    await flush();
    expect(r.container.querySelector('[data-testid="guide-featured"]')).toBeNull();
  });
});
