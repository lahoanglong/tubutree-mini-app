import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ config: vi.fn(), share: vi.fn() }));
vi.mock('react', async (orig) => ({ ...(await orig<object>()), cache: (fn: unknown) => fn }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@tubutree/app-core/api/config', () => ({ getPublicConfig: mocks.config }));
vi.mock('@tubutree/app-core/api/cart-share', () => ({ getCartShare: mocks.share }));
vi.mock('@/lib/core-http-server', () => ({ ApiNotFoundError: class extends Error {}, createServerHttp: () => ({}) }));

import { loadSharedCart } from './load';

const CODE = 'ABCDEFGH23';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.mockResolvedValue({ cartShareEnabled: true });
  mocks.share.mockResolvedValue({ code: CODE, items: [] });
});

describe('loadSharedCart', () => {
  it('không đọc được cấu hình thì ném lỗi ra trang lỗi, không biến link còn sống thành 404', async () => {
    mocks.config.mockRejectedValue(new Error('API 503'));
    await expect(loadSharedCart(CODE)).rejects.toThrow('API 503');
  });

  it('cờ tắt vẫn là off', async () => {
    mocks.config.mockResolvedValue({ cartShareEnabled: false });
    await expect(loadSharedCart(CODE)).resolves.toEqual({ state: 'off' });
  });
});
