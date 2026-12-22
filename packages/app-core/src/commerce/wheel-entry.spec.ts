import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '../http';
import { wheelAttributionFrom } from './event-wheel';
import { isWheelEntrySource, wheelEntryOn, wheelEntryQuery, wheelEntryView } from './wheel-entry';

const http = (get: (path: string) => unknown) => {
  const spy = vi.fn(async (p: string) => get(p));
  return { spy, client: { get: spy } as unknown as HttpClient };
};
const gift = (over: object = {}) => ({ id: 'c1', label: 'Ly tre', status: 'AVAILABLE', expiresAt: '2027-01-01T00:00:00Z', live: true, sub: 'Còn 7 ngày', ...over });

describe('wheelEntryOn', () => {
  it('chỉ boolean true thật mới bật; thiếu (API cũ) là tắt', () => {
    for (const v of [undefined, false, 'true', 1, null]) expect(wheelEntryOn({ eventWheelEntryEnabled: v } as never)).toBe(false);
    expect(wheelEntryOn(undefined)).toBe(false);
    expect(wheelEntryOn({ eventWheelEntryEnabled: true })).toBe(true);
  });
});

describe('wheelEntryQuery', () => {
  it('đã đăng nhập: hỏi sự kiện đang mở và đếm quà còn hạn', async () => {
    const h = http((p) => (p === '/event-wheel/active' ? { slug: 'noel' } : { gifts: [gift(), gift({ id: 'c2', live: false })] }));
    expect(await wheelEntryQuery(h.client, 'u1').queryFn()).toEqual({ open: true, gifts: 1 });
    expect(h.spy.mock.calls.map((c) => c[0]).sort()).toEqual(['/event-wheel/active', '/event-wheel/gifts']);
  });

  it('khách chưa đăng nhập: không gọi đường đọc quà (cần đăng nhập)', async () => {
    const h = http(() => ({ slug: null }));
    expect(await wheelEntryQuery(h.client, null).queryFn()).toEqual({ open: false, gifts: 0 });
    expect(h.spy.mock.calls.map((c) => c[0])).toEqual(['/event-wheel/active']);
  });

  it('mỗi tài khoản một ô nhớ đệm: người đăng nhập sau không thấy quà của người trước', () => {
    const { client } = http(() => null);
    const keys = ['u1', 'u2', null].map((id) => JSON.stringify(wheelEntryQuery(client, id).queryKey));
    expect(new Set(keys).size).toBe(3);
  });

  it('một trong hai đường lỗi thì cả lượt đọc lỗi, để màn ẩn dòng', async () => {
    for (const bad of ['/event-wheel/active', '/event-wheel/gifts']) {
      const h = http((p) => {
        if (p === bad) throw new Error('500');
        return p === '/event-wheel/active' ? { slug: 'noel' } : { gifts: [gift()] };
      });
      await expect(wheelEntryQuery(h.client, 'u1').queryFn()).rejects.toThrow('500');
    }
  });
});

describe('isWheelEntrySource', () => {
  it('chỉ nhận nguồn của hai dòng trong app, không nhận nguồn của link mời', () => {
    for (const s of ['tai-khoan', 'dat-hang-xong']) expect(isWheelEntrySource(s)).toBe(true);
    for (const s of ['zalo-ads', 'share', '', null, undefined]) expect(isWheelEntrySource(s)).toBe(false);
  });
});

describe('wheelEntryView', () => {
  it('không có sự kiện mở và không còn quà, hoặc chưa có dữ liệu: không có dòng', () => {
    expect(wheelEntryView(undefined, 'account')).toBeNull();
    expect(wheelEntryView({ open: false, gifts: 0 }, 'account')).toBeNull();
  });

  it('còn quà: gọi là Quà của tôi, nói số quà; sự kiện đang mở thì nhắc thêm', () => {
    expect(wheelEntryView({ open: false, gifts: 2 }, 'account')).toMatchObject({ label: 'Quà của tôi', hint: '2 quà còn hạn' });
    expect(wheelEntryView({ open: true, gifts: 1 }, 'account')).toMatchObject({ label: 'Quà của tôi', hint: '1 quà còn hạn · Vòng quay đang mở' });
  });

  it('chỉ có sự kiện mở: gọi là Vòng quay, không nhắc quà', () => {
    expect(wheelEntryView({ open: true, gifts: 0 }, 'account')).toMatchObject({ label: 'Vòng quay quà tặng', hint: 'Đang mở' });
  });

  it('đường dẫn ghi nguồn theo màn, và trang quay đọc lại đúng nguồn đó', () => {
    for (const [surface, src] of [['account', 'tai-khoan'], ['order', 'dat-hang-xong']] as const) {
      const to = wheelEntryView({ open: true, gifts: 0 }, surface)!.to;
      expect(to).toBe(`/quay-qua?src=${src}`);
      expect(wheelAttributionFrom(new URLSearchParams(to.split('?')[1]))).toEqual({ source: src });
    }
  });
});
