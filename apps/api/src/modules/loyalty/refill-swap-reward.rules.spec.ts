import {
  REFILL_SWAP_DEFAULT_POINTS,
  REFILL_SWAP_MAX_POINTS,
  REFILL_SWAP_USER_CAP,
  decideRefillSwap,
  refillSwapPoints,
  refillSwapWindow,
} from './refill-swap-reward.rules';

describe('refillSwapPoints', () => {
  it('thiếu cấu hình: mặc định; số nguyên 0..trần: giữ nguyên', () => {
    expect(refillSwapPoints(undefined)).toBe(REFILL_SWAP_DEFAULT_POINTS);
    expect(refillSwapPoints(null)).toBe(REFILL_SWAP_DEFAULT_POINTS);
    expect(refillSwapPoints(0)).toBe(0);
    expect(refillSwapPoints(2500)).toBe(2500);
    expect(refillSwapPoints(REFILL_SWAP_MAX_POINTS)).toBe(REFILL_SWAP_MAX_POINTS);
  });
  it('sai kiểu, âm, lẻ, vượt trần: 0 (không đoán, không thưởng)', () => {
    for (const v of ['1000', -1, 1.5, REFILL_SWAP_MAX_POINTS + 1, Number.NaN, true, {}]) expect(refillSwapPoints(v)).toBe(0);
  });
});

describe('refillSwapWindow', () => {
  it('giữ 3 ngày, xét 14 ngày, trần 30 ngày', () => {
    const now = new Date('2026-12-10T03:15:00Z');
    const w = refillSwapWindow(now);
    expect(now.getTime() - w.deliveredBefore.getTime()).toBe(3 * 864e5);
    expect(now.getTime() - w.deliveredAfter.getTime()).toBe(14 * 864e5);
    expect(now.getTime() - w.capSince.getTime()).toBe(30 * 864e5);
  });

  it('chờ hết hạn đổi/trả hàng khi dài hơn 3 ngày', () => {
    const now = new Date('2026-12-10T03:15:00Z');
    expect(now.getTime() - refillSwapWindow(now, 7).deliveredBefore.getTime()).toBe(7 * 864e5);
    expect(now.getTime() - refillSwapWindow(now, 1).deliveredBefore.getTime()).toBe(3 * 864e5);
    for (const w of [0, 7, 14, 30, 365]) {
      const r = refillSwapWindow(now, w);
      expect(r.deliveredAfter.getTime()).toBeLessThan(r.deliveredBefore.getTime());
      expect(r.deliveredBefore.getTime() - r.deliveredAfter.getTime()).toBe(11 * 864e5);
    }
  });
});

describe('decideRefillSwap', () => {
  const pairs = new Map([['b1', 'r1'], ['b2', 'r2']]);
  const base = { refillProductIds: ['r1'], bottlesOwnedBefore: new Set(['b1']), pairs, hasActiveReturn: false, rewardsInCapWindow: 0 };
  it('đủ điều kiện: gói Refill có chai ghép cặp khách đã nhận trước đó', () => {
    expect(decideRefillSwap(base)).toBe('REWARD');
  });
  it('đơn không có gói Refill', () => {
    expect(decideRefillSwap({ ...base, refillProductIds: [] })).toBe('NO_REFILL_LINE');
  });
  it('khách chưa từng nhận chai ghép cặp với gói đó (chai khác không đủ)', () => {
    expect(decideRefillSwap({ ...base, bottlesOwnedBefore: new Set() })).toBe('NO_BOTTLE_HISTORY');
    expect(decideRefillSwap({ ...base, bottlesOwnedBefore: new Set(['b2']) })).toBe('NO_BOTTLE_HISTORY');
    expect(decideRefillSwap({ ...base, bottlesOwnedBefore: new Set(['không-có-trong-bảng']) })).toBe('NO_BOTTLE_HISTORY');
  });
  it('đã trả hàng: không thưởng, kiểm trước cả lịch sử chai', () => {
    expect(decideRefillSwap({ ...base, hasActiveReturn: true })).toBe('RETURNED');
  });
  it('chạm trần mỗi khách', () => {
    expect(decideRefillSwap({ ...base, rewardsInCapWindow: REFILL_SWAP_USER_CAP - 1 })).toBe('REWARD');
    expect(decideRefillSwap({ ...base, rewardsInCapWindow: REFILL_SWAP_USER_CAP })).toBe('CAPPED');
  });
});
