import { describe, expect, it } from 'vitest';
import { redemptionVoucherView, rewardVoucherView } from './reward-voucher';

const NOW = Date.parse('2026-12-28T05:00:00.000Z');
const redemption = { giftName: 'Giảm 50.000đ', couponCode: 'TUBU50', couponEndAt: '2026-12-31T16:00:00.000Z', couponUsed: false, giftId: 'g1' };

describe('redemptionVoucherView', () => {
  it('mã còn hạn: tên quà là tiêu đề, có mã và hạn', () => {
    expect(redemptionVoucherView(redemption, NOW)).toMatchObject({ title: 'Giảm 50.000đ', code: 'TUBU50', expiry: 'Còn 3 ngày', state: 'saved' });
  });

  it('đã dùng, hết hạn, mã đã bị dọn', () => {
    expect(redemptionVoucherView({ ...redemption, couponUsed: true }, NOW).state).toBe('used');
    expect(redemptionVoucherView({ ...redemption, couponEndAt: '2026-12-01T00:00:00.000Z' }, NOW).state).toBe('expired');
    expect(redemptionVoucherView({ ...redemption, couponCode: null }, NOW)).toMatchObject({ state: 'expired', code: '' });
    expect(redemptionVoucherView({ ...redemption, couponCode: null, couponUsed: true }, NOW).state).toBe('used');
  });
});

const reward = { id: 'r1', name: 'Miễn phí vận chuyển', voucher: { type: 'FREESHIP' as const } };

describe('rewardVoucherView', () => {
  const view = (state: Parameters<typeof rewardVoucherView>[1]) => rewardVoucherView(reward, state, { price: '20.000 điểm', pill: 'Phổ biến', formatNumber: String });

  it('đổi được: giá điểm là điều kiện, nhãn ngắn là tên', () => {
    expect(view({ kind: 'redeem' })).toMatchObject({ view: { title: 'Miễn phí vận chuyển', kind: 'freeship', condition: '20.000 điểm', name: 'Phổ biến', state: 'saved', code: '' }, reason: undefined });
  });

  it('thiếu điểm, chờ mở khoá, hết', () => {
    expect(view({ kind: 'need', missing: 48200 })).toMatchObject({ view: { state: 'ineligible' }, reason: 'Cần thêm 48200 điểm' });
    expect(view({ kind: 'locked' }).reason).toBe('Chờ mở khoá điểm');
    expect(view({ kind: 'soldOut' }).view.state).toBe('soldout');
  });
});
