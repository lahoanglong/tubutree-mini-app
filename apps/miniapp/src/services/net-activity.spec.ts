import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beginWork, getNetActivity, markTap, NET_BAR_DELAY_MS, NET_SLOW_MS, resetNetActivity, trackRequest } from './net-activity';

const never = () => new Promise<void>(() => undefined);
function deferred() {
  let done!: () => void;
  const promise = new Promise<void>((r) => {
    done = r;
  });
  return { promise, done };
}

describe('net-activity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetNetActivity();
  });
  afterEach(() => vi.useRealTimers());

  it('request sau cú chạm: báo bận trong 0,2 giây, xong thì tắt', async () => {
    markTap();
    const d = deferred();
    const p = trackRequest('/cart/items', undefined, () => d.promise);
    expect(getNetActivity().busy).toBe(false);
    vi.advanceTimersByTime(200);
    expect(getNetActivity()).toEqual({ busy: true, slow: false });
    d.done();
    await p;
    expect(getNetActivity().busy).toBe(false);
  });

  it('request xong nhanh: không nháy thanh', async () => {
    markTap();
    await trackRequest('/cart', undefined, async () => 1);
    vi.advanceTimersByTime(NET_BAR_DELAY_MS * 4);
    expect(getNetActivity().busy).toBe(false);
  });

  it('request nền (không ai vừa chạm) và request ghi số liệu: không báo gì', () => {
    void trackRequest('/support-chat/messages', undefined, never);
    markTap();
    for (const url of ['/events', '/content-events', '/affiliate/click', '/affiliate/touch']) void trackRequest(url, undefined, never);
    vi.advanceTimersByTime(NET_SLOW_MS * 2);
    expect(getNetActivity()).toEqual({ busy: false, slow: false });
  });

  it('chờ quá 5 giây: báo chậm; việc vốn lâu (trợ lý AI, gửi ảnh) chỉ có thanh, không đổ cho mạng', () => {
    markTap();
    void trackRequest('/ai-advisor/chat', undefined, never);
    void trackRequest('/reviews', 90_000, never);
    vi.advanceTimersByTime(NET_SLOW_MS + 10);
    expect(getNetActivity()).toEqual({ busy: true, slow: false });
    markTap();
    void trackRequest('/orders', undefined, never);
    vi.advanceTimersByTime(NET_SLOW_MS + 10);
    expect(getNetActivity()).toEqual({ busy: true, slow: true });
  });

  it('lệnh nối tiếp của cùng một cú chạm vẫn được tính dù cú chạm đã qua lâu', async () => {
    markTap();
    const first = deferred();
    const p = trackRequest('/cart', undefined, () => first.promise);
    vi.advanceTimersByTime(3_000);
    first.done();
    await p;
    void trackRequest('/cart/coupon', undefined, never);
    vi.advanceTimersByTime(200);
    expect(getNetActivity().busy).toBe(true);
  });

  it('request lỗi cũng tắt thanh, lỗi vẫn tới người gọi', async () => {
    markTap();
    const p = trackRequest('/cart', undefined, async () => {
      throw new Error('x');
    });
    await expect(p).rejects.toThrow('x');
    vi.advanceTimersByTime(200);
    expect(getNetActivity().busy).toBe(false);
  });

  it('request lỗi rồi react-query tự thử lại sau 1 giây: lần thử lại vẫn là của cú chạm', async () => {
    markTap();
    const p = trackRequest('/orders', undefined, () => new Promise((_, reject) => setTimeout(() => reject(new Error('502')), 3_000)));
    const failed = expect(p).rejects.toThrow('502');
    await vi.advanceTimersByTimeAsync(3_000);
    await failed;
    await vi.advanceTimersByTimeAsync(1_000);
    void trackRequest('/orders', undefined, never);
    vi.advanceTimersByTime(NET_SLOW_MS + 10);
    expect(getNetActivity()).toEqual({ busy: true, slow: true });
  });

  it('beginWork: gọi hàm kết thúc hai lần không làm hỏng việc khác', () => {
    const end = beginWork();
    beginWork();
    end();
    end();
    vi.advanceTimersByTime(200);
    expect(getNetActivity().busy).toBe(true);
  });
});
