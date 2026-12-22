import { describe, expect, it } from 'vitest';
import { chodeliNonFoodKind } from './chodeli-goods';
import { CHODELI_CLEANING, CHODELI_DRINKS, CHODELI_FOOD, CHODELI_SUPPLIES } from './chodeli-goods.fixture';

describe('chodeliNonFoodKind: hàng không phải đồ ăn trong gian Chợ Deli', () => {
  it.each(CHODELI_CLEANING)('tẩy rửa: %s', (name) => expect(chodeliNonFoodKind(name)).toBe('cleaning'));
  it.each(CHODELI_SUPPLIES)('vật dụng: %s', (name) => expect(chodeliNonFoodKind(name)).toBe('supply'));
  it.each(CHODELI_DRINKS)('đồ uống đóng chai, đóng gói: %s', (name) => expect(chodeliNonFoodKind(name)).toBe('drink'));
  it.each(CHODELI_FOOD)('đồ ăn, không đụng tới: %s', (name) => expect(chodeliNonFoodKind(name)).toBeNull());

  it('chữ hoa, khoảng trắng thừa và tên gõ kiểu tổ hợp dấu (NFD) vẫn nhận ra', () => {
    expect(chodeliNonFoodKind('  NƯỚC  RỬA CHÉN Sunlight')).toBe('cleaning');
    expect(chodeliNonFoodKind('Găng Tay Cao Su'.normalize('NFD'))).toBe('supply');
    expect(chodeliNonFoodKind('')).toBeNull();
  });
});
