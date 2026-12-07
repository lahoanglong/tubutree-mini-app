'use client';

import { formatVnd } from '@/lib/api';
import { MEMBER_PRICE_LABEL_TEXT, memberConditionText, type MemberPriceView } from '@/lib/member-prices';

interface CartLineLike {
  variationId: string;
  unitPrice: number;
  isFlash?: boolean;
}

/** Trạng thái ô mã của giỏ do máy chủ tính; ghi chú "đã tính theo mã" chỉ được nói khi mã THẬT SỰ đang giảm. */
export interface CartCouponState {
  code: string | null | undefined;
  discount: number;
  couponNotice?: string | null;
  couponShortfall?: number | null;
}

/**
 * Mã đang giảm thật: có mã, giảm > 0 và không thiếu đơn tối thiểu. Lời báo `couponNotice` KHÔNG xét khi giảm > 0: máy chủ cũng gắn lời báo "Giờ vàng không tính mã"
 * cho mã đang giảm bình thường trên các dòng còn lại; lời báo "chưa áp" luôn đi kèm giảm 0.
 */
export const couponReallyApplied = (c: CartCouponState): boolean => !!c.code && c.discount > 0 && (c.couponShortfall === undefined || c.couponShortfall === null);

/** Dòng có đúng phân loại, đúng giá lẻ máy chủ dùng để tính và không Giờ vàng: đủ điều kiện được ghi chú. */
export function memberNoteApplies(view: MemberPriceView, line: CartLineLike, sameCodeBefore: number): boolean {
  return !line.isFlash && view.variationId === line.variationId && view.retailPrice === line.unitPrice && (!view.voucher.perOrder || sameCodeBefore === 0);
}

/**
 * Một dòng chữ dưới dòng giỏ có giá thành viên. Không tính lại tiền: số trong chữ là số máy chủ trả cho đúng phân loại này, và tiền thật chỉ trừ ở ô mã
 * của giỏ (tổng, "Giảm giá (MÃ)" đều của máy chủ). Máy chủ tự điền ô mã khi khách thêm hàng; ghi "đã tính" chỉ khi `applied` (xem `couponReallyApplied`).
 * Không có nút mới: áp mã dùng hộp mã sẵn có của giỏ.
 */
export function MemberPriceCartNote({ view, applied, className }: { view: MemberPriceView; applied: boolean; className?: string }) {
  const label = MEMBER_PRICE_LABEL_TEXT[view.label];
  const cond = memberConditionText(view.voucher);
  return (
    <p data-testid="cart-member-note" data-applied={applied ? 'true' : 'false'} className={className}>
      {applied ? `${label}: đã tính theo mã ${view.voucher.code} (${cond})` : `${label} ${formatVnd(view.price)} khi dùng mã ${view.voucher.code} (${cond})`}
    </p>
  );
}
