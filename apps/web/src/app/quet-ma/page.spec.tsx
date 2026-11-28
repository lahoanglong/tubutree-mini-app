import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const mocks = vi.hoisted(() => ({ get: vi.fn(), revalidate: undefined as number | undefined }));
vi.mock('@/lib/core-http-server', () => ({
  createServerHttp: (init?: { revalidate?: number }) => {
    mocks.revalidate = init?.revalidate;
    return { get: mocks.get };
  },
}));

import ScanPage from './page';

/** /quet-ma dựng sẵn cấu hình công khai ở máy chủ để HTML đầu có hướng dẫn quét (hoặc dòng "sắp mở"), không chờ trình duyệt gọi /config/public. */
describe('/quet-ma: cấu hình công khai dựng sẵn', () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.revalidate = undefined;
  });

  it('đưa /config/public của máy chủ cho ScanView, cùng hạn làm mới 1 giờ với chân trang', async () => {
    const cfg = { freeshipThreshold: 199_000, loyalty: { marketplaceClaimEnabled: true, marketplaceEarnPct: 1 } };
    mocks.get.mockResolvedValue(cfg);
    const el = (await ScanPage()) as ReactElement<{ initialConfig?: unknown }>;
    expect(mocks.get).toHaveBeenCalledWith('/config/public');
    expect(mocks.revalidate).toBe(3600);
    expect(el.props.initialConfig).toEqual(cfg);
  });

  it('API lỗi: trang vẫn dựng, ScanView tự tải cấu hình như trước', async () => {
    mocks.get.mockRejectedValue(new Error('down'));
    const el = (await ScanPage()) as ReactElement<{ initialConfig?: unknown }>;
    expect(el.props.initialConfig).toBeUndefined();
  });
});
