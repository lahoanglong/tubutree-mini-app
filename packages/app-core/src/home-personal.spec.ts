import { beforeEach, describe, expect, it } from 'vitest';
import { PRODUCT_SLUG_MAX, VIEWED_PICKS_SLUGS_MAX } from '@tubutree/shared-types';
import { lockPickSlugs, personalSuggestions, recentInSuggest, resetPickSlugsLock, sessionPickSlugs, suggestHidden, viewedPickSlugs } from './home-personal';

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
  it('cờ bật: chỉ khách mới có dải trong khối Gợi ý; khách cũ đã có ở khối Mua lại; lúc chưa biết loại khách thì chưa vẽ (khách cũ chốt sau sẽ làm dải biến mất, trang nhảy)', () => {
    expect(recentInSuggest('new', true)).toBe(true);
    expect(recentInSuggest('unknown', true)).toBe(false);
    expect(recentInSuggest('returning', true)).toBe(false);
  });
});

describe('sessionPickSlugs / lockPickSlugs: lưới Gợi ý đã hiện thì không xáo lại trong phiên', () => {
  beforeEach(() => resetPickSlugsLock());
  it('chưa chốt: theo lịch sử xem mới nhất', () => {
    expect(sessionPickSlugs(['a'])).toEqual(['a']);
    expect(sessionPickSlugs(['b', 'a'])).toEqual(['b', 'a']);
  });
  it('đã chốt (lưới đã hiện): giữ danh sách lúc chốt dù khách xem thêm món, chốt lần sau không đè', () => {
    lockPickSlugs(['a']);
    lockPickSlugs(['b', 'a']);
    expect(sessionPickSlugs(['c', 'b', 'a'])).toEqual(['a']);
  });
  it('chốt cả khi chưa xem món nào: thứ tự lưới đã hiện vẫn giữ nguyên tới lần mở sau', () => {
    lockPickSlugs([]);
    expect(sessionPickSlugs(['a'])).toEqual([]);
  });
});

describe('suggestHidden', () => {
  it('có dải Đã xem: lưới bỏ thêm mọi món đã xem (một món không hiện hai lần sát nhau); không có dải thì giữ nguyên tập loại', () => {
    const exclude = new Set(['k']);
    expect([...suggestHidden(exclude, [{ slug: 'a' }, { slug: 'b' }], true)].sort()).toEqual(['a', 'b', 'k']);
    expect(suggestHidden(exclude, [{ slug: 'a' }], false)).toBe(exclude);
  });
});

describe('personalSuggestions', () => {
  it('món theo lịch sử xem đứng trước món theo đơn đã mua; thiếu dữ liệu thì bỏ qua', () => {
    expect(personalSuggestions(['v1', 'v2'], ['f1'])).toEqual(['v1', 'v2', 'f1']);
    expect(personalSuggestions(undefined, ['f1'])).toEqual(['f1']);
    expect(personalSuggestions(['v1'], undefined)).toEqual(['v1']);
  });
});
