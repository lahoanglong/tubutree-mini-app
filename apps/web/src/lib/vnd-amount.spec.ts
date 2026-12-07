import { describe, expect, it } from 'vitest';
import { couponValueProblem, parseVndAmount, percentInvalid, PERCENT_ERROR, vndNum, vndNumOpt, VND_AMOUNT_ERROR } from './vnd-amount';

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

describe('percentInvalid', () => {
  it.each(['1', '50', '100', ' 30 '])('"%s" hợp lệ', (raw) => expect(percentInvalid(raw)).toBe(false));
  it.each(['', '0', '101', '999', '1000', '12.5', '12,5', '1.000', '-5', 'abc', '05x'])('"%s" không hợp lệ', (raw) => expect(percentInvalid(raw)).toBe(true));
});

describe('couponValueProblem', () => {
  it('FREESHIP: không cần giá trị', () => expect(couponValueProblem('FREESHIP', '')).toEqual({ blocked: false, message: null }));
  it('trống (PERCENT/AMOUNT): khoá nút, chưa báo lỗi', () => {
    expect(couponValueProblem('PERCENT', '  ')).toEqual({ blocked: true, message: null });
    expect(couponValueProblem('AMOUNT', '')).toEqual({ blocked: true, message: null });
  });
  it('PERCENT: số nguyên 1..100, sai thì câu riêng', () => {
    expect(couponValueProblem('PERCENT', '30')).toEqual({ blocked: false, message: null });
    for (const raw of ['0', '150', '12.5', '1.000']) expect(couponValueProblem('PERCENT', raw)).toEqual({ blocked: true, message: PERCENT_ERROR });
  });
  it('AMOUNT: số tiền kiểu Việt, sai thì câu số tiền', () => {
    expect(couponValueProblem('AMOUNT', '30.000')).toEqual({ blocked: false, message: null });
    expect(couponValueProblem('AMOUNT', '30.5')).toEqual({ blocked: true, message: VND_AMOUNT_ERROR });
  });
});
