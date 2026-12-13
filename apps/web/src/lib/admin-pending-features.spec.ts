import { describe, expect, it } from 'vitest';
import { FEATURE_FLAGS } from './admin-feature-flags';
import { PENDING_ZONES, conditionSentences, firstSentence, pendingFeatureGroups, zoneOf } from './admin-pending-features';

const allOff = () => false;

describe('zoneOf', () => {
  it('mọi cờ có khu, không cờ nào rơi vào "Khác"', () => {
    expect(FEATURE_FLAGS.filter((f) => zoneOf(f.key) === 'Khác').map((f) => f.key)).toEqual([]);
  });

  it.each([
    ['zones.food_enabled', 'Thực phẩm'],
    ['zones.enabled', 'Thực phẩm'],
    ['zones.flower_enabled', 'Hoa & Quà'],
    ['miniapp.live_enabled', 'Mini App'],
    ['reviews.helpful_enabled', 'Đánh giá'],
    ['catalog.refill_variant_ui_enabled', 'Refill & mua lại'],
    ['retention.refill_21d_reminder_enabled', 'Refill & mua lại'],
  ])('%s → %s', (key, zone) => expect(zoneOf(key)).toBe(zone));
});

describe('câu điều kiện trong mô tả', () => {
  it('tách câu "Chỉ có tác dụng khi..." và "Cần..."', () => {
    expect(conditionSentences('Làm A. Chỉ có tác dụng khi B bật. Cần có C.')).toEqual(['Chỉ có tác dụng khi B bật.', 'Cần có C.']);
    expect(conditionSentences('Làm A, không điều kiện.')).toEqual([]);
  });
  it('câu đầu', () => {
    expect(firstSentence('Khách thấy X. Rồi Y.')).toBe('Khách thấy X.');
    expect(firstSentence('Không dấu chấm')).toBe('Không dấu chấm');
  });
});

describe('pendingFeatureGroups', () => {
  it('chỉ gồm cờ đang tắt, mỗi cờ đúng một lần, khu đúng thứ tự', () => {
    const groups = pendingFeatureGroups(allOff);
    const keys = groups.flatMap((g) => g.items.map((i) => i.flag.key));
    expect(keys.sort()).toEqual(FEATURE_FLAGS.map((f) => f.key).sort());
    const order = groups.map((g) => PENDING_ZONES.indexOf(g.zone));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('cờ đang bật không có trong danh sách', () => {
    const groups = pendingFeatureGroups((f) => f.key === 'zones.food_enabled');
    expect(groups.flatMap((g) => g.items).some((i) => i.flag.key === 'zones.food_enabled')).toBe(false);
  });

  it('cờ khu: có "khách sẽ thấy" và điều kiện còn thiếu, kể cả cờ phụ thuộc đang tắt', () => {
    const food = pendingFeatureGroups(allOff).find((g) => g.zone === 'Thực phẩm')?.items.find((i) => i.flag.key === 'zones.food_enabled');
    expect(food?.customerSees).toMatch(/chợ tươi/);
    expect(food?.needs.some((n) => n.startsWith('Bật trước: Khu hàng riêng'))).toBe(true);
    expect(food?.needs.some((n) => /Chợ Deli/.test(n))).toBe(true);
  });

  it('cờ phụ thuộc đã bật thì không còn dòng "Bật trước"', () => {
    const groups = pendingFeatureGroups((f) => f.key === 'zones.enabled');
    const food = groups.flatMap((g) => g.items).find((i) => i.flag.key === 'zones.food_enabled');
    expect(food?.needs.some((n) => n.startsWith('Bật trước'))).toBe(false);
  });

  it('tất cả bật: danh sách rỗng', () => {
    expect(pendingFeatureGroups(() => true)).toEqual([]);
  });
});
