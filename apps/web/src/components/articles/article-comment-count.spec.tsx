// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { ArticleCommentCount } from './article-comment-count';

const m = vi.hoisted(() => ({ fetchCommentCounts: vi.fn() }));
vi.mock('@/lib/article-comments', async (orig) => ({ ...(await orig<typeof import('@/lib/article-comments')>()), fetchCommentCounts: m.fetchCommentCounts }));
vi.mock('@/lib/core-http', () => ({ coreHttp: {} }));

let r: Rendered;
let section: HTMLElement | null = null;
const addSection = () => {
  section = document.createElement('section');
  section.id = 'binh-luan';
  document.body.appendChild(section);
};
beforeEach(() => {
  m.fetchCommentCounts.mockReset();
  addSection();
});
afterEach(() => {
  r?.unmount();
  section?.remove();
});
const mount = async () => {
  r = render(<ArticleCommentCount slug="meo-giat-do" />);
  await flush();
};

describe('ArticleCommentCount (dòng "N bình luận" ở đầu bài)', () => {
  it('có bình luận: một liên kết "N bình luận" nhảy tới #binh-luan', async () => {
    m.fetchCommentCounts.mockResolvedValue({ 'meo-giat-do': 1234 });
    await mount();
    const a = r.container.querySelector('a')!;
    expect(a.textContent).toBe('1.234 bình luận');
    expect(a.getAttribute('href')).toBe('#binh-luan');
    expect(m.fetchCommentCounts).toHaveBeenCalledWith(expect.anything(), ['meo-giat-do']);
  });

  it('khối bình luận chưa tải (chưa có #binh-luan): không vẽ link, có rồi thì hiện', async () => {
    section?.remove();
    m.fetchCommentCounts.mockResolvedValue({ 'meo-giat-do': 5 });
    await mount();
    expect(r.container.innerHTML).toBe('');
    addSection();
    await flush();
    expect(r.container.querySelector('a')?.getAttribute('href')).toBe('#binh-luan');
  });

  it.each([
    ['0 bình luận', { 'meo-giat-do': 0 }],
    ['cờ tắt (API trả rỗng)', {}],
  ])('%s: không vẽ gì', async (_n, counts) => {
    m.fetchCommentCounts.mockResolvedValue(counts);
    await mount();
    expect(r.container.innerHTML).toBe('');
  });

  it('lỗi mạng: không vẽ gì', async () => {
    m.fetchCommentCounts.mockRejectedValue(new Error('x'));
    await mount();
    expect(r.container.innerHTML).toBe('');
  });
});
