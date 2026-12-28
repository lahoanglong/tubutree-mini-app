import { describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '../http';
import { perLitreNote, refillShelfItems, refillShelfQuery } from './refill-shelf';

const card = (id: number, inStock = true) => ({ id: `p${id}`, slug: `refill-${id}`, name: `Refill ${id} 10L`, inStock }) as never;
const http = (get: ReturnType<typeof vi.fn>) => ({ get }) as unknown as HttpClient;

describe('kệ can 10L và Refill', () => {
  it('dưới 4 món còn hàng thì ẩn cả kệ, đủ 4 thì vẽ tối đa 6 và giữ thứ tự máy chủ', () => {
    expect(refillShelfItems([card(1), card(2), card(3), card(4, false), card(5, false)])).toEqual([]);
    expect(refillShelfItems([card(1), card(2), card(3), card(4)])).toHaveLength(4);
    expect(refillShelfItems(Array.from({ length: 11 }, (_, i) => card(i))).map((p) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
    expect(refillShelfItems(undefined)).toEqual([]);
  });

  it('giá mỗi lít đọc lượng từ tên; không đọc chắc được thì không ghi', () => {
    expect(perLitreNote('Refill nước giặt Bạc hà Fuwa3e 10L', 990000)).toBe('≈ 99.000đ / lít');
    expect(perLitreNote('Refill Nước rửa tay dạng Bọt Fuwa3e 10L', 1385000)).toBe('≈ 138.500đ / lít');
    expect(perLitreNote('Refill Nước rửa chén Fuwa3e 3,8L', 380000)).toBe('≈ 100.000đ / lít');
    expect(perLitreNote('Refill combo 2 chai', 100000)).toBeUndefined();
    expect(perLitreNote('Refill bột giặt 5kg', 100000)).toBeUndefined();
    expect(perLitreNote('Refill 10L', 0)).toBeUndefined();
  });

  it('API cũ chưa có đường này (404) thì kệ rỗng, lỗi khác thì ném để thử lại', async () => {
    const old = vi.fn().mockRejectedValue(Object.assign(new Error('404'), { status: 404 }));
    await expect(refillShelfQuery(http(old)).queryFn()).resolves.toEqual([]);
    const down = vi.fn().mockRejectedValue(Object.assign(new Error('500'), { status: 500 }));
    await expect(refillShelfQuery(http(down)).queryFn()).rejects.toThrow('500');
    const ok = vi.fn().mockResolvedValue({ items: [card(1)] });
    await expect(refillShelfQuery(http(ok)).queryFn()).resolves.toHaveLength(1);
    expect(ok).toHaveBeenCalledWith('/products/refill-shelf');
  });
});
