import { describe, expect, it } from 'vitest';
import { REEL_MAX_ITEMS, reelItems, type ReelCandidate } from './story-reel';
import { countReelEligible, REEL_MIN_ITEMS } from './story-reel-eligible';

const card = (i: number, over: Partial<ReelCandidate> = {}): ReelCandidate => ({
  slug: `s${i}`, name: `Món ${i}`, thumbnail: `/i${i}.jpg`, inStock: true, ...over,
});

describe('countReelEligible khớp reelItems (cùng luật lọc, không kéo story-reel vào entry Mini)', () => {
  const cases: Array<[string, Array<ReelCandidate>]> = [
    ['rỗng', []],
    ['đủ 3 món', [card(1), card(2), card(3)]],
    ['2 món đủ + hết hàng + thiếu ảnh + đối tác + trùng slug', [card(1), card(2), card(3, { inStock: false }), card(4, { thumbnail: ' ' }), card(5, { fulfiller: { kind: 'PARTNER' } }), card(1)]],
    ['tên trắng', [card(1), card(2), card(3, { name: '  ' }), card(4)]],
    ['quá trần', Array.from({ length: REEL_MAX_ITEMS + 5 }, (_, i) => card(i))],
  ];
  it.each(cases)('%s', (_n, cards) => {
    expect(countReelEligible(cards) >= REEL_MIN_ITEMS).toBe(reelItems(cards).length > 0);
  });
  it('null/undefined coi như rỗng', () => {
    expect(countReelEligible(null)).toBe(0);
    expect(countReelEligible(undefined)).toBe(0);
  });
});
