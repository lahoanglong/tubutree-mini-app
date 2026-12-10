import { describe, expect, it } from 'vitest';
import { fakeHttp } from './fake-http';
import { fetchInternalPreviewProducts, fetchInternalPreviewStatus } from './zone-preview';

describe('zone-preview — hợp đồng gọi API', () => {
  it('đọc quyền và hàng của khu, đi đường có đăng nhập (không anonymous)', async () => {
    const { http, calls } = fakeHttp();
    await fetchInternalPreviewStatus(http);
    await fetchInternalPreviewProducts(http, 'flower', 2);
    expect(calls).toEqual([
      { method: 'get', path: '/zones/internal-preview' },
      { method: 'get', path: '/zones/internal-preview/flower/products', opts: { query: { page: 2, limit: 24 } } },
    ]);
    expect(calls.some((c) => c.opts?.anonymous)).toBe(false);
  });
});
