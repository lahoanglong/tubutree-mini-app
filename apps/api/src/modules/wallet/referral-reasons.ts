/**
 * Tiền tố reason của thưởng giới thiệu (đơn thứ hai, mốc). Tách khỏi referral-reward.ts để loyalty-expiry.service (ghép lô thưởng với dòng thu hồi) dùng
 * được mà referral-reward.ts vẫn import lotRecoverable từ đó, không thành vòng import. referral-reward.ts export lại các hằng này cho nơi khác.
 */
export const REFERRAL_ORDER2_PREFIX = 'REFERRAL_ORDER2:';
export const REFERRAL_ORDER2_REVOKE_PREFIX = 'REFERRAL_ORDER2_REVOKE:';
export const REFERRAL_ORDER2_PARTIAL_REVOKE_PREFIX = 'REFERRAL_ORDER2_PARTIAL_REVOKE:';
export const MILESTONE_PREFIX = 'REFERRAL_MILESTONE:';
export const MILESTONE_REVOKE_PREFIX = 'REFERRAL_MILESTONE_REVOKE:';
