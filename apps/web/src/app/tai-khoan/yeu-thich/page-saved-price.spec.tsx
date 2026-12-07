// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

// Nhãn "Giảm X% từ khi bạn lưu" (W166), cùng luật với apps/miniapp/src/pages/wishlist-saved-price.spec.tsx.

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'authenticated' }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ retrySession: vi.fn() }) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: () => undefined }) }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/use-flash-sales', () => ({ useActiveFlashSales: () => [] }));

import WishlistPage from './page';

const row = (id: string, savedPrice: number | null | undefined, basePrice = 100000, inStock = true) => ({
  id, slug: `sp-${id}`, brand: 'Tubu', name: `SP ${id}`, thumbnail: null, basePrice, salePrice: null, isFeatured: false, inStock,
  ...(savedPrice === undefined ? {} : { savedPrice }),
});

let mounted: Rendered[] = [];
const mount = async (items: ReturnType<typeof row>[]) => {
  mocks.get.mockReset().mockImplementation(async (path: string) => {
    if (path === '/me/wishlist') return structuredClone(items);
    if (path === '/me/restock-alerts') return { enabled: false, items: [] };
    return [];
  });
  const r = render(<WishlistPage />);
  mounted.push(r);
  await flush(5);
  return r.container;
};
const count = (c: HTMLElement) => c.textContent!.split('từ khi bạn lưu').length - 1;

beforeEach(() => undefined);
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/tai-khoan/yeu-thich — nhãn giá lúc lưu', () => {
  it('giá giảm ≥ 3% so với lúc lưu: thẻ có dòng "Giảm X% từ khi bạn lưu"', async () => {
    const c = await mount([row('a', 125000)]);
    expect(c.textContent).toContain('Giảm 20% từ khi bạn lưu');
  });

  it('không nhãn: giá tăng, dòng cũ (null), cờ tắt (không có trường), hết hàng', async () => {
    const c = await mount([row('a', 80000), row('b', null), row('c', undefined), row('d', 200000, 100000, false)]);
    expect(c.querySelectorAll('a[href^="/san-pham/"]').length).toBeGreaterThanOrEqual(4);
    expect(count(c)).toBe(0);
  });
});
