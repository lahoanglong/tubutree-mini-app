import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ArticleSummary } from '@/lib/articles';

vi.mock('next/link', () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => <a href={href} {...p}>{children}</a>,
}));

import { CategoryAbout } from './category-about';

const ARTICLES = [{ slug: 'bai-1', title: 'Bài 1' }] as unknown as ArticleSummary[];
const render = () => renderToStaticMarkup(<CategoryAbout name="Cho bé" intro="Đoạn giới thiệu." articles={ARTICLES} />);

describe('CategoryAbout: cuối trang danh mục', () => {
  it('hiện ở mọi khổ màn hình: khung không mang lớp ẩn', () => {
    const html = render();
    expect(/<div[^>]*data-testid="category-about"[^>]*>/.exec(html)![0]).not.toMatch(/\bhidden\b/);
    expect(html).toContain('Chọn đồ trong nhóm Cho bé');
    expect(html).toContain('Đoạn giới thiệu.');
  });

  it('khối Cẩm nang tự có đệm ngang ở điện thoại nên bọc tubu-bleed để thẳng lề với đoạn chữ', () => {
    expect(render()).toMatch(/<div class="tubu-bleed"><section data-pdp-block="guides"/);
  });
});
