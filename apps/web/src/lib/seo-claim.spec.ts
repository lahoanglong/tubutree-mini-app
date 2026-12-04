import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getPublicConfig: vi.fn() }));
vi.mock('@tubutree/app-core/api/config', () => ({ getPublicConfig: mocks.getPublicConfig }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: () => ({}) }));

import { seoClaimOptions } from './seo-claim';

describe('seoClaimOptions (cờ seo.hide_genuine_claim)', () => {
  beforeEach(() => mocks.getPublicConfig.mockReset());

  it('chỉ boolean true thật mới ẩn chữ "chính hãng"', async () => {
    mocks.getPublicConfig.mockResolvedValue({ seoHideGenuineClaim: true });
    expect(await seoClaimOptions()).toEqual({ hideGenuineClaim: true });
  });

  it('cờ tắt, thiếu trường (API cũ), chuỗi "true": giữ chữ như trước', async () => {
    for (const cfg of [{ seoHideGenuineClaim: false }, {}, { seoHideGenuineClaim: 'true' }]) {
      mocks.getPublicConfig.mockResolvedValue(cfg);
      expect(await seoClaimOptions()).toEqual({ hideGenuineClaim: false });
    }
  });

  it('API lỗi: coi như tắt, không ném lỗi (trang vẫn dựng)', async () => {
    // Giả lập lời hứa bị từ chối: vitest ghi lại kết quả của mock bằng một chuỗi `then` riêng nên lời hứa từ chối thật bị tính là "unhandled"; dùng đối tượng có `catch`.
    mocks.getPublicConfig.mockImplementation(() => ({ catch: (onRejected: (e: unknown) => unknown) => Promise.resolve(onRejected(new Error('down'))) }));
    expect(await seoClaimOptions()).toEqual({ hideGenuineClaim: false });
  });
});
