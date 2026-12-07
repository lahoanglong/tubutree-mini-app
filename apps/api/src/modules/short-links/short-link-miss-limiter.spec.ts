import { MissLimiter } from './short-link-miss-limiter';

describe('MissLimiter', () => {
  it('chặn sau đúng `limit` lượt trượt, mở lại khi hết cửa sổ', () => {
    const l = new MissLimiter(3, 1000);
    for (let i = 0; i < 3; i++) {
      expect(l.isBlocked('a', 0)).toBe(false);
      l.recordMiss('a', 0);
    }
    expect(l.isBlocked('a', 500)).toBe(true);
    expect(l.isBlocked('b', 500)).toBe(false);
    expect(l.isBlocked('a', 1000)).toBe(false);
  });
  it('không phình quá maxKeys', () => {
    const l = new MissLimiter(3, 60_000, 50);
    for (let i = 0; i < 500; i++) l.recordMiss(`k${i}`, 0);
    expect(l.size).toBeLessThanOrEqual(50);
  });
});
