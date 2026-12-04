import { BadRequestException } from '@nestjs/common';
import { assertCouponInput, parseCouponInstant } from './coupon-input-rules';

/**
 * W264: sale 12.12 chạy theo giờ Việt Nam (UTC+7). 00:00 VN = 17:00 UTC.
 *   11→12/12 00:00 VN = 2026-12-11T17:00:00Z, 12→13/12 00:00 VN = 2026-12-12T17:00:00Z.
 * Mã "bắt đầu 12/12" phải mở đúng 2026-12-11T17:00:00Z; mã "hết hạn 12/12" dùng được tới 23:59:59.999 VN
 * (2026-12-12T16:59:59.999Z) và hết từ 2026-12-12T17:00:00Z, bất kể TZ của máy chủ.
 */
describe('W264 parseCouponInstant: ngày admin nhập → mốc UTC theo giờ VN', () => {
  it('chuỗi chỉ có ngày: bắt đầu = 00:00 VN, hết hạn = 23:59:59.999 VN (không phải 00:00 UTC = 07:00 VN)', () => {
    expect(parseCouponInstant('2026-12-12', 'start').toISOString()).toBe('2026-12-11T17:00:00.000Z');
    expect(parseCouponInstant('2026-12-12', 'end').toISOString()).toBe('2026-12-12T16:59:59.999Z');
  });

  it('chuỗi giờ không có múi giờ: hiểu là giờ VN, không theo TZ máy chủ', () => {
    expect(parseCouponInstant('2026-12-12T00:00:00', 'start').toISOString()).toBe('2026-12-11T17:00:00.000Z');
    expect(parseCouponInstant('2026-12-12T23:59:59', 'end').toISOString()).toBe('2026-12-12T16:59:59.000Z');
    expect(parseCouponInstant('2026-12-12T23:59', 'end').toISOString()).toBe('2026-12-12T16:59:00.000Z');
    expect(parseCouponInstant('2026-12-12 23:59:59.500', 'end').toISOString()).toBe('2026-12-12T16:59:59.500Z');
  });

  it('chuỗi đã có múi giờ (web gửi +07:00 hoặc Z): giữ nguyên thời điểm', () => {
    expect(parseCouponInstant('2026-12-12T23:59:59+07:00', 'end').toISOString()).toBe('2026-12-12T16:59:59.000Z');
    expect(parseCouponInstant('2026-12-12T16:59:59.999Z', 'end').toISOString()).toBe('2026-12-12T16:59:59.999Z');
    expect(parseCouponInstant('2026-12-12T17:00:00.000Z', 'start').toISOString()).toBe('2026-12-12T17:00:00.000Z');
  });

  it('chuỗi không đọc được: 400 thay vì Invalid Date lọt xuống DB', () => {
    expect(() => parseCouponInstant('20261212', 'end')).toThrow(BadRequestException);
    expect(() => parseCouponInstant('2026-W50-6', 'start')).toThrow(BadRequestException);
  });
});

describe('W264 assertCouponInput: mốc đúng 0h VN 13/12', () => {
  const base = { type: 'AMOUNT' as const, value: 30_000, minOrder: 100_000 };
  afterEach(() => jest.useRealTimers());

  it('mã hết hạn 12/12 (16:59:59.999Z) còn tạo được tới ms cuối, từ 17:00:00Z là "đã qua"', () => {
    const startAt = new Date('2026-12-10T17:00:00.000Z');
    const endAt = new Date('2026-12-12T16:59:59.999Z');

    jest.useFakeTimers().setSystemTime(new Date('2026-12-12T16:59:59.998Z'));
    expect(() => assertCouponInput({ ...base, startAt, endAt })).not.toThrow();

    jest.setSystemTime(new Date('2026-12-12T17:00:00.000Z'));
    expect(() => assertCouponInput({ ...base, startAt, endAt })).toThrow(/đã qua/);
  });

  it('mã bắt đầu 12/12 00:00 VN (2026-12-11T17:00:00Z) tạo trước giờ đó vẫn hợp lệ (sắp diễn ra)', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-11T16:59:59.999Z'));
    const startAt = parseCouponInstant('2026-12-12', 'start');
    const endAt = parseCouponInstant('2026-12-12', 'end');
    expect(() => assertCouponInput({ ...base, startAt, endAt })).not.toThrow();
    expect(startAt.getTime()).toBeGreaterThan(Date.now());
  });
});
