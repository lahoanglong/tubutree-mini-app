import { describe, expect, it } from 'vitest';
import { refillLandingRows } from '../refill/refill-landing';
import { wasteRequestThumb } from '../waste-copy';
import { sharedSlotLimit, slotItemNote, slotItemNoteSpoken } from './flash-slots';

const row = (perUserLimit: number, variationName = '') => ({ perUserLimit, variationName }) as never;

describe('dòng Refill có ảnh chai', () => {
  it('hàng mang ảnh của chai được thay', () => {
    const bottle = { productId: 'b', slug: 'chai', name: 'Nước rửa chén 500ml', thumbnail: 'chai.jpg', price: 68_000, compareAt: null, sizeLabel: '500ml', inStock: true };
    const refill = { productId: 'r', slug: 'tui', name: 'Túi Refill 2L', thumbnail: null, variationId: 'v', price: 200_000, compareAt: null, sizeLabel: '2L', inStock: true, tubu: true };
    expect(refillLandingRows({ enabled: true, pairs: [{ bottle, refill, savingPct: 26 }] })[0]!.thumbnail).toBe('chai.jpg');
  });
});

describe('ảnh của yêu cầu đổi rác', () => {
  const items = [{ name: 'Chai nhựa', code: 'PET_BOTTLE', imageUrl: 'a.jpg' }];
  it('lấy ảnh của món khai đầu tiên; không thấy món thì biểu tượng mặc định', () => {
    expect(wasteRequestThumb([{ itemName: 'Chai nhựa' }], items)).toEqual({ code: 'PET_BOTTLE', imageUrl: 'a.jpg' });
    expect(wasteRequestThumb([{ itemName: 'Pin' }], items)).toEqual({ code: '', imageUrl: null });
    expect(wasteRequestThumb([], undefined)).toEqual({ code: '', imageUrl: null });
  });
});

describe('giới hạn mua nói một lần', () => {
  it('mọi món cùng giới hạn thì trả số đó; khác nhau, không giới hạn hay rỗng thì null', () => {
    expect(sharedSlotLimit([row(2), row(2)])).toBe(2);
    expect(sharedSlotLimit([row(2), row(3)])).toBeNull();
    expect(sharedSlotLimit([row(2), row(0)])).toBeNull();
    expect(sharedSlotLimit([])).toBeNull();
  });
  it('đã nói ở đầu trang thì dòng món chỉ còn phân loại', () => {
    expect(slotItemNote(row(2, '500ml'), 2)).toBe('500ml');
    expect(slotItemNote(row(2), 2)).toBe('');
    expect(slotItemNoteSpoken(row(2), 2)).toBe('');
  });
});
