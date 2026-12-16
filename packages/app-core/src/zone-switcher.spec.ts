import { describe, expect, it } from 'vitest';
import { zoneCrossSellOf, zoneOfSlug, zoneTabsOf } from './zone-switcher';

const ON = { zoneCards: [{ key: 'food' as const, slug: 'cho-deli' }], flowerZoneEnabled: true };

describe('zoneTabsOf', () => {
  it('cờ tắt / thiếu cấu hình / API cũ: không có tab nào (không vẽ gì)', () => {
    expect(zoneTabsOf(undefined)).toEqual([]);
    expect(zoneTabsOf({})).toEqual([]);
    expect(zoneTabsOf({ zoneCards: [], flowerZoneEnabled: false })).toEqual([]);
    expect(zoneTabsOf({ flowerZoneEnabled: 'true' as never })).toEqual([]);
  });
  it('ba mảng đúng thứ tự Homecare, Thực phẩm, Hoa', () => {
    expect(zoneTabsOf(ON).map((t) => [t.key, t.label])).toEqual([['main', 'Homecare'], ['food', 'Thực phẩm'], ['flower', 'Hoa']]);
    expect(zoneTabsOf(ON)[1]!.slug).toBe('cho-deli');
  });
  it('Mini App bỏ Hoa (chưa đặt hoa được); chỉ Hoa bật thì web vẫn có 2 tab', () => {
    expect(zoneTabsOf(ON, { includeFlower: false }).map((t) => t.key)).toEqual(['main', 'food']);
    expect(zoneTabsOf({ flowerZoneEnabled: true }).map((t) => t.key)).toEqual(['main', 'flower']);
    expect(zoneTabsOf({ flowerZoneEnabled: true }, { includeFlower: false })).toEqual([]);
  });
  it('bỏ thẻ khu lạ, thiếu slug hoặc trùng khu', () => {
    const t = zoneTabsOf({ zoneCards: [{ key: 'x', slug: 'a' }, { key: 'food', slug: '' }, { key: 'food', slug: 'f1' }, { key: 'food', slug: 'f2' }] });
    expect(t.map((x) => [x.key, x.slug])).toEqual([['main', undefined], ['food', 'f1']]);
  });
});

describe('zoneCrossSellOf', () => {
  const tabs = zoneTabsOf(ON);
  it('một gợi ý duy nhất, theo thứ tự ưu tiên', () => {
    expect(zoneCrossSellOf(tabs, 'food')?.tab.key).toBe('flower');
    expect(zoneCrossSellOf(tabs, 'flower')?.tab.key).toBe('main');
    expect(zoneCrossSellOf(tabs, 'main')?.tab.key).toBe('food');
  });
  it('khu đích không bật thì sang khu kế; không có gì thì null', () => {
    expect(zoneCrossSellOf(zoneTabsOf(ON, { includeFlower: false }), 'food')?.tab.key).toBe('main');
    expect(zoneCrossSellOf([], 'main')).toBeNull();
  });
});

describe('zoneOfSlug', () => {
  it('nhận khu food theo slug; hoa chỉ khi cờ bật; còn lại main', () => {
    expect(zoneOfSlug(ON, 'cho-deli')).toBe('food');
    expect(zoneOfSlug(ON, 'la-vie-est-belle', 'la-vie-est-belle')).toBe('flower');
    expect(zoneOfSlug({ flowerZoneEnabled: false }, 'la-vie-est-belle', 'la-vie-est-belle')).toBe('main');
    expect(zoneOfSlug(ON, 'khac')).toBe('main');
  });
});
