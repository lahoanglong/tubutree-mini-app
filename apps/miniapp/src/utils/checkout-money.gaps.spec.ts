import { describe, expect, it } from 'vitest';
import { recompute } from './cart-rules';
import { isInvoiceValid, type InvoiceInfo } from './checkout-rules';
import type { CartLine, CartSummary } from '../services/shop-api';

const line = (o: Partial<CartLine> = {}): CartLine => ({
  id: 'l1', variationId: 'v1', productName: 'SP', variationName: '500ml', slug: 'sp', thumbnail: null, unitPrice: 100_000, quantity: 1, stock: 10, total: 100_000, ...o,
});
const summary = (o: Partial<CartSummary> = {}): CartSummary => ({
  items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 200_000, itemCount: 0, ...o,
});

describe('recompute: số tiền chờ máy chủ không được hiện số cũ', () => {
  it('còn thiếu bao nhiêu để mã đủ điều kiện (couponShortfall) bị xoá: số cũ tính theo giỏ cũ sẽ nói sai sau khi khách sửa số lượng', () => {
    const cart = summary({ couponShortfall: 50_000, couponCode: 'GIAM10', items: [line()] });
    expect(recompute(cart, [line({ quantity: 3, total: 300_000 })], 'l1').couponShortfall).toBeUndefined();
  });

  it('giảm của mã, combo và hạng về 0 chờ máy chủ; mã áp vẫn giữ nguyên để khách không thấy mã biến mất', () => {
    const cart = summary({ couponCode: 'GIAM10', discount: 20_000, comboDiscount: 5_000, tierDiscount: 3_000, items: [line()] });
    const out = recompute(cart, [line({ quantity: 2, total: 200_000 })], 'l1');
    expect(out).toMatchObject({ discount: 0, comboDiscount: 0, tierDiscount: 0, couponCode: 'GIAM10', subtotal: 200_000, itemCount: 2 });
  });
});

describe('isInvoiceValid: từng trường bắt buộc', () => {
  const ok: InvoiceInfo = { taxCode: '0101234567', companyName: 'Công ty A', address: '1 Lê Lợi', email: 'ketoan@a.vn' };

  it('đủ trường: hợp lệ', () => expect(isInvoiceValid(true, ok)).toBe(true));

  it.each([
    ['tên công ty trống', { companyName: '' }],
    ['tên công ty toàn khoảng trắng', { companyName: '   ' }],
    ['địa chỉ trống', { address: '' }],
    ['địa chỉ toàn khoảng trắng', { address: '   ' }],
    ['email trống', { email: '' }],
    ['email sai khuôn', { email: 'khong-phai-email' }],
    ['MST sai', { taxCode: '123' }],
  ])('%s: không hợp lệ (mỗi trường thiếu đều chặn riêng)', (_n, patch) => {
    expect(isInvoiceValid(true, { ...ok, ...patch })).toBe(false);
  });

  it('email có khoảng trắng hai đầu vẫn hợp lệ (được cắt trước khi kiểm)', () => {
    expect(isInvoiceValid(true, { ...ok, email: '  ketoan@a.vn  ' })).toBe(true);
  });
});
