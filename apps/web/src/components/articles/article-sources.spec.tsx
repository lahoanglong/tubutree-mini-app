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

import { ArticleSources } from './article-sources';

const html = (el: ReactElement) => {
  const box = document.createElement('div');
  box.innerHTML = renderToStaticMarkup(el);
  return box;
};

describe('ArticleSources', () => {
  it('link nguồn mở tab mới, rel có nofollow và noopener', () => {
    const box = html(<ArticleSources items={[{ label: 'Bộ Y tế: hướng dẫn rửa rau', url: 'https://moh.gov.vn/rua-rau' }]} />);
    const a = box.querySelector('a')!;
    expect(a.getAttribute('href')).toBe('https://moh.gov.vn/rua-rau');
    expect(a.getAttribute('target')).toBe('_blank');
    const rel = a.getAttribute('rel')!.split(' ');
    expect(rel).toEqual(expect.arrayContaining(['nofollow', 'noopener']));
    expect(a.textContent).toBe('Bộ Y tế: hướng dẫn rửa rau');
    expect(box.querySelector('h2')!.textContent).toBe('Nguồn tham khảo');
  });

  it('dữ liệu hỏng trong DB: link không phải http(s) và dòng thiếu nhãn bị bỏ, không thành link javascript:', () => {
    const box = html(
      <ArticleSources
        items={[
          { label: 'Bẫy', url: 'javascript:alert(1)' },
          { label: 'Đường dẫn gốc', url: '/san-pham/x' },
          { label: '  ', url: 'https://example.com/a' },
          { label: 'Hợp lệ', url: 'http://example.com/b' },
        ]}
      />,
    );
    const links = [...box.querySelectorAll('a')];
    expect(links.map((a) => a.textContent)).toEqual(['Hợp lệ']);
    expect(box.innerHTML).not.toContain('javascript:');
  });

  it('không có nguồn hợp lệ: không vẽ gì', () => {
    expect(html(<ArticleSources items={[]} />).innerHTML).toBe('');
    expect(html(<ArticleSources items={[{ label: 'x', url: 'ftp://x' }]} />).innerHTML).toBe('');
  });
});
