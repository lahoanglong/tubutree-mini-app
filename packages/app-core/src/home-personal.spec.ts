import { describe, expect, it } from 'vitest';
import { PRODUCT_SLUG_MAX, VIEWED_PICKS_SLUGS_MAX } from '@tubutree/shared-types';
import { personalSuggestions, recentInSuggest, viewedPickSlugs } from './home-personal';

describe('viewedPickSlugs', () => {
  it('mới nhất trước, tối đa 8 slug', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ slug: `s${i}` }));
    expect(VIEWED_PICKS_SLUGS_MAX).toBe(8);
    expect(viewedPickSlugs(items)).toEqual(['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's7']);
    expect(viewedPickSlugs([])).toEqual([]);
  });
  it('8 slug dài nhất vẫn vừa trần độ dài API', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ slug: `${i}`.padEnd(PRODUCT_SLUG_MAX, 'x') }));
    expect(viewedPickSlugs(items)).toHaveLength(8);
  });
});

describe('recentInSuggest', () => {
  it('cờ tắt: không bao giờ', () => {
    for (const k of ['new', 'returning', 'unknown'] as const) expect(recentInSuggest(k, false)).toBe(false);
  });
  it('cờ bật: khách mới (và lúc chưa biết) có dải trong khối Gợi ý, khách cũ đã có ở khối Mua lại', () => {
    expect(recentInSuggest('new', true)).toBe(true);
    expect(recentInSuggest('unknown', true)).toBe(true);
    expect(recentInSuggest('returning', true)).toBe(false);
  });
});

describe('personalSuggestions', () => {
  it('món theo lịch sử xem đứng trước món theo đơn đã mua; thiếu dữ liệu thì bỏ qua', () => {
    expect(personalSuggestions(['v1', 'v2'], ['f1'])).toEqual(['v1', 'v2', 'f1']);
    expect(personalSuggestions(undefined, ['f1'])).toEqual(['f1']);
    expect(personalSuggestions(['v1'], undefined)).toEqual(['v1']);
  });
});
