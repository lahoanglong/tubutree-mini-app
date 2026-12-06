/**
 * Tiền VND × tỉ lệ thập phân, làm tròn XUỐNG ra đồng nguyên. Số thực nhân thẳng có thể ra 869,99999… thay vì 870 (3.000 × 0,29) và
 * Math.floor lệch 1đ. Tỉ lệ cấu hình có tối đa vài chữ số thập phân nên kết quả đúng luôn là bội của 1e-4: cộng 1e-6 trước khi cắt
 * kéo kết quả sai số về đúng số nguyên mà không bao giờ vượt qua một ranh nguyên thật. Chỉ đúng với tỉ lệ tối đa 4 chữ số thập phân: tỉ lệ dài hơn
 * (0,333333) thì 1e-6 có thể đẩy kết quả qua một ranh nguyên thật (3 × 0,333333 = 0,999999 → 1), nên chỉ cắt thẳng và báo qua onInexactRate.
 */
/** Tỉ lệ cấu hình có tối đa 4 chữ số thập phân: floorMoneyByRate chỉ đúng với tỉ lệ dạng này. */
export function hasAtMost4Decimals(v: number): boolean {
  return Math.abs(v * 1e4 - Math.round(v * 1e4)) < 1e-7;
}

export function floorMoneyByRate(value: number, rate: number, onInexactRate?: () => void): number {
  if (!(value > 0) || !(rate > 0)) return 0;
  if (!hasAtMost4Decimals(rate)) {
    onInexactRate?.();
    return Math.floor(value * rate);
  }
  return Math.floor(value * rate + 1e-6);
}
