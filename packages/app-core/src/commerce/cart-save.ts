/**
 * "Lưu yêu thích" ở thanh Hoàn tác của Giỏ (tubu-w105, kiểu sàn: bỏ món khỏi giỏ vẫn giữ lại để mua sau): một lối chung cho web và Mini App.
 * Chỉ dùng lại API yêu thích sẵn có, không đổi giỏ hay tiền. Chữ ở đây (không ở shop-copy) để không thêm byte vào gói đầu của Mini App.
 */
export const CART_SAVE_COPY = {
  action: 'Lưu yêu thích',
  saved: 'Đã lưu vào yêu thích',
  failed: 'Chưa lưu được. Bạn thử lại nhé.',
} as const;

/** Có nút khi đã đăng nhập (yêu thích là của tài khoản) và dòng có mã sản phẩm (API cũ chưa trả `productId`). */
export function canSaveRemovedLine(line: { productId?: string | null } | null | undefined, authenticated: boolean): boolean {
  return authenticated && !!line?.productId;
}

/** true = đã nằm trong yêu thích (kể cả đã có từ trước: máy chủ trả 409). Không ném lỗi. */
/** `add` là lệnh thêm yêu thích của từng app (web: `addWishlist(coreHttp, id)`, Mini: dịch vụ yêu thích của Mini). */
export async function saveRemovedLine(add: (productId: string) => Promise<unknown>, line: { productId?: string | null }): Promise<boolean> {
  if (!line.productId) return false;
  try {
    await add(line.productId);
    return true;
  } catch (e) {
    return (e as { status?: number } | null)?.status === 409;
  }
}
