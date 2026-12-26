/** Bằng `GUEST_MIN_FILL_MS` của API (guest-checkout.config.ts): đơn gửi sớm hơn mốc này kể từ lúc mở biểu mẫu bị coi là máy tự điền và bị từ chối. */
const MIN_FILL_MS = 3_000;

/**
 * Biểu mẫu điền sẵn (người nhận đã nhớ, nháp trong tab, trình duyệt tự điền) cho khách bấm Đặt hàng trước mốc đó: giữ đơn lại tới khi đủ giờ rồi mới
 * gửi, thay vì để khách nhận lời mời đăng nhập không đúng lý do.
 */
export async function waitMinFill(openedAt: number): Promise<void> {
  // Đồng hồ máy bị chỉnh lùi giữa chừng thì cũng không chờ quá một lần mốc.
  const left = Math.min(MIN_FILL_MS, MIN_FILL_MS - (Date.now() - openedAt));
  // Dư 50ms: setTimeout có thể chạy sớm hơn đồng hồ một chút.
  if (left > 0) await new Promise((done) => setTimeout(done, left + 50));
}
