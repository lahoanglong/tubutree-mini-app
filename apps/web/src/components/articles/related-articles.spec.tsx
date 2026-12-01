// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { RelatedArticles } from './related-articles';

const item = (n: number, cover: string | null = `https://img.test/${n}.jpg`) => ({
  slug: `bai-${n}`,
  title: `Bài ${n}: mẹo dùng nước rửa chén`,
  description: 'x',
  coverImage: cover,
  coverAlt: null,
  publishedAt: '2026-11-30T15:00:00.000Z',
  updatedAt: '2026-11-30T15:00:00.000Z',
});

const html = (el: ReactElement) => {
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(el);
  return box;
};

describe('RelatedArticles (khối "Cẩm nang liên quan" ở trang sản phẩm)', () => {
  it('rỗng hoặc chưa tải được: không vẽ gì (không khối rỗng, không tiêu đề trơ)', () => {
    expect(html(<RelatedArticles items={[]} />).innerHTML).toBe('');
    expect(html(<RelatedArticles items={undefined} />).innerHTML).toBe('');
  });

  it('mỗi bài một dòng là link tới /cam-nang/<slug>, có ảnh nhỏ và tiêu đề; tiêu đề khối là h2', () => {
    const box = html(<RelatedArticles items={[item(1), item(2, null)]} />);
    expect(box.querySelector('h2')!.textContent).toBe('Cẩm nang liên quan');
    const links = [...box.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/cam-nang/bai-1', '/cam-nang/bai-2']);
    expect(links[0]!.querySelector('img')!.getAttribute('src')).toBe('https://img.test/1.jpg');
    expect(links[1]!.querySelector('img')).toBeNull();
    expect(links[0]!.textContent).toContain('Bài 1');
  });

  it('tối đa 3 dòng dù API trả nhiều hơn; không có nút nào ngoài các link', () => {
    const box = html(<RelatedArticles items={[1, 2, 3, 4, 5].map((n) => item(n))} />);
    expect(box.querySelectorAll('a')).toHaveLength(3);
    expect(box.querySelectorAll('button')).toHaveLength(0);
  });
});
