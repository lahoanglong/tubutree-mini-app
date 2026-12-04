import { KEYED_CODE_LENGTH, SHORT_CODE_LENGTH, SHORT_LINK_ALPHABET, SHORT_LINK_CODE_SHAPE, generateShortCode, normalizeShortCode } from './short-link.codec';

describe('short-link codec', () => {
  it('mã thường 10 ký tự, mã có khoá 12 ký tự, đúng bảng chữ', () => {
    for (let i = 0; i < 200; i++) {
      const a = generateShortCode(false);
      const b = generateShortCode(true);
      expect(a).toHaveLength(SHORT_CODE_LENGTH);
      expect(b).toHaveLength(KEYED_CODE_LENGTH);
      expect(KEYED_CODE_LENGTH).toBeGreaterThanOrEqual(10);
      expect(SHORT_LINK_CODE_SHAPE.test(a) && SHORT_LINK_CODE_SHAPE.test(b)).toBe(true);
      expect([...a, ...b].every((c) => SHORT_LINK_ALPHABET.includes(c))).toBe(true);
    }
  });
  it('không trùng trong 20.000 mã có khoá và phân bố đủ rộng (mọi ký tự xuất hiện)', () => {
    const set = new Set<string>();
    const seen = new Set<string>();
    for (let i = 0; i < 20_000; i++) {
      const c = generateShortCode(true);
      set.add(c);
      for (const ch of c) seen.add(ch);
    }
    expect(set.size).toBe(20_000);
    expect(seen.size).toBe(SHORT_LINK_ALPHABET.length);
  });
  it('bảng chữ không có ký tự dễ nhầm', () => {
    expect(SHORT_CODE_LENGTH).toBeGreaterThanOrEqual(10);
    expect(SHORT_LINK_ALPHABET).not.toMatch(/[ILOU01]/);
    expect(new Set(SHORT_LINK_ALPHABET).size).toBe(SHORT_LINK_ALPHABET.length);
  });
  it('normalize: hoa hoá, bỏ trắng, từ chối sai dạng', () => {
    expect(normalizeShortCode(' abcd234567 ')).toBe('ABCD234567');
    for (const bad of ['', 'ABC', 'ABCD23456', 'ABCD234567ABCD2345676', 'ABCD23456I', 'ABCD-23456', "ABCD234567'--", undefined, 5, null]) {
      expect(normalizeShortCode(bad)).toBeNull();
    }
  });
});
