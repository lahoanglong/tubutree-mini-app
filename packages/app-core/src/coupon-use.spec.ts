import { describe, expect, it } from 'vitest';
import { vnd } from './commerce/money';
import { autoCouponMemory, couponAutoLabel, explainBestCoupon } from './coupon-auto';
import { couponAutoCopy, couponHint, pickBestCoupon, couponHintShort, couponHintText, couponUseCopy, couponUseOutcome, couponUseTarget } from './coupon-use';

describe('couponUseTarget', () => {
  it('giỏ có hàng → giỏ; giỏ trống hoặc chưa biết → sản phẩm', () => {
    expect(couponUseTarget(3)).toBe('cart');
    expect(couponUseTarget(1)).toBe('cart');
    expect(couponUseTarget(0)).toBe('products');
    expect(couponUseTarget(Number.NaN)).toBe('products');
  });
});

describe('couponUseCopy', () => {
  it('nhãn nút và câu báo theo đúng chữ chủ chốt', () => {
    expect(couponUseCopy.copy).toBe('Sao chép');
    expect(couponUseCopy.copied).toBe('Đã sao chép mã');
    expect(couponUseCopy.use).toBe('Dùng ngay');
    expect(couponUseCopy.copyAria('TUBU10')).toBe('Sao chép mã TUBU10');
    expect(couponUseCopy.useAria('TUBU10')).toBe('Dùng mã TUBU10 ngay');
  });
});

describe('couponUseOutcome', () => {
  const ok = { couponCode: 'TUBU10', discount: 10_000, freeship: false, couponNotice: null };
  it('giỏ chưa có mã, hoặc áp lại cùng mã (khác hoa thường) → không báo gì', () => {
    expect(couponUseOutcome(null, 'tubu10', ok)).toEqual({ kind: 'ok' });
    expect(couponUseOutcome('tubu10', 'TUBU10', ok)).toEqual({ kind: 'ok' });
  });
  it('giỏ đang giữ mã khác → "Đã đổi sang mã …"', () => {
    expect(couponUseOutcome('FREESHIP1', 'TUBU10', ok)).toEqual({ kind: 'switched', text: 'Đã đổi sang mã TUBU10' });
  });
  it('mã giữ nhưng chưa tính giảm → nói đúng lý do của máy chủ, ưu tiên hơn "đã đổi"', () => {
    const r = couponUseOutcome('FREESHIP1', 'TUBU10', { couponCode: 'TUBU10', discount: 0, couponNotice: 'Đơn tối thiểu 300.000đ' });
    expect(r).toEqual({ kind: 'notApplied', text: 'Chưa chọn sẵn được mã: Đơn tối thiểu 300.000đ' });
  });
  it('mã freeship 0đ giảm nhưng có freeship → không coi là chưa áp', () => {
    expect(couponUseOutcome(null, 'F', { couponCode: 'F', discount: 0, freeship: true, couponNotice: 'x' })).toEqual({ kind: 'ok' });
  });
});

describe('couponHint', () => {
  const p = (code: string, over: Record<string, unknown> = {}) => ({ code, eligible: true, discount: 0, ...over });
  it('chưa có xem trước, rỗng hoặc không mã nào dùng được → null', () => {
    expect(couponHint(undefined)).toBeNull();
    expect(couponHint(null)).toBeNull();
    expect(couponHint([])).toBeNull();
    expect(couponHint([p('A', { eligible: false, reason: 'Chưa đủ đơn tối thiểu', discount: 50_000 })])).toBeNull();
  });
  it('một mã dùng được → đếm 1, tiết kiệm bằng giảm tiền hàng', () => {
    expect(couponHint([p('WELCOME30', { discount: 30_000 })])).toEqual({ count: 1, maxSaving: 30_000 });
  });
  it('nhiều mã → đếm mã dùng được, lấy mức tiết kiệm lớn nhất (giảm hàng cộng miễn phí giao), bỏ mã không dùng được', () => {
    expect(
      couponHint([
        p('A', { discount: 20_000 }),
        p('B', { discount: 15_000, freeshipSaving: 10_000 }),
        p('C', { discount: 0, freeshipSaving: 22_000 }),
        p('D', { eligible: false, discount: 999_000 }),
      ]),
    ).toEqual({ count: 3, maxSaving: 25_000 });
  });
  it('mã freeship chưa biết phí giao (giỏ, chưa có địa chỉ) → vẫn đếm, tiết kiệm 0', () => {
    expect(couponHint([p('SHIP')])).toEqual({ count: 1, maxSaving: 0 });
  });
});

describe('couponHintText', () => {
  const fmt = (n: number) => `${n}đ`;
  it('có mức tiết kiệm → "N mã · giảm đến X"', () => {
    expect(couponHintText({ count: 2, maxSaving: 30_000 }, fmt)).toBe('2 mã · giảm đến 30000đ');
  });
  it('chưa biết mức tiết kiệm → chỉ nói số mã, không hứa số 0đ', () => {
    expect(couponHintText({ count: 1, maxSaving: 0 }, fmt)).toBe('Bạn có 1 mã dùng được');
  });
});

describe('couponHintShort', () => {
  it('có mức tiết kiệm → "N mã · giảm đến X" với X chính xác như ở thanh toán (43.800đ, không làm tròn thành 43k)', () => {
    expect(couponHintShort({ count: 2, maxSaving: 43_800 })).toBe('2 mã · giảm đến 43.800đ');
    expect(couponHintShort({ count: 6, maxSaving: 60_000 })).toBe('6 mã · giảm đến 60.000đ');
    expect(couponHintShort({ count: 12, maxSaving: 1_500_000 })).toBe('12 mã · giảm đến 1.500.000đ');
    expect(couponHintShort({ count: 1, maxSaving: 950 })).toBe('1 mã · giảm đến 950đ');
  });
  it('cùng số tiền với câu đầy đủ của thanh toán (couponHintText với vnd), với mọi số tiền', () => {
    for (const maxSaving of [1, 999, 1_000, 1_001, 19_500, 23_456, 43_800, 99_999, 123_456, 999_999, 1_000_000, 1_234_567, 9_999_999]) {
      const hint = { count: 99, maxSaving };
      expect(couponHintShort(hint), String(maxSaving)).toBe(couponHintText(hint, vnd));
      expect(couponHintShort(hint).length, String(maxSaving)).toBeLessThanOrEqual(27);
    }
  });
  it('chưa biết mức tiết kiệm → chỉ nói số mã, không hứa 0đ', () => {
    expect(couponHintShort({ count: 1, maxSaving: 0 })).toBe('1 mã dùng được');
  });
  it('chưa biết số tiền: bản ngắn bỏ "Bạn có" của câu đầy đủ', () => {
    const hint = { count: 6, maxSaving: 0 };
    expect(couponHintShort(hint).length).toBeLessThan(couponHintText(hint, vnd).length);
  });
});

describe('pickBestCoupon', () => {
  const pv = (code: string, discount: number, extra: Partial<{ eligible: boolean; freeshipSaving: number; cappedFrom: number }> = {}) => ({
    code,
    eligible: true,
    discount,
    ...extra,
  });

  it('chọn mã tiết kiệm nhiều nhất, tính cả phí giao được miễn', () => {
    expect(pickBestCoupon([pv('A', 20_000), pv('B', 10_000, { freeshipSaving: 25_000 }), pv('C', 30_000)], [])).toBe('B');
  });

  it('hoà mức tiết kiệm thì mã hết hạn sớm hơn; không biết hạn xếp sau', () => {
    const wallet = [
      { code: 'A', endAt: '2026-12-31T00:00:00Z' },
      { code: 'B', endAt: '2026-11-30T00:00:00Z' },
    ];
    expect(pickBestCoupon([pv('A', 20_000), pv('B', 20_000), pv('Z', 20_000)], wallet)).toBe('B');
    expect(pickBestCoupon([pv('Z', 20_000), pv('A', 20_000)], wallet)).toBe('A');
  });

  it('trần giảm gộp làm hoà: chọn mã mất ít mệnh giá nhất trước khi xét hạn (không đốt mã 100k để giảm 60k)', () => {
    const wallet = [
      { code: 'BIG', endAt: '2026-12-10T00:00:00Z' },
      { code: 'EXACT', endAt: '2026-12-31T00:00:00Z' },
    ];
    expect(pickBestCoupon([pv('BIG', 60_000, { cappedFrom: 100_000 }), pv('EXACT', 60_000)], wallet)).toBe('EXACT');
    expect(pickBestCoupon([pv('BIG', 60_000, { cappedFrom: 100_000 }), pv('MID', 60_000, { cappedFrom: 70_000 })], [])).toBe('MID');
    expect(pickBestCoupon([pv('BIG', 60_000, { cappedFrom: 100_000 }), pv('SMALL', 50_000)], [])).toBe('BIG');
  });

  it('hoà cả hạn thì theo mã để kết quả ổn định', () => {
    expect(pickBestCoupon([pv('B', 5_000), pv('A', 5_000)], [])).toBe('A');
  });

  it('bỏ mã không dùng được và mã không giảm gì', () => {
    expect(pickBestCoupon([pv('A', 50_000, { eligible: false }), pv('B', 0), pv('C', 1_000)], [])).toBe('C');
  });

  it('không mã nào dùng được, rỗng hoặc chưa có số → null', () => {
    expect(pickBestCoupon([pv('A', 50_000, { eligible: false }), pv('B', 0)], [])).toBeNull();
    expect(pickBestCoupon([], [])).toBeNull();
    expect(pickBestCoupon(null, null)).toBeNull();
  });
});

describe('couponAutoCopy', () => {
  it('nhãn theo chữ chủ chốt', () => {
    expect(couponAutoCopy.applied).toBe('Tubu đã tự áp mã tốt nhất');
    expect(couponAutoCopy.remove).toBe('Gỡ');
  });
});

describe('autoCouponMemory', () => {
  const fake = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };

  it('nhớ mã đã tự áp và cờ đã gỡ, tách theo khách, xoá khi đặt đơn xong', () => {
    const st = fake();
    const a = autoCouponMemory(st, 'u1');
    expect(a.applied()).toBeNull();
    expect(a.off()).toBe(false);
    a.markApplied('giam30');
    expect(autoCouponMemory(st, 'u1').applied()).toBe('GIAM30');
    expect(autoCouponMemory(st, 'u2').applied()).toBeNull();
    a.markOff();
    expect(a.applied()).toBeNull();
    expect(autoCouponMemory(st, 'u1').off()).toBe(true);
    expect(autoCouponMemory(st, 'u2').off()).toBe(false);
    a.markApplied('X');
    a.clear();
    expect(a.applied()).toBeNull();
    expect(a.off()).toBe(false);
  });

  it('không có hoặc hỏng bộ nhớ → không ném lỗi, coi như chưa nhớ gì', () => {
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); }, removeItem: () => { throw new Error('x'); } };
    for (const st of [null, undefined, broken]) {
      const a = autoCouponMemory(st, 'u1');
      expect(() => { a.markApplied('A'); a.markOff(); a.clear(); }).not.toThrow();
      expect(a.applied()).toBeNull();
      expect(a.off()).toBe(false);
    }
  });
});

describe('explainBestCoupon', () => {
  const pv = (code: string, discount: number, extra: Partial<{ eligible: boolean; freeshipSaving: number }> = {}) => ({ code, eligible: true, discount, ...extra });

  it('cùng mã với pickBestCoupon, kèm số tiền tiết kiệm gồm cả phí giao được miễn và số mã bị vượt', () => {
    const previews = [pv('A', 20_000), pv('B', 10_000, { freeshipSaving: 25_000 }), pv('C', 30_000)];
    expect(explainBestCoupon(previews, [])).toEqual({ code: 'B', saving: 35_000, beaten: 2 });
    expect(explainBestCoupon(previews, [])?.code).toBe(pickBestCoupon(previews, []));
  });

  it('mã không dùng được hoặc không giảm không tính vào số mã bị vượt', () => {
    expect(explainBestCoupon([pv('A', 50_000), pv('B', 90_000, { eligible: false }), pv('C', 0)], [])).toEqual({ code: 'A', saving: 50_000, beaten: 0 });
  });

  it('chỉ một mã dùng được thì beaten = 0; không mã nào thì null', () => {
    expect(explainBestCoupon([pv('A', 5_000)], null)).toEqual({ code: 'A', saving: 5_000, beaten: 0 });
    expect(explainBestCoupon([pv('A', 0)], [])).toBeNull();
    expect(explainBestCoupon(undefined, undefined)).toBeNull();
  });
});

describe('couponAutoLabel', () => {
  it('có số tiết kiệm của báo giá hiện tại thì nói số đó; có mã bị vượt thì nói thêm', () => {
    expect(couponAutoLabel(35_000, 0)).toBe(`Mã tốt nhất, tiết kiệm ${vnd(35_000)}`);
    expect(couponAutoLabel(35_000, 2)).toBe(`Tốt nhất trong 3 mã, tiết kiệm ${vnd(35_000)}`);
    expect(couponAutoLabel(35_000)).toBe(`Mã tốt nhất, tiết kiệm ${vnd(35_000)}`);
  });

  it('số đổi theo báo giá: bớt món 50.000 xuống 20.000 ghi 20.000đ, thêm món số tăng theo', () => {
    expect(couponAutoLabel(50_000, 2)).toBe(`Tốt nhất trong 3 mã, tiết kiệm ${vnd(50_000)}`);
    expect(couponAutoLabel(20_000, 2)).toBe(`Tốt nhất trong 3 mã, tiết kiệm ${vnd(20_000)}`);
    expect(couponAutoLabel(65_000, 2)).toBe(`Tốt nhất trong 3 mã, tiết kiệm ${vnd(65_000)}`);
  });

  it('chưa chắc số (báo giá chưa về, đang tải, 0đ, lỗi) thì không ghi số và bỏ luôn "n mã": chỉ câu chung mã tốt nhất', () => {
    for (const saving of [null, undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const text = couponAutoLabel(saving, 3);
      expect(text).toBe(couponAutoCopy.applied);
      expect(text).not.toMatch(/\d/);
    }
  });
});

describe('autoCouponMemory.beaten', () => {
  const fake = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), raw: m };
  };

  it('nhớ số mã bị vượt cùng mã tự áp, tách theo khách, xoá khi gỡ hoặc đặt đơn xong; không nhớ số tiền', () => {
    const st = fake();
    const a = autoCouponMemory(st, 'u1');
    a.markApplied('big', 2);
    expect(autoCouponMemory(st, 'u1').beaten()).toBe(2);
    expect(autoCouponMemory(st, 'u2').beaten()).toBe(0);
    expect(st.raw.get('tubu.autocoupon.why:u1')).not.toMatch(/saving/);
    a.markOff();
    expect(a.beaten()).toBe(0);
    a.markApplied('big', 1);
    a.clear();
    expect(a.beaten()).toBe(0);
  });

  it('áp lại không kèm số mã thì xoá số cũ; dữ liệu hỏng hoặc lệch mã thì bỏ qua; bản lưu cũ có `saving` vẫn đọc được `beaten`', () => {
    const st = fake();
    const a = autoCouponMemory(st, 'u1');
    a.markApplied('A', 1);
    a.markApplied('B');
    expect(a.beaten()).toBe(0);
    st.setItem('tubu.autocoupon.why:u1', '{bad');
    expect(a.beaten()).toBe(0);
    a.markApplied('A', 1);
    st.setItem('tubu.autocoupon.applied:u1', 'OTHER');
    expect(a.beaten()).toBe(0);
    st.setItem('tubu.autocoupon.applied:u1', 'A');
    st.setItem('tubu.autocoupon.why:u1', JSON.stringify({ code: 'A', saving: 9_000, beaten: 4 }));
    expect(a.beaten()).toBe(4);
  });
});
