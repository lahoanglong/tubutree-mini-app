import { describe, expect, it } from 'vitest';
import { parseArticleHtml } from '@tubutree/shared-types';
import { productTokenSlugs, splitProductTokens } from './article-product-tokens';

describe('splitProductTokens', () => {
  it('đoạn chỉ có thẻ sản phẩm thành một mục product, giữ thứ tự các nút khác', () => {
    const out = splitProductTokens(parseArticleHtml('<p>A</p><p>{{product:nuoc-tam-be}}</p><p>B</p>'));
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ kind: 'nodes' });
    expect(out[1]).toEqual({ kind: 'product', slug: 'nuoc-tam-be' });
    expect(out[2]).toMatchObject({ kind: 'nodes' });
  });

  it('các nút liền nhau gộp một mục nodes', () => {
    const out = splitProductTokens(parseArticleHtml('<p>A</p><h2>T</h2><p>B</p>'));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'nodes' });
    if (out[0]?.kind === 'nodes') expect(out[0].nodes).toHaveLength(3);
  });

  it('thẻ nằm giữa câu giữ nguyên là chữ', () => {
    const out = splitProductTokens(parseArticleHtml('<p>xem {{product:x}} nhé</p>'));
    expect(out).toHaveLength(1);
    expect(out[0]?.kind).toBe('nodes');
  });

  it('slug sai khuôn không thành thẻ sản phẩm', () => {
    expect(splitProductTokens(parseArticleHtml('<p>{{product:Bad Slug}}</p>'))[0]?.kind).toBe('nodes');
  });

  it('khoảng trắng quanh thẻ không làm mất thẻ', () => {
    expect(splitProductTokens(parseArticleHtml('<p> {{product:a-b}} </p>'))).toEqual([{ kind: 'product', slug: 'a-b' }]);
  });
});

describe('productTokenSlugs', () => {
  it('không trùng, tối đa 4, theo thứ tự xuất hiện', () => {
    const html = ['a', 'b', 'a', 'c', 'd', 'e'].map((s) => `<p>{{product:${s}}}</p>`).join('');
    expect(productTokenSlugs(parseArticleHtml(html))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('không có thẻ thì rỗng', () => {
    expect(productTokenSlugs(parseArticleHtml('<p>x</p>'))).toEqual([]);
  });
});
