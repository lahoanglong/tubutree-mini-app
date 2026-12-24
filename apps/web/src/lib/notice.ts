export const NOTICE_EVENT = 'tubu:notice';

/** Báo một câu ngắn ở ô nổi chung (`components/nav-progress.tsx`) khi nơi gọi không có chỗ của riêng mình để hiện lỗi, vd nút tim trên thẻ sản phẩm. */
export function announceNotice(text: string): void {
  window.dispatchEvent(new CustomEvent(NOTICE_EVENT, { detail: text }));
}
