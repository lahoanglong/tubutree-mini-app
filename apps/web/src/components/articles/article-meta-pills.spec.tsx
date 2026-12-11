// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ArticleMetaPills } from './article-meta-pills';

let r: Rendered;
afterEach(() => r?.unmount());

describe('ArticleMetaPills', () => {
  it('pill chủ đề là liên kết cao tối thiểu 44px, kèm thời lượng đọc', () => {
    r = render(<ArticleMetaPills topic={{ slug: 'me-va-be', name: 'Mẹ & bé' }} minutes={4} />);
    const pill = r.container.querySelector('[data-testid="article-topic-pill"]') as HTMLAnchorElement;
    expect(pill.textContent).toBe('Mẹ & bé');
    expect(pill.getAttribute('href')).toContain('me-va-be');
    expect(pill.className).toContain('min-h-11');
    expect(r.container.querySelector('[data-testid="article-reading-time"]')?.textContent).toBe('4 phút đọc');
  });

  it('bài không có chủ đề: chỉ còn thời lượng, không pill rỗng', () => {
    r = render(<ArticleMetaPills topic={null} minutes={1} />);
    expect(r.container.querySelector('[data-testid="article-topic-pill"]')).toBeNull();
    expect(r.container.textContent).toBe('1 phút đọc');
  });

  it('hàng tự xuống dòng và pill co lại được, không tràn ngang ở 360px', () => {
    r = render(<ArticleMetaPills topic={{ slug: 'x', name: 'Một chủ đề có tên rất dài rất dài rất dài rất dài' }} minutes={9} />);
    expect((r.container.firstElementChild as HTMLElement).className).toContain('flex-wrap');
    expect(r.container.querySelector('[data-testid="article-topic-pill"]')?.className).toContain('max-w-full');
    expect(r.container.querySelector('[data-testid="article-topic-pill"] span')?.className).toContain('truncate');
  });
});
