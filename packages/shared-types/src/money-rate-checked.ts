/**
 * Bản có kiểm tỉ lệ của floorMoneyByRate, CHỈ cho máy chủ. Tách khỏi money-rate.ts (bản client dùng) vì hàm client nằm trong gói Mini và
 * Rollup (experimentalMinChunkSize) xếp lại gần như toàn bộ chunk khi mô-đun đó đổi cỡ: thêm ~12 dòng ở đó từng làm tổng gói Mini tăng 4.044 B.
 *
 * floorMoneyByRate cộng 1e-6 trước khi cắt, chỉ đúng với tỉ lệ tối đa 4 chữ số thập phân: tỉ lệ dài hơn (0,333333) thì 1e-6 có thể đẩy kết quả qua một
 * ranh nguyên thật (3 × 0,333333 = 0,999999 → 1), nên ở đây chỉ cắt thẳng và báo qua onInexactRate. Giá trị cấu hình hợp lệ luôn ≤ 4 chữ số
 * (SystemConfigService từ chối giá trị khác), nên hai bản cho cùng kết quả với mọi cấu hình đã lưu.
 */
import { floorMoneyByRate } from './money-rate';

/** Tỉ lệ cấu hình có tối đa 4 chữ số thập phân: floorMoneyByRate chỉ đúng với tỉ lệ dạng này. */
export function hasAtMost4Decimals(v: number): boolean {
  return Math.abs(v * 1e4 - Math.round(v * 1e4)) < 1e-7;
}

export function floorMoneyByRateChecked(value: number, rate: number, onInexactRate?: () => void): number {
  if (!(value > 0) || !(rate > 0)) return 0;
  if (!hasAtMost4Decimals(rate)) {
    onInexactRate?.();
    return Math.floor(value * rate);
  }
  return floorMoneyByRate(value, rate);
}
