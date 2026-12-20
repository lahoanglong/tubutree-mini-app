import { describe, expect, it } from 'vitest';
import { MEAL_KIT_COPY, mealKitCopy, type MealKitCopyKey } from './meal-kit-copy';

// Trần ký tự sau khi điền biến (tên thực đơn dài nhất trong công thức, số tiền còn thiếu dạng đã định dạng): giữ một dòng ở 360px như chữ của SHOP_COPY.
const MAX: Record<MealKitCopyKey, number> = { title: 28, sub: 55, peopleLabel: 16, people: 10, add: 20, addSpoken: 70, added: 30, freeship: 24, gap: 45 };
const VARS: Partial<Record<MealKitCopyKey, Record<string, string | number>>> = {
  people: { n: 4 },
  addSpoken: { title: 'Thịt kho trứng và canh rau' },
  added: { n: 12 },
  gap: { amount: '250.000đ' },
};

describe('chữ Thực đơn bữa cơm 1 chạm', () => {
  it('mọi khoá có trần, điền đủ biến và không vượt trần', () => {
    expect(Object.keys(MAX).sort()).toEqual(Object.keys(MEAL_KIT_COPY).sort());
    for (const key of Object.keys(MEAL_KIT_COPY) as MealKitCopyKey[]) expect([key, mealKitCopy(key, VARS[key]).length <= MAX[key]]).toEqual([key, true]);
  });

  it('thiếu biến thì báo lỗi rõ khoá', () => {
    expect(() => mealKitCopy('gap')).toThrow('mealKit.gap');
  });
});
