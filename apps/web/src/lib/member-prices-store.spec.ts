import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/client-api', async (orig) => ({ ...(await orig<typeof import('@/lib/client-api')>()), apiFetch }));

import { ApiError } from '@/lib/client-api';
import { peekPrice, peekPrices, storeRequest as request, storeReset } from './member-prices-store';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-13T03:00:00Z'));
  apiFetch.mockReset();
  storeReset(null);
});
afterEach(() => vi.useRealTimers());

const voucher = (endAt = '2026-12-31T00:00:00Z') => ({ code: 'TV10', title: null, endAt, discount: 10_000, perOrder: false });
const item = (id: string, price: number, retailPrice: number, endAt?: string) => ({ productId: id, variationId: `v-${id}`, price, retailPrice, voucher: voucher(endAt) });
const flushBatch = async () => {
  await vi.advanceTimersByTimeAsync(40);
};

describe('kho giá thành viên', () => {
  it('chỉ nhận giá thật sự rẻ hơn giá lẻ (0 < giá < giá lẻ); giá bằng hoặc cao hơn không hiện', async () => {
    apiFetch.mockResolvedValue({ eligible: true, label: 'MEMBER', items: [item('p1', 90_000, 100_000), item('p2', 100_000, 100_000), item('p3', 120_000, 100_000), item('p4', 0, 100_000)] });
    ['p1', 'p2', 'p3', 'p4'].forEach((id) => request('u1', id));
    await flushBatch();
    expect(peekPrice('u1', 'p1')).toMatchObject({ price: 90_000, retailPrice: 100_000, label: 'MEMBER' });
    expect(peekPrice('u1', 'p2')).toBeNull();
    expect(peekPrice('u1', 'p3')).toBeNull();
    expect(peekPrice('u1', 'p4')).toBeNull();
  });
  it('gom nhiều sản phẩm vào MỘT lần gọi', async () => {
    apiFetch.mockResolvedValue({ eligible: true, items: [item('a', 10, 20), item('b', 10, 20)] });
    request('u1', 'a');
    request('u1', 'b');
    await flushBatch();
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(apiFetch.mock.calls[0]![1].body.productIds.sort()).toEqual(['a', 'b']);
    expect([...peekPrices('u1', ['a', 'b']).keys()].sort()).toEqual(['a', 'b']);
  });
  it('id lạ (khung chờ dùng slug có dấu/khoảng trắng) không bao giờ gửi', async () => {
    request('u1', 'có dấu cách');
    request('u1', '');
    await flushBatch();
    expect(apiFetch).not.toHaveBeenCalled();
  });
  it('voucher quá hạn thì giá không còn hiện, dù mục còn mới', async () => {
    apiFetch.mockResolvedValue({ eligible: true, items: [item('a', 10, 20, '2026-12-13T03:10:00Z')] });
    request('u1', 'a');
    await flushBatch();
    expect(peekPrice('u1', 'a')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    expect(peekPrice('u1', 'a')).toBeNull();
  });
  it('chưa đủ điều kiện (eligible false): nhớ "không có" 5 phút, không hỏi lại sản phẩm khác', async () => {
    apiFetch.mockResolvedValue({ eligible: false, items: [] });
    request('u1', 'a');
    await flushBatch();
    request('u1', 'b');
    await flushBatch();
    expect(apiFetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000);
    request('u1', 'b');
    await flushBatch();
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });
  it('cờ tắt (404) hay không có quyền (401/403): ngừng hỏi, không hiện giá', async () => {
    apiFetch.mockRejectedValue(new ApiError('Not Found', 404));
    request('u1', 'a');
    await flushBatch();
    request('u1', 'b');
    await flushBatch();
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(peekPrice('u1', 'a')).toBeNull();
  });
  it('đổi người dùng thì bỏ sạch giá của người trước: không lộ giá thành viên sang tài khoản khác', async () => {
    apiFetch.mockResolvedValue({ eligible: true, items: [item('a', 10, 20)] });
    request('u1', 'a');
    await flushBatch();
    expect(peekPrice('u1', 'a')).not.toBeNull();
    expect(peekPrice('u2', 'a')).toBeNull();
    request('u2', 'a');
    expect(peekPrice('u1', 'a')).toBeNull();
  });
});
