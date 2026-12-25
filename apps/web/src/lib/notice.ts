export const NOTICE_EVENT = 'tubu:notice';
/** Lượt chuyển trang không tới nơi (mất mạng, hoặc quá 15 giây): khách còn ở trang cũ, nút nào đang khoá để chờ rời trang thì phải nhả. */
export const NAV_FAILED_EVENT = 'tubu:nav-failed';

/** Báo một câu ngắn ở ô nổi chung (`components/nav-progress.tsx`) khi nơi gọi không có chỗ của riêng mình để hiện lỗi, vd nút tim trên thẻ sản phẩm. */
export function announceNotice(text: string): void {
  window.dispatchEvent(new CustomEvent(NOTICE_EVENT, { detail: text }));
}
