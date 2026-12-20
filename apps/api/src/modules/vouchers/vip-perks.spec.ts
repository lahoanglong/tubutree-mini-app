import {
  birthdayDaysToGrant,
  birthdayInYear,
  TIER_UPGRADE_GIFTS_DEFAULT,
  tierGiftOf,
  tierGiftPhrase,
  tierUpgradeGiftsProblem,
} from './vip-perks';

const key = (d: { dobMonth: number; dobDay: number }) => `${d.dobMonth}/${d.dobDay}`;

describe('birthdayDaysToGrant', () => {
  it('quét hôm nay và 3 ngày trước, lý do theo tháng của ngày sinh nhật', () => {
    const days = birthdayDaysToGrant({ year: 2026, month: 3, day: 2 });
    expect(days.map(key)).toEqual(['3/2', '3/1', '2/28', '2/29', '2/27']);
    expect(days.find((d) => d.dobDay === 27)).toMatchObject({ year: 2026, month: 2 });
  });

  it('năm không nhuận: người sinh 29/2 được cấp vào 28/2', () => {
    expect(birthdayDaysToGrant({ year: 2027, month: 2, day: 28 }).map(key)).toContain('2/29');
  });

  it('năm nhuận: 28/2 không kéo thêm 29/2, 29/2 khớp đúng ngày', () => {
    const on28 = birthdayDaysToGrant({ year: 2028, month: 2, day: 28 }).map(key);
    expect(on28.filter((k) => k === '2/29')).toHaveLength(0);
    expect(birthdayDaysToGrant({ year: 2028, month: 2, day: 29 }).map(key)[0]).toBe('2/29');
  });

  it('quét bù qua giao thừa giữ năm cũ cho sinh nhật 31/12', () => {
    const d = birthdayDaysToGrant({ year: 2027, month: 1, day: 2 }).find((x) => x.dobMonth === 12 && x.dobDay === 31);
    expect(d).toMatchObject({ year: 2026, month: 12 });
  });
});

describe('birthdayInYear', () => {
  it('29/2 về 28/2 năm không nhuận, giữ nguyên năm nhuận', () => {
    expect(birthdayInYear(2027, 2, 29)).toEqual({ month: 2, day: 28 });
    expect(birthdayInYear(2028, 2, 29)).toEqual({ month: 2, day: 29 });
    expect(birthdayInYear(2027, 7, 4)).toEqual({ month: 7, day: 4 });
  });
});

describe('quà lên hạng', () => {
  it('mặc định trong mã hợp lệ', () => {
    expect(tierUpgradeGiftsProblem(TIER_UPGRADE_GIFTS_DEFAULT)).toBeNull();
  });

  it('chặn dòng hỏng lúc lưu', () => {
    expect(tierUpgradeGiftsProblem([])).not.toBeNull();
    expect(tierUpgradeGiftsProblem({ X: { type: 'PERCENT', value: 10, validDays: 30 } })).toMatch(/type/);
    expect(tierUpgradeGiftsProblem({ X: { type: 'AMOUNT', value: 5_000_000, validDays: 30 } })).toMatch(/value/);
    expect(tierUpgradeGiftsProblem({ X: { type: 'AMOUNT', value: 50_000, validDays: 0 } })).toMatch(/validDays/);
    expect(tierUpgradeGiftsProblem({ X: { type: 'FREESHIP', value: 0, minOrder: -1, validDays: 30 } })).toMatch(/minOrder/);
  });

  it('đọc: dòng hỏng hay thiếu hạng thì không có quà, FREESHIP luôn value 0', () => {
    expect(tierGiftOf({ A: { type: 'AMOUNT', value: 'x', validDays: 30 } }, 'A')).toBeNull();
    expect(tierGiftOf(TIER_UPGRADE_GIFTS_DEFAULT, 'MAM_XANH')).toBeNull();
    expect(tierGiftOf(null, 'A')).toBeNull();
    expect(tierGiftOf({ A: { type: 'FREESHIP', value: 99, minOrder: 0, validDays: 7 } }, 'A')).toEqual({ type: 'FREESHIP', value: 0, minOrder: null, validDays: 7 });
  });

  it('cụm chữ quà', () => {
    expect(tierGiftPhrase(tierGiftOf(TIER_UPGRADE_GIFTS_DEFAULT, 'DAI_THU')!)).toBe('mã giảm 50.000đ cho đơn từ 300.000đ');
    expect(tierGiftPhrase(tierGiftOf(TIER_UPGRADE_GIFTS_DEFAULT, 'LOC_BIEC')!)).toBe('mã miễn phí giao hàng');
  });
});
