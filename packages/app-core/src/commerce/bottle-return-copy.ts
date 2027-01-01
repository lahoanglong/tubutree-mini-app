/** Câu "đổi vỏ chai" ở trang Câu chuyện (web và Mini App). Chưa có số từ cấu hình thì không nêu số. */
export function bottleReturnBody(minPoints?: number): string {
  const need = typeof minPoints === 'number' && minPoints > 0 ? `đủ ${String(minPoints).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} điểm` : 'đủ điểm tối thiểu';
  return `Gửi vỏ chai sạch kèm đơn Tubu giao lần sau, ${need} thì miễn phí giao hàng. Điểm Xanh cộng khi kho nhận.`;
}
