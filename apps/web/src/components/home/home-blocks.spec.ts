import { describe, it, expect, vi } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';
import { ApiError, NetworkError } from '@/lib/client-api';
import { HOME_QUERY_PREFIXES, customerKind, dedupeAgainst, homeBlockOrder, homeKeptOrder, homeRenderOrder, isEndpointMissing, refreshHomeQueries } from './home-blocks';

describe('homeBlockOrder (từ thứ tự chung ở app-core, web đưa các dải bán chạy lên trước Danh mục)', () => {
  it('khách cũ: dải ngữ cảnh, bán chạy nhất, Mua lại, danh mục, lối tắt, dải Story, ô khuyến mãi, một lưới gợi ý (9 khối)', () => {
    expect(homeBlockOrder('returning')).toEqual(['search', 'context', 'bestSellers', 'purchased', 'categories', 'shortcuts', 'stories', 'promo', 'suggest']);
  });

  it('khách mới và chưa biết loại: cùng thứ tự, không có Mua lại', () => {
    expect(homeBlockOrder('new')).toEqual(['search', 'context', 'bestSellers', 'categories', 'shortcuts', 'stories', 'promo', 'suggest']);
    expect(homeBlockOrder('unknown')).toEqual(homeBlockOrder('new'));
  });

  it('Mua lại chen sau lối tắt (khách cũ nhận ra sau khung hình đầu) thì Danh mục đứng liền dưới kệ; khung chờ chung không đổi', () => {
    expect(homeKeptOrder('returning')).toEqual(['search', 'context', 'bestSellers', 'categories', 'shortcuts', 'stories', 'purchased', 'promo', 'suggest']);
    expect(homeRenderOrder('unknown', true)).toEqual(['search', 'context', 'settling']);
  });

  it('customerKind: ≥1 SP đã nhận → khách cũ; 0 / chưa biết (đang tải, 404 API cũ) → khách mới', () => {
    expect(customerKind(1)).toBe('returning');
    expect(customerKind(10)).toBe('returning');
    expect(customerKind(0)).toBe('new');
    expect(customerKind(undefined)).toBe('new');
  });
});

describe('refreshHomeQueries (A2-33: kéo để làm mới phải làm mới ĐỦ)', () => {
  it('invalidate mọi tiền tố query của Trang chủ, gồm for-you, flash, giỏ, Mua lại', async () => {
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    await refreshHomeQueries({ invalidateQueries } as unknown as QueryClient);
    expect(invalidateQueries.mock.calls.map(([f]) => f.queryKey[0])).toEqual([...HOME_QUERY_PREFIXES]);
    expect(HOME_QUERY_PREFIXES).toEqual(expect.arrayContaining(['campaigns', 'products', 'for-you', 'flash-sales', 'cart', 'purchased-items', 'orders', 'subscriptions', 'categories', 'loyalty', 'coupons', 'bundles']));
  });
});

describe('refreshHomeQueries: banner chiến dịch', () => {
  it("làm mới cả khoá ['campaigns', ...] để Thử lại trên lỗi trang tải lại banner", async () => {
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    await refreshHomeQueries({ invalidateQueries } as unknown as QueryClient);
    expect(invalidateQueries.mock.calls).toContainEqual([{ queryKey: ['campaigns'] }]);
  });
});

describe('dedupeAgainst', () => {
  it('bỏ SP đã hiện ở khối trước (A2-32: "Tubu chọn" trùng "Dành cho bạn")', () => {
    expect(dedupeAgainst([{ id: 'a' }, { id: 'b' }], new Set(['a']))).toEqual([{ id: 'b' }]);
  });

  it('giữ nguyên thứ tự và không đổi mảng đầu vào', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(dedupeAgainst(items, new Set(['b'])).map((p) => p.id)).toEqual(['a', 'c']);
    expect(items).toHaveLength(3);
    expect(dedupeAgainst(items, new Set())).toEqual(items);
  });
});

describe('isEndpointMissing', () => {
  it('chỉ 404 từ API là "API cũ chưa có endpoint"; lỗi khác (5xx, mạng, lỗi lạ) vẫn là lỗi thật', () => {
    expect(isEndpointMissing(new ApiError('Không tìm thấy', 404))).toBe(true);
    expect(isEndpointMissing(new ApiError('Lỗi máy chủ', 500))).toBe(false);
    expect(isEndpointMissing(new NetworkError(false))).toBe(false);
    expect(isEndpointMissing(new Error('boom'))).toBe(false);
    expect(isEndpointMissing(undefined)).toBe(false);
  });
});
