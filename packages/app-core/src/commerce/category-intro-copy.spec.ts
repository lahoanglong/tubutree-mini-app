import { articleClaimProblems } from '@tubutree/shared-types';
import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TERMS } from '../shop-copy';
import { CATEGORY_ABOUT, categoryAboutTitle } from './category-intro-copy';

describe('CATEGORY_ABOUT: chữ giới thiệu của trang danh mục web', () => {
  const rows = Object.entries(CATEGORY_ABOUT);

  it('đủ 6 nhóm đang có hàng, mỗi nhóm một chủ đề Cẩm nang', () => {
    expect(rows.map(([slug]) => slug).sort()).toEqual(['ca-phe-do-uong', 'cham-soc-ca-nhan', 'cho-be', 'my-pham-thien-nhien', 'nong-san-thuc-pham', 'tay-rua-sinh-hoc']);
    for (const [slug, a] of rows) expect(a.guideTopic, slug).toMatch(/^[a-z0-9-]+$/);
  });

  it.each(rows)('%s: 80–150 chữ, không từ cấm, không câu quảng cáo bị luật chặn', (_slug, a) => {
    const words = a.intro.trim().split(/\s+/).length;
    expect(words).toBeGreaterThanOrEqual(80);
    expect(words).toBeLessThanOrEqual(150);
    for (const t of FORBIDDEN_TERMS) expect(t.pattern.test(a.intro), t.use).toBe(false);
    expect(articleClaimProblems({ title: '', description: '', bodyHtml: `<p>${a.intro}</p>` })).toEqual([]);
  });

  it('tiêu đề khối mang tên danh mục', () => {
    expect(categoryAboutTitle('Cho bé')).toBe('Chọn đồ trong nhóm Cho bé');
  });
});
