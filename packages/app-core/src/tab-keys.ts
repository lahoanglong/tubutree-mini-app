/**
 * Phím mũi tên và Home/End trên dải tab (APG tabs): trả chỉ số tab nhận tiêu điểm, null khi không phải phím của dải tab.
 * Mô-đun riêng, không nhập gì: thanh sắp xếp của /san-pham (web) dùng hàm này mà không kéo cả `commerce/flash-slots` vào JS tải lần đầu.
 */
export function tabKeyTarget(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowRight') return (index + 1) % count;
  if (key === 'ArrowLeft') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}
