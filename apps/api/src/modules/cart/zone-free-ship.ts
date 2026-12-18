/**
 * Mốc miễn phí giao của kiện Thực phẩm/Hoa (gian hàng tự giao) trả kèm dòng giỏ, để Giỏ gợi ý món cùng gian hàng khi kiện còn thiếu ít (`GET /upsell/freeship?zone=`).
 * Cùng luật phí với lúc đặt (`CheckoutService`): phí của gian hàng, trống thì `merchant.default_shipping_fee`; miễn khi tiền hàng của kiện đạt `freeShipFrom`.
 * null khi không có mốc (gian hàng không đặt `freeShipFrom`) hoặc kiện vốn không mất phí: không có gì để nhắm.
 */
export function zoneFreeShipFrom(
  store: { shippingFee: number | null; freeShipFrom: number | null } | null | undefined,
  defaultFee: number,
): number | null {
  if (!store || typeof store.freeShipFrom !== 'number' || !(store.freeShipFrom > 0)) return null;
  const fee = store.shippingFee ?? defaultFee;
  return fee > 0 ? store.freeShipFrom : null;
}
