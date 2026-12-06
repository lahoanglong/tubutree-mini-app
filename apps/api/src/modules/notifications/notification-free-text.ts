import { maskVnPhonesInText } from '../../common/mask-pii';

/**
 * Biến chữ tự do trong dữ liệu tin (admin, nhân viên, gian hàng hay khách gõ). Số điện thoại trong các biến này không được tới khách hay
 * nằm lại trong nhật ký tin: che bằng cùng luật với màn quản trị (giữ 3 số cuối). Chỉ các biến này; số tiền, mã đơn, điểm, tên giữ nguyên.
 */
export const FREE_TEXT_VARIABLES: readonly string[] = ['reason', 'note', 'detail', 'message'];

/**
 * Mẫu KHÔNG che: tin cho vận hành/admin (cần thấy nguyên văn để xử lý), chủ gian hàng và đại lý (đối tác nhận chữ admin gửi chủ ý).
 * Mọi mẫu còn lại coi là tin cho khách.
 */
const UNMASKED_PREFIXES = ['OPS_', 'MERCHANT_', 'DEALER_', 'ACCOUNT_DELETION_', 'SUPPORT_'] as const;

export function maskFreeTextForCustomer(templateCode: string, data: Record<string, string>): Record<string, string> {
  if (UNMASKED_PREFIXES.some((p) => templateCode.startsWith(p))) return data;
  let out: Record<string, string> | null = null;
  for (const key of FREE_TEXT_VARIABLES) {
    const v = data[key];
    if (typeof v !== 'string' || v === '') continue;
    const masked = maskVnPhonesInText(v);
    if (masked !== v) (out ??= { ...data })[key] = masked;
  }
  return out ?? data;
}
