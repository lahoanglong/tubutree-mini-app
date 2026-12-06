import { describe, expect, it } from 'vitest';
import { checkoutMarketplacePoints, expiringPointsNote, usableShopPoints } from './points-lots';
import { walletNegativeNote } from './wallet-rules';

const fmt = { count: (n: number) => String(n), date: (d: Date) => d.toISOString().slice(0, 10) };
/** 23:59:59 giờ Việt Nam của ngày `ymd` (UTC+7) = 16:59:59 UTC. */
const endOfVnDay = (ymd: string) => new Date(`${ymd}T16:59:59.000Z`).toISOString();
/** Mốc giữa ngày giờ VN. */
const noonVn = (ymd: string) => new Date(`${ymd}T05:00:00.000Z`);

describe('walletNegativeNote', () => {
  it('chỉ ví ÂM mới có câu giải thích; 0, dương, NaN không', () => {
    expect(walletNegativeNote(-1)).toContain('Ví đang âm');
    for (const v of [0, 1, 350_000, NaN]) expect(walletNegativeNote(v)).toBeNull();
  });
});

describe('checkoutMarketplacePoints: số máy chủ báo, không đoán', () => {
  it('vô cực hoặc chuỗi không phải số hữu hạn: null (không hiện "Infinity điểm")', () => {
    expect(checkoutMarketplacePoints({ applied: false, quote: { pointsMaxMarketplace: Infinity } })).toBeNull();
    expect(checkoutMarketplacePoints({ applied: true, quote: { pointsUsedMarketplace: Infinity } })).toBeNull();
    expect(checkoutMarketplacePoints({ applied: false, quote: { pointsMaxMarketplace: NaN } })).toBeNull();
  });
  it('thiếu số: null; 0 và số âm: null; số lẻ làm tròn xuống', () => {
    expect(checkoutMarketplacePoints({ applied: false, quote: null })).toBeNull();
    expect(checkoutMarketplacePoints({ applied: false, quote: { pointsMaxMarketplace: 0 } })).toBeNull();
    expect(checkoutMarketplacePoints({ applied: false, quote: { pointsMaxMarketplace: -5 } })).toBeNull();
    expect(checkoutMarketplacePoints({ applied: false, quote: { pointsMaxMarketplace: 12.9 } })).toBe(12);
  });
  it('chưa tick đọc pointsMax…, đã tick đọc pointsUsed… (không lẫn)', () => {
    const quote = { pointsMaxMarketplace: 100, pointsUsedMarketplace: 40 };
    expect(checkoutMarketplacePoints({ applied: false, quote })).toBe(100);
    expect(checkoutMarketplacePoints({ applied: true, quote })).toBe(40);
  });
});

describe('usableShopPoints: số dư khách thật sự dùng được khi mua', () => {
  it('số máy chủ báo dùng được LỚN hơn lô thường thì bị kẹp ở lô thường (không hứa hơn số dư)', () => {
    expect(usableShopPoints({ pointsBalance: 100, redeemablePoints: 500 })).toBe(100);
  });
  it('cộng nguyên lô quy đổi và lô sàn; trừ phần còn khoá chờ đổi trả; không âm', () => {
    expect(usableShopPoints({ pointsBalance: 100, lockedPoints: 30, pointsConvertedBalance: 10, pointsMarketplaceBalance: 5 })).toBe(85);
    expect(usableShopPoints({ pointsBalance: 100, lockedPoints: 500 })).toBe(0);
  });
  it('chưa có số liệu: null', () => {
    expect(usableShopPoints(null)).toBeNull();
    expect(usableShopPoints(undefined)).toBeNull();
  });
});

describe('expiringPointsNote: hạn theo ngày lịch Việt Nam', () => {
  it('lô hết 23:59:59 ngày D, xem vào đúng ngày D: "hết hạn hôm nay"; xem hôm trước (D-1): còn 1 ngày (không cùng ghi hôm nay)', () => {
    const exp = endOfVnDay('2026-12-20');
    expect(expiringPointsNote({ amount: 70, expiresAt: exp }, fmt, noonVn('2026-12-20'))?.text).toContain('hết hạn hôm nay');
    expect(expiringPointsNote({ amount: 70, expiresAt: exp }, fmt, noonVn('2026-12-19'))?.text).toContain('còn 1 ngày');
    expect(expiringPointsNote({ amount: 70, expiresAt: exp }, fmt, noonVn('2026-12-18'))?.text).toContain('còn 2 ngày');
  });

  it('lô hết đúng 00:00:00 ngày D+1 (nửa đêm) tính là hết trong ngày D: xem ngày D ra "hết hạn hôm nay", không phải "còn 1 ngày"', () => {
    const midnight = new Date('2026-12-20T17:00:00.000Z').toISOString(); // 00:00:00 ngày 21/12 giờ VN
    expect(expiringPointsNote({ amount: 70, expiresAt: midnight }, fmt, noonVn('2026-12-20'))?.text).toContain('hết hạn hôm nay');
  });

  it('biên 30 ngày: còn đúng 30 ngày là sắp hết (urgent, có "còn 30 ngày"); còn 31 ngày thì chưa', () => {
    const exp = endOfVnDay('2027-01-19');
    const at30 = expiringPointsNote({ amount: 70, expiresAt: exp }, fmt, noonVn('2026-12-20'));
    expect(at30).toMatchObject({ urgent: true });
    expect(at30?.text).toContain('(còn 30 ngày)');
    const at31 = expiringPointsNote({ amount: 70, expiresAt: exp }, fmt, noonVn('2026-12-19'));
    expect(at31).toMatchObject({ urgent: false });
    expect(at31?.text).not.toContain('còn');
  });

  it('lô đã hết hạn từ lâu: vẫn là khẩn, ghi "hết hạn hôm nay" (không ra số ngày âm)', () => {
    const r = expiringPointsNote({ amount: 70, expiresAt: endOfVnDay('2026-11-01') }, fmt, noonVn('2026-12-20'));
    expect(r?.urgent).toBe(true);
    expect(r?.text).toContain('(hết hạn hôm nay)');
  });

  it('không có lô, 0 điểm, ngày hỏng: null', () => {
    expect(expiringPointsNote(null, fmt)).toBeNull();
    expect(expiringPointsNote({ amount: 0, expiresAt: endOfVnDay('2026-12-20') }, fmt)).toBeNull();
    expect(expiringPointsNote({ amount: 5, expiresAt: 'không phải ngày' }, fmt)).toBeNull();
  });
});
