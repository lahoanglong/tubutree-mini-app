import type { GiftRedemptionDTO, RewardItemDTO } from '@tubutree/shared-types';
import type { RewardCardState } from '../reward-rules';
import { expiryText, type VoucherView } from './voucher';

type RedemptionVoucher = Pick<GiftRedemptionDTO, 'giftId' | 'giftName' | 'couponCode' | 'couponEndAt' | 'couponUsed'>;

/** Lượt đổi quà là mã giảm giá, vẽ bằng cùng phiếu mã với Ưu đãi. Mã không còn trong hệ thống mà chưa dùng thì báo hết hạn, không đổ cho khách đã dùng. */
export function redemptionVoucherView(r: RedemptionVoucher, now: number): VoucherView {
  const parsed = r.couponEndAt ? Date.parse(r.couponEndAt) : Number.NaN;
  const endMs = Number.isNaN(parsed) ? null : parsed;
  const expired = endMs !== null && endMs <= now;
  return {
    id: r.couponCode ?? r.giftId,
    code: r.couponCode ?? '',
    title: r.giftName,
    kind: 'discount',
    condition: '',
    expiry: expiryText(endMs, now),
    name: null,
    quota: null,
    state: r.couponUsed ? 'used' : expired || !r.couponCode ? 'expired' : 'saved',
  };
}

type RewardVoucher = Pick<RewardItemDTO, 'id' | 'name'> & { voucher: { type: string } | null };

/**
 * Quà là mã giảm giá trong Kho quà: cùng phiếu mã. Giá điểm đứng ở chỗ điều kiện, nhãn ngắn ở chỗ tên, còn thiếu gì nói bằng `reason`
 * (không còn cột chữ hẹp bên phải ép tên quà gãy dòng).
 */
export function rewardVoucherView(
  r: RewardVoucher,
  s: RewardCardState,
  o: { price: string; pill: string | null; formatNumber: (n: number) => string },
): { view: VoucherView; reason: string | undefined } {
  const reason = s.kind === 'need' ? `Cần thêm ${o.formatNumber(s.missing)} điểm` : s.kind === 'locked' ? 'Chờ mở khoá điểm' : undefined;
  return {
    view: {
      id: r.id,
      code: '',
      title: r.name,
      kind: r.voucher?.type === 'FREESHIP' ? 'freeship' : 'discount',
      condition: o.price,
      expiry: '',
      name: o.pill,
      quota: null,
      state: s.kind === 'redeem' ? 'saved' : s.kind === 'soldOut' ? 'soldout' : 'ineligible',
    },
    reason,
  };
}
