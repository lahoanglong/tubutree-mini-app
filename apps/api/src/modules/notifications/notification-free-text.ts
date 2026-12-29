import { maskVnPhonesInText } from '../../common/mask-pii';

/**
 * Biến chữ tự do trong dữ liệu tin (admin, nhân viên, gian hàng hay khách gõ). Số điện thoại trong các biến này không được tới khách hay
 * nằm lại trong nhật ký tin: che bằng cùng luật với màn quản trị (giữ 3 số cuối). Chỉ các biến này; số tiền, mã đơn, điểm, tên giữ nguyên.
 */
export const FREE_TEXT_VARIABLES: readonly string[] = ['reason', 'note', 'detail', 'message'];

/**
 * Mẫu KHÔNG che, liệt kê TỪNG MÃ: tin cho vận hành/admin (cần thấy nguyên văn để xử lý), chủ gian hàng, đại lý (đối tác nhận chữ admin gửi chủ ý) và
 * chat hỗ trợ (CSKH trả lời khách, có thể nêu số hotline). Mọi mã KHÔNG có trong danh sách, kể cả mã mới cùng tiền tố, coi là tin cho khách và bị che.
 * Cố ý không miễn theo tiền tố: MERCHANT_ORDER_CANCELLED_BY_SELLER gửi NGƯỜI MUA (lý do gian hàng gõ) nên phải che. Thêm mã mới vào đây chỉ sau khi
 * soát người nhận không phải khách. DEALER_APPLICATION_REJECTED không có ở đây: gửi người nộp đơn (chưa là đại lý), lý do admin gõ phải che.
 * SUPPORT_CHAT_REPLY giữ không che có chủ ý (hotline); bỏ khỏi danh sách nếu chủ muốn che.
 */
export const UNMASKED_TEMPLATE_CODES: ReadonlySet<string> = new Set([
  'OPS_B2B_INQUIRY',
  'OPS_CRON_FAILED',
  'OPS_DEALER_APPLICATION_PENDING',
  'OPS_EXTERNAL_CLAIMS_DAILY',
  'OPS_GOMDON_ALERT',
  'OPS_HEALTH_ALERT',
  'OPS_MERCHANT_PRODUCT_EDIT_PENDING',
  'OPS_MERCHANT_PRODUCT_PENDING',
  'OPS_ORDER_CANCELLED_BY_CUSTOMER',
  'OPS_ORDER_NEW',
  'OPS_ORDER_OVERDUE',
  'OPS_ORDERS_NO_WAYBILL',
  'OPS_PANCAKE_ALERT',
  'OPS_PAYMENT_ALERT',
  'OPS_REFUND_ALERT',
  'OPS_ZALO_BRIDGE_ALERT',
  'OPS_ZALO_BRIDGE_DOWN',
  'ACCOUNT_DELETION_REQUESTED',
  'SUPPORT_CHAT_REPLY',
  'DEALER_APPLICATION_APPROVED',
  'DEALER_BONUS_ADJUSTED',
  'DEALER_BONUS_PAID',
  'DEALER_BONUS_TOPUP',
  'DEALER_CREDIT_PAYMENT_CONFIRMED',
  'DEALER_CREDIT_PAYMENT_CONFIRMED_DISCOUNT',
  'DEALER_CREDIT_PAYMENT_REPORTED',
  'DEALER_REWARD_CLAIM_APPROVED',
  'DEALER_REWARD_CLAIM_NEW',
  'DEALER_REWARD_CLAIM_PAID',
  'DEALER_REWARD_CLAIM_REJECTED',
  'MERCHANT_ORDER_CANCELLED',
  'MERCHANT_ORDER_NEW',
  'MERCHANT_ORDER_OVERDUE',
  'MERCHANT_PAYOUT_CANCELLED',
  'MERCHANT_PAYOUT_CANCELLED_TO_TUBU',
  'MERCHANT_PAYOUT_CREATED',
  'MERCHANT_PAYOUT_CREATED_TO_TUBU',
  'MERCHANT_PAYOUT_PAID',
  'MERCHANT_PRODUCT_APPROVED',
  'MERCHANT_PRODUCT_EDIT_APPROVED',
  'MERCHANT_PRODUCT_EDIT_REJECTED',
  'MERCHANT_PRODUCT_REJECTED',
  'MERCHANT_PRODUCT_UNLINKED',
  'MERCHANT_RETURN_APPROVED',
  'MERCHANT_RETURN_REQUESTED',
]);

export function maskFreeTextForCustomer(templateCode: string, data: Record<string, string>): Record<string, string> {
  if (UNMASKED_TEMPLATE_CODES.has(templateCode)) return data;
  let out: Record<string, string> | null = null;
  for (const key of FREE_TEXT_VARIABLES) {
    const v = data[key];
    if (typeof v !== 'string' || v === '') continue;
    const masked = maskVnPhonesInText(v);
    if (masked !== v) (out ??= { ...data })[key] = masked;
  }
  return out ?? data;
}
