import type { HintStorage } from './seasonal-theme';

/**
 * Lựa chọn tắt tuyết Noel trên máy này: nút ❄️ trên thẻ cây thông ở Trang chủ và công tắc "Tuyết rơi mùa Noel" ở Cài đặt ghi cùng một khoá, lớp tuyết
 * của mọi trang `showsSiteSnow` đọc khoá này. Mô-đun riêng, không kéo chữ hay hình của thẻ Noel: trang Cài đặt chỉ cần hai hàm này.
 */
export const SNOW_OFF_KEY = 'tubu_snow_off';

export function readSnowOff(storage: HintStorage | null): boolean {
  try {
    return storage?.getItem(SNOW_OFF_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeSnowOff(storage: HintStorage | null, off: boolean): void {
  try {
    storage?.setItem(SNOW_OFF_KEY, off ? '1' : '0');
  } catch {
    /* không nhớ được: lựa chọn chỉ giữ trong lần mở này */
  }
}
