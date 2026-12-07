// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { click, render, type Rendered } from '@/test-utils/dom';
import { READER_COPY as C } from '@/lib/article-reader-copy';
import { ArticleToc, TOC_MIN_HEADINGS } from './article-toc';

const H = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `muc-${i + 1}`, text: `Mục ${i + 1}` }));
let r: Rendered;
afterEach(() => r?.unmount());

describe('ArticleToc', () => {
  it('ngưỡng cố định: 2 đề mục không có mục lục, 3 đề mục thì có', () => {
    expect(TOC_MIN_HEADINGS).toBe(3);
    r = render(<ArticleToc headings={H(2)} />);
    expect(r.container.querySelector('nav')).toBeNull();
    r.unmount();
    r = render(<ArticleToc headings={H(3)} />);
    expect(r.container.querySelector('nav')).not.toBeNull();
  });

  it(`ít hơn ${TOC_MIN_HEADINGS} đề mục: không vẽ gì`, () => {
    r = render(<ArticleToc headings={H(TOC_MIN_HEADINGS - 1)} />);
    expect(r.container.innerHTML).toBe('');
  });

  it('đủ đề mục: danh sách link #id theo thứ tự, trong nav có tên', () => {
    r = render(<ArticleToc headings={H(4)} />);
    const nav = r.container.querySelector('nav[data-testid="article-toc"]')!;
    expect(nav.getAttribute('aria-label')).toBe(C.tocTitle);
    expect([...nav.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['#muc-1', '#muc-2', '#muc-3', '#muc-4']);
    expect(nav.textContent).toContain('Mục 3');
  });

  it('điện thoại: mặc định thu gọn (aria-expanded=false, danh sách ẩn dưới md); bấm nút thì mở, bấm lại thì gập', () => {
    r = render(<ArticleToc headings={H(3)} />);
    const btn = r.container.querySelector('button[aria-expanded]') as HTMLButtonElement;
    const list = r.container.querySelector('ol')!;
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(list.className).toContain('hidden');
    expect(list.className).toContain('md:block');
    expect(btn.getAttribute('aria-controls')).toBe(list.id);
    click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(list.className).not.toMatch(/(^|\s)hidden(\s|$)/);
    click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('nút chỉ hiện ở điện thoại (md:hidden); chọn một mục thì mục lục gập lại', () => {
    r = render(<ArticleToc headings={H(3)} />);
    const btn = r.container.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(btn.className).toContain('md:hidden');
    click(btn);
    click(r.container.querySelector('a[href="#muc-2"]'));
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  it('nút đổi nhãn theo trạng thái (mở / thu gọn)', () => {
    r = render(<ArticleToc headings={H(3)} />);
    const btn = r.container.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(btn.textContent).toContain(C.tocOpen);
    click(btn);
    expect(btn.textContent).toContain(C.tocClose);
  });
});
