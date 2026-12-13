import { BOX_MAX_ITEMS, BOX_MIN_ITEMS } from '@tubutree/app-core/api/subscriptions';

export interface BoxPickLine {
  variationId: string;
  unitPrice: number;
  quantity: number;
}

/** Hộp chọn từ giỏ: 2 tới 8 món. Trả câu nhắc cho khách khi chưa đủ điều kiện, null khi hợp lệ. */
export function boxPickProblem(count: number): string | null {
  if (count < BOX_MIN_ITEMS) return `Chọn ít nhất ${BOX_MIN_ITEMS} món cho một hộp.`;
  if (count > BOX_MAX_ITEMS) return `Một hộp có tối đa ${BOX_MAX_ITEMS} món.`;
  return null;
}

/**
 * Ước tính một kỳ của hộp sắp tạo, theo công thức đơn kỳ của máy chủ (giảm theo % đã áp cho khách, làm tròn xuống đồng).
 * Chỉ là ước tính: số thật do máy chủ tính lúc giao (giá, hạng, phí giao có thể đổi).
 */
export function estimateBoxCycle(lines: readonly BoxPickLine[], discountPct: number): { subtotal: number; discount: number; goods: number } {
  const subtotal = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const discount = Math.floor(subtotal * Math.max(0, discountPct));
  return { subtotal, discount, goods: subtotal - discount };
}

export interface WalletPreview {
  /** Số tiền kỳ tới dự kiến trừ Ví (hàng sau giảm + phí giao ước tính). */
  charge: number;
  enough: boolean;
  /** Ví còn lại sau kỳ tới khi đủ; thiếu bao nhiêu khi không đủ. */
  remaining: number;
  shortfall: number;
}

/** Xem trước lần trừ Ví kế tiếp của hộp trả bằng Ví. Ví âm hay thiếu thì `enough` false: tới kỳ gói tạm dừng và khách được báo. */
export function walletChargePreview(goods: number, shippingFee: number, walletBalance: number): WalletPreview {
  const charge = Math.max(0, goods) + Math.max(0, shippingFee);
  const enough = walletBalance >= charge;
  return { charge, enough, remaining: enough ? walletBalance - charge : 0, shortfall: enough ? 0 : charge - Math.max(0, walletBalance) };
}
