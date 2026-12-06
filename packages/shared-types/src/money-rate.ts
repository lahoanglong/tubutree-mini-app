/**
 * Tiền VND × tỉ lệ thập phân, làm tròn XUỐNG ra đồng nguyên. Số thực nhân thẳng có thể ra 869,99999… thay vì 870 (3.000 × 0,29) và
 * Math.floor lệch 1đ. Tỉ lệ cấu hình có tối đa vài chữ số thập phân nên kết quả đúng luôn là bội của 1e-4: cộng 1e-6 trước khi cắt
 * kéo kết quả sai số về đúng số nguyên mà không bao giờ vượt qua một ranh nguyên thật.
 */
export function floorMoneyByRate(value: number, rate: number): number {
  if (!(value > 0) || !(rate > 0)) return 0;
  return Math.floor(value * rate + 1e-6);
}
