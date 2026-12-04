/**
 * Cầu nối "đơn này vừa đổi" tới luồng phản chiếu sang MSS (TB-48). Các chỗ ghi đơn (đặt hàng, đổi trạng thái, thanh toán, khách tự huỷ,
 * trả hàng, sửa địa chỉ, đẩy Pancake...) gọi hàm tự do này SAU khi transaction của chúng đã commit. Hàm không ném và không làm gì khi
 * chưa có bộ ghi nào đăng ký (spec dựng tay, tiến trình không nạp MssModule), nên không có tham số constructor mới nào để làm lệch
 * các spec dựng service theo vị trí, và không có vòng import với MssModule.
 */
type Touch = (orderId: string) => Promise<unknown>;

let hook: Touch | null = null;

/** MssOrderMirrorRecorder đăng ký lúc khởi động và gỡ lúc tắt. */
export function registerOrderMirrorTouch(fn: Touch | null): void {
  hook = fn;
}

/** Gỡ đúng hook của mình: hai app Nest trong một tiến trình (spec, bootstrap lỗi) không được gỡ hook của nhau. */
export function unregisterOrderMirrorTouch(fn: Touch): void {
  if (hook === fn) hook = null;
}

export async function touchOrderMirror(orderId: string): Promise<void> {
  if (!hook) return;
  try {
    await hook(orderId);
  } catch {
    // Bộ ghi đã tự nuốt lỗi và ghi log; ở đây chỉ chắc chắn đơn của khách không bao giờ nhận ngoại lệ từ bản sao.
  }
}
