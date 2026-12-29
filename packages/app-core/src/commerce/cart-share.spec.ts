import { describe, expect, it, vi } from 'vitest';
import type { CartShareLineDTO } from '@tubutree/shared-types';
import { addSharedCart, createCartShare } from '../api/cart-share';
import { cartShareContentKey, cartShareLines, cartShareUrl, isCartShareCode } from './cart-share';
import { cartShareRow, cartShareSummary, cartShareTitle } from './cart-share-view';

const line = (over: Partial<CartShareLineDTO> = {}): CartShareLineDTO => ({
  variationId: 'v1',
  slug: 'nuoc-giat',
  productName: 'Nước giặt',
  variationName: 'Chai 1L',
  thumbnail: 'https://img/a.jpg',
  quantity: 3,
  available: 3,
  price: 90_000,
  listPrice: 120_000,
  status: 'OK',
  ...over,
});

describe('giỏ được gửi: phân loại đặt bằng tên món', () => {
  it('dòng phụ chỉ còn số lượng', () => {
    expect(cartShareRow(line({ productName: 'Hoa ly trắng', variationName: 'Hoa ly trắng', quantity: 2 })).note).toBe('x2');
  });
});

describe('gửi giỏ: phần người gửi', () => {
  it('chỉ gửi mã phân loại và số lượng, dù dòng giỏ có giá, tên hay mã giảm', () => {
    const cartLine = { variationId: 'v1', quantity: 2, unitPrice: 1, productName: 'A', id: 'line-1' };
    expect(cartShareLines([cartLine])).toEqual([{ variationId: 'v1', quantity: 2 }]);
  });

  it('kẹp 99 mỗi món, 30 món đầu, bỏ số lượng 0', () => {
    const many = Array.from({ length: 35 }, (_, i) => ({ variationId: `v${i}`, quantity: 150 }));
    const out = cartShareLines([{ variationId: 'bo', quantity: 0 }, ...many]);
    expect(out).toHaveLength(30);
    expect(out[0]).toEqual({ variationId: 'v0', quantity: 99 });
  });

  it('cùng giỏ khác thứ tự dòng là một khoá, đổi số lượng là khoá khác', () => {
    const a = { variationId: 'a', quantity: 1 };
    const b = { variationId: 'b', quantity: 2 };
    expect(cartShareContentKey([a, b])).toBe(cartShareContentKey([b, a]));
    expect(cartShareContentKey([a, b])).not.toBe(cartShareContentKey([a, { ...b, quantity: 3 }]));
  });

  it('link ngắn trên web, không kèm tham số nào', () => {
    expect(cartShareUrl('https://tubutree.com', 'ABCDEFGH23')).toBe('https://tubutree.com/gio/ABCDEFGH23');
  });

  it.each([['ABCDEFGH23', true], ['abcdefgh23', true], ['ngan', false], ['ABCDEFGH23/..', false], ['', false]])('khuôn mã %s: %s', (code, ok) => {
    expect(isCartShareCode(code)).toBe(ok);
  });

  it('web gửi kèm mã máy và không kèm phiên; Mini App để máy khách tự gắn', async () => {
    const post = vi.fn().mockResolvedValue({ code: 'X', expiresAt: '' });
    const items = [{ variationId: 'v1', quantity: 1 }];
    await createCartShare({ post } as never, items, 'device-0123456789');
    expect(post).toHaveBeenLastCalledWith('/cart-shares', { items }, { anonymous: true, headers: { 'x-guest-device': 'device-0123456789' } });
    await createCartShare({ post } as never, items);
    expect(post).toHaveBeenLastCalledWith('/cart-shares', { items }, undefined);
    await addSharedCart({ post } as never, 'AB/CD');
    expect(post).toHaveBeenLastCalledWith('/cart/shared/AB%2FCD', {});
  });
});

describe('gửi giỏ: phần người nhận', () => {
  it('món đủ hàng: giá hôm nay, giá niêm yết gạch khi đang giảm, phân loại và số lượng, không cảnh báo', () => {
    const row = cartShareRow(line());
    expect(row).toMatchObject({ note: 'Chai 1L · x3', warning: null, buyable: true });
    expect(row.view).toMatchObject({ name: 'Nước giặt', price: 90_000, compareAt: 120_000 });
    expect(cartShareRow(line({ price: 120_000 })).view.compareAt).toBeNull();
  });

  it.each([
    ['LOW', 2, 'Chỉ thêm được 2', true],
    ['OUT_OF_STOCK', 0, 'Hết hàng', false],
    ['UNAVAILABLE', 0, 'Tạm ngừng bán', false],
  ] as const)('%s ghi rõ', (status, available, warning, buyable) => {
    expect(cartShareRow(line({ status, available }))).toMatchObject({ warning, buyable });
  });

  it('tạm tính chỉ gồm phần thêm được', () => {
    const items = [line(), line({ variationId: 'v2', status: 'LOW', available: 1, price: 50_000 }), line({ variationId: 'v3', status: 'OUT_OF_STOCK', available: 0 })];
    expect(cartShareSummary(items)).toEqual({ subtotal: 320_000, buyable: 2 });
    expect(cartShareSummary([])).toEqual({ subtotal: 0, buyable: 0 });
  });

  it('tiêu đề khi dán link nêu số món, không nêu người gửi hay giá', () => {
    expect(cartShareTitle(3)).toBe('Giỏ hàng gửi bạn: 3 món');
  });
});
