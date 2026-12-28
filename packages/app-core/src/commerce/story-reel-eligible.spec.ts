import { describe, expect, it } from 'vitest';
import { REEL_MAX_ITEMS, reelItems, type ReelCandidate } from './story-reel';
import { countReelEligible, REEL_MIN_ITEMS } from './story-reel-eligible';
import { STORY_SLUGS } from './story-slugs';

const card = (i: number, over: Partial<ReelCandidate> = {}): ReelCandidate => ({
  slug: STORY_SLUGS[i]!, name: `Món ${i}`, thumbnail: `/i${i}.jpg`, inStock: true, ...over,
});

describe('countReelEligible khớp reelItems (cùng luật lọc, không kéo story-reel vào entry Mini)', () => {
  const cases: Array<[string, Array<ReelCandidate>, boolean]> = [
    ['rỗng', [], false],
    ['đủ 3 món', [card(1), card(2), card(3)], true],
    ['2 món đủ + hết hàng + thiếu ảnh + đối tác + trùng slug', [card(1), card(2), card(3, { inStock: false }), card(4, { thumbnail: ' ' }), card(5, { fulfiller: { kind: 'PARTNER' } }), card(1)], false],
    ['2 món đủ + món chưa có câu chuyện', [card(1), card(2), card(3, { slug: 'mon-chua-co-cau-chuyen' })], false],
    ['tên trắng', [card(1), card(2), card(3, { name: '  ' }), card(4)], true],
    ['quá trần', Array.from({ length: REEL_MAX_ITEMS + 5 }, (_, i) => card(i)), true],
  ];
  it.each(cases)('%s', (_n, cards, shown) => {
    expect(countReelEligible(cards) >= REEL_MIN_ITEMS).toBe(shown);
    expect(reelItems(cards).length > 0).toBe(shown);
  });
  it('null/undefined coi như rỗng', () => {
    expect(countReelEligible(null)).toBe(0);
    expect(countReelEligible(undefined)).toBe(0);
  });
});
