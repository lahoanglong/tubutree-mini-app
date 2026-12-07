import { describe, expect, it } from 'vitest';
import { parseVndAmount, vndNum, vndNumOpt } from './vnd-amount';

describe('parseVndAmount', () => {
  it.each([['59000', 59000], ['59.000', 59000], ['1.250.000', 1250000], [' 500.000 ', 500000], ['0', 0]])('%s → %d', (raw, n) => {
    expect(parseVndAmount(raw)).toBe(n);
  });
  it.each(['', ' ', '59.5', '59,5', '1.2345', '.500', '5.00', '12.34.567', 'abc', '-5', '1e3', '99999999999999999999'])('"%s" → null (không đọc lệch)', (raw) => {
    expect(parseVndAmount(raw)).toBeNull();
  });
});

describe('vndNum / vndNumOpt', () => {
  it('chuỗi lạ ra NaN, không ra số lệch như Number("59.5")', () => {
    expect(vndNum('59.000')).toBe(59000);
    expect(Number.isNaN(vndNum('59.5'))).toBe(true);
    expect(Number.isNaN(vndNum(''))).toBe(true);
  });
  it('vndNumOpt: rỗng → undefined', () => {
    expect(vndNumOpt('  ')).toBeUndefined();
    expect(vndNumOpt('1.000')).toBe(1000);
  });
});
