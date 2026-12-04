import { TEMPLATE_VARIABLES } from '../notifications/notification-variables';
import { flashStartingData } from './flash-starting-group';

describe('flashStartingData', () => {
  it('một món: y như tin từng món (product + product_slug)', () => {
    expect(flashStartingData([{ name: 'Dầu gội A', slug: 'dau-goi-a' }])).toEqual({ product: 'Dầu gội A', product_slug: 'dau-goi-a' });
  });

  it('một món không có slug: không gửi product_slug (không gửi chuỗi rỗng)', () => {
    expect(flashStartingData([{ name: 'Dầu gội A', slug: null }])).toEqual({ product: 'Dầu gội A' });
  });

  it('nhiều món: "<món đầu> và N món khác", slug của món đầu', () => {
    expect(flashStartingData([{ name: 'A', slug: 'a' }, { name: 'B', slug: 'b' }, { name: 'C', slug: 'c' }])).toEqual({ product: 'A và 2 món khác', product_slug: 'a' });
  });

  it('chỉ dùng biến mà mẫu FLASH_STARTING cho phép', () => {
    const allowed = new Set(TEMPLATE_VARIABLES.FLASH_STARTING);
    for (const k of Object.keys(flashStartingData([{ name: 'A', slug: 'a' }, { name: 'B', slug: 'b' }]))) expect(k === 'product_slug' || allowed.has(k)).toBe(true);
  });

  it('danh sách rỗng: không dữ liệu', () => {
    expect(flashStartingData([])).toEqual({});
  });
});
