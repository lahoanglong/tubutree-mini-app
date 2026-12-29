// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartShareLineDTO } from '@tubutree/shared-types';
import { addSharedToGuestCart, captureCartShareSource, rememberOwnCartShare } from './cart-share';
import { readFirstTouchCookie } from './entry-source';
import { addGuestLine, clearGuestCart, readGuestCart } from './guest-cart/store';
import { readSellerLink } from './seller-link';

const track = vi.hoisted(() => vi.fn());
vi.mock('./analytics', () => ({ trackWebEvent: track }));

const item = (id: string, over: Partial<CartShareLineDTO> = {}): CartShareLineDTO => ({
  variationId: id,
  slug: `mon-${id}`,
  productName: `Món ${id}`,
  variationName: 'Chai',
  thumbnail: null,
  quantity: 3,
  available: 3,
  price: 1000,
  listPrice: 1000,
  status: 'OK',
  ...over,
});
const cart = () => Object.fromEntries(readGuestCart().map((l) => [l.variationId, l.quantity]));

beforeEach(() => {
  localStorage.clear();
  clearGuestCart();
  document.cookie = 'tubu_ft=; path=/; max-age=0';
  track.mockClear();
});

describe('giỏ được gửi: phân loại đặt bằng tên món', () => {
  it('lời báo món không vào được chỉ nêu tên một lần', () => {
    for (let i = 0; i < 30; i++) addGuestLine({ variationId: `x${i}`, slug: `x-${i}`, quantity: 1 });
    expect(addSharedToGuestCart([item('a', { productName: 'Hoa ly trắng', variationName: 'Hoa ly trắng' })])).toEqual({
      kind: 'added',
      note: { skipped: [{ name: 'Hoa ly trắng', reason: 'NOT_ADDED' }] },
    });
  });
});

describe('đưa giỏ được gửi vào giỏ khách', () => {
  it('bù cho đủ số lượng, bấm lần hai không gấp đôi, bỏ món hết', () => {
    addGuestLine({ variationId: 'a', slug: 'mon-a', quantity: 1 });
    const items = [item('a'), item('b', { available: 2, status: 'LOW' }), item('c', { available: 0, status: 'OUT_OF_STOCK' })];
    expect(addSharedToGuestCart(items)).toEqual({ kind: 'added', note: null });
    expect(addSharedToGuestCart(items)).toEqual({ kind: 'added', note: null });
    expect(cart()).toEqual({ a: 3, b: 2 });
  });

  it('giỏ đang có nhiều hơn thì giữ nguyên', () => {
    addGuestLine({ variationId: 'a', slug: 'mon-a', quantity: 7 });
    expect(addSharedToGuestCart([item('a')])).toEqual({ kind: 'added', note: null });
    expect(cart()).toEqual({ a: 7 });
  });

  it('giỏ đã đủ 30 món thì món không vào được nêu tên', () => {
    for (let i = 0; i < 29; i++) addGuestLine({ variationId: `x${i}`, slug: `x-${i}`, quantity: 1 });
    expect(addSharedToGuestCart([item('a'), item('b')])).toEqual({ kind: 'added', note: { skipped: [{ name: 'Món b (Chai)', reason: 'NOT_ADDED' }] } });
  });

  it('trình duyệt không cho ghi thì báo để nơi gọi mời đăng nhập', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(addSharedToGuestCart([item('a')])).toEqual({ kind: 'storage' });
    spy.mockRestore();
  });
});

describe('nguồn "chia sẻ giỏ"', () => {
  const loc = { protocol: 'https:', host: 'tubutree.com' };

  it('mở link ghi chạm đầu và link gần nhất bằng cách đo sẵn có', () => {
    captureCartShareSource('ABCDEFGH23', loc);
    expect(readFirstTouchCookie()).toMatchObject({ source: 'chia-se-gio', campaign: 'ban-zalo-chia-se-gio' });
    expect(readSellerLink()).toBe('ban-zalo-chia-se-gio');
    expect(track).toHaveBeenCalledWith('seller_link_opened', { link: 'ban-zalo-chia-se-gio' });
  });

  it('khách đã có chạm đầu từ trước thì chạm đầu giữ nguyên, link gần nhất vẫn ghi', () => {
    document.cookie = `tubu_ft=${encodeURIComponent(JSON.stringify({ source: 'shopee', at: '2026-12-01T00:00:00.000Z' }))}; path=/`;
    captureCartShareSource('ABCDEFGH23', loc);
    expect(readFirstTouchCookie()).toMatchObject({ source: 'shopee' });
    expect(readSellerLink()).toBe('ban-zalo-chia-se-gio');
  });

  it('người gửi tự mở link của mình thì không ghi nguồn', () => {
    rememberOwnCartShare('ABCDEFGH23');
    captureCartShareSource('abcdefgh23', loc);
    expect(readFirstTouchCookie()).toBeUndefined();
    expect(readSellerLink()).toBeUndefined();
    expect(track).not.toHaveBeenCalled();
  });
});
