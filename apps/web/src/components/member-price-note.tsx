'use client';

import { formatVnd } from '@/lib/api';
import { MEMBER_PRICE_LABEL_TEXT, useMemberPrice } from '@/lib/member-prices';

interface CartLineLike {
  productId?: string;
  variationId: string;
  unitPrice: number;
  isFlash?: boolean;
}

/**
 * Một dòng chữ dưới dòng giỏ có giá thành viên. Không tính lại tiền: số trong chữ là số máy chủ trả cho đúng phân loại này, và tiền thật chỉ trừ ở ô mã
 * của giỏ (tổng, "Giảm giá (MÃ)" đều của máy chủ). Chỉ hiện khi máy chủ tính đúng phân loại của dòng, trên đúng giá lẻ đang hiện, dòng không Giờ vàng.
 * Mã đã áp thì nói đã tính theo mã; chưa áp thì nói giá sẽ có khi dùng mã nào. Không có nút mới: áp mã dùng hộp mã sẵn có của giỏ.
 */
export function MemberPriceCartNote({ line, appliedCode, className }: { line: CartLineLike; appliedCode?: string | null; className?: string }) {
  const m = useMemberPrice(line.productId);
  if (!m || line.isFlash || m.variationId !== line.variationId || m.retailPrice !== line.unitPrice) return null;
  const label = MEMBER_PRICE_LABEL_TEXT[m.label];
  const applied = Boolean(appliedCode) && appliedCode?.toUpperCase() === m.voucher.code.toUpperCase();
  return (
    <p data-testid="cart-member-note" data-applied={applied ? 'true' : 'false'} className={className}>
      {applied ? `${label}: đã tính theo mã ${m.voucher.code} (1 sản phẩm, 1 mã mỗi đơn)` : `${label} ${formatVnd(m.price)} khi dùng mã ${m.voucher.code} (1 sản phẩm, 1 mã mỗi đơn)`}
    </p>
  );
}
