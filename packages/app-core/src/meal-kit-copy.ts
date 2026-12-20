import { fillTemplate } from './copy-template';

/**
 * Chữ của khối "Thực đơn bữa cơm 1 chạm" ở khu Thực phẩm trên web (`GET /meal-kits`, cờ commerce.meal_kit_enabled). Tách khỏi SHOP_COPY vì Mini App
 * chưa có khối này: SHOP_COPY nằm trong gói Mini, chữ chỉ web dùng mà để đó là tốn byte của Mini.
 */
export const MEAL_KIT_COPY = {
  title: 'Thực đơn bữa cơm 1 chạm',
  sub: 'Chọn số người, thêm đủ nguyên liệu tươi vào giỏ',
  peopleLabel: 'Số người ăn',
  people: '{n} người',
  add: 'Thêm cả thực đơn',
  addSpoken: 'Thêm cả thực đơn {title} vào giỏ',
  added: 'Đã thêm {n} món vào giỏ',
  freeship: 'Đủ Miễn phí giao hàng',
  gap: 'Thêm {amount} để Miễn phí giao hàng',
} as const;

export type MealKitCopyKey = keyof typeof MEAL_KIT_COPY;

export function mealKitCopy(key: MealKitCopyKey, vars: Record<string, string | number> = {}): string {
  return fillTemplate(MEAL_KIT_COPY[key], vars, `mealKit.${key}`);
}
