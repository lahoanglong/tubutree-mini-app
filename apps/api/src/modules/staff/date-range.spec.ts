import { BadRequestException } from '@nestjs/common';
import { MAX_YEAR, MIN_YEAR, isSaneDate, parseDateRange, parseYearMonth } from './date-range';

describe('isSaneDate', () => {
  it('năm 2000..2100 hợp lệ, ngoài biên một năm thì không, NaN không', () => {
    expect(isSaneDate(new Date(`${MIN_YEAR}-01-01T00:00:00Z`))).toBe(true);
    expect(isSaneDate(new Date(`${MAX_YEAR}-12-31T23:59:59Z`))).toBe(true);
    expect(isSaneDate(new Date('1999-12-31T23:59:59Z'))).toBe(false);
    expect(isSaneDate(new Date('2101-01-01T00:00:00Z'))).toBe(false);
    expect(isSaneDate(new Date('not a date'))).toBe(false);
  });
});

describe('parseDateRange', () => {
  it('thiếu from hoặc to: 400 "Thiếu khoảng thời gian"', () => {
    expect(() => parseDateRange(undefined, '2026-11-08')).toThrow('Thiếu khoảng thời gian (from/to).');
    expect(() => parseDateRange('2026-11-01', undefined)).toThrow(BadRequestException);
    expect(() => parseDateRange('', '')).toThrow('Thiếu khoảng thời gian (from/to).');
  });
  it('ngày vô nghĩa hoặc năm lạ: 400 "from/to không hợp lệ" (không để Prisma 500)', () => {
    for (const [f, t] of [['x', '2026-11-08'], ['2026-11-01', 'y'], ['0001-01-01', '2026-11-08'], ['2026-11-01', '9999-01-01']] as const) {
      expect(() => parseDateRange(f, t)).toThrow('from/to không hợp lệ.');
    }
  });
  it('khoảng hợp lệ trả hai Date', () => {
    const { f, t } = parseDateRange('2026-11-01T00:00:00Z', '2026-11-08T00:00:00Z');
    expect(f.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(t.toISOString()).toBe('2026-11-08T00:00:00.000Z');
  });
});

describe('parseYearMonth', () => {
  it('hợp lệ: số nguyên, tháng 1..12, năm 2000..2100', () => {
    expect(parseYearMonth('2026', '12')).toEqual({ y: 2026, m: 12 });
    expect(parseYearMonth('2000', '1')).toEqual({ y: 2000, m: 1 });
    expect(parseYearMonth('2100', '12')).toEqual({ y: 2100, m: 12 });
  });
  it.each([
    [undefined, '5'], ['2026', undefined], ['2026', '0'], ['2026', '13'], ['1999', '5'], ['2101', '5'], ['2026.5', '5'], ['2026', '5.5'], ['abc', '5'], ['2026', ''], ['', '5'],
  ] as const)('year=%p month=%p: 400', (y, m) => {
    expect(() => parseYearMonth(y as string | undefined, m as string | undefined)).toThrow('Thiếu hoặc sai year/month.');
  });
});
