import { describe, expect, it } from 'vitest';
import { zoneTabs } from './zone-tabs';

describe('zoneTabs', () => {
  const cards = [{ key: 'gifts', slug: 'hoa' }, { key: 'food', slug: 'an' }];
  it('luôn xếp Tubu Tree, Thực phẩm, Quà tặng dù API trả thứ tự nào', () => {
    expect(zoneTabs(cards, { withMain: true }).map((t) => t.label)).toEqual(['Tubu Tree', 'Thực phẩm', 'Quà tặng']);
  });
  it('không withMain thì không có tab Tubu Tree', () => {
    expect(zoneTabs(cards).map((t) => t.id)).toEqual(['food', 'gifts']);
  });
  it('khu thiếu slug hoặc khóa lạ bị bỏ; không còn khu nào thì rỗng, kể cả withMain', () => {
    expect(zoneTabs([{ key: 'food', slug: '' }, { key: 'x', slug: 'x' }], { withMain: true })).toEqual([]);
    expect(zoneTabs(undefined, { withMain: true })).toEqual([]);
    expect(zoneTabs([{ key: 'food', slug: 'an' }]).map((t) => t.id)).toEqual(['food']);
  });
});
