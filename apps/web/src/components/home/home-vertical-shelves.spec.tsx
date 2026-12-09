// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { newTestClient } from '@/test-utils/render-hook';

const mocks = vi.hoisted(() => ({ get: vi.fn(), cfg: {} as Record<string, unknown> }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: vi.fn(), delete: vi.fn() } }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ ...mocks.cfg, isLoaded: true, isPending: false }) }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest', useAuthRestoring: () => false }));
vi.mock('@/lib/use-flash-sales', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/use-flash-sales')>()), useActiveFlashSales: () => [] }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { HomeVerticalShelves } from './home-vertical-shelves';

const card = (n: number) => ({ id: `p${n}`, slug: `sp-${n}`, brand: 'Tubu', name: `Món ${n}`, thumbnail: null, basePrice: 50000, salePrice: null, isFeatured: false, inStock: true });
const page = (n: number) => ({ data: Array.from({ length: n }, (_, i) => card(i + 1)), meta: { page: 1, limit: 8, total: n } });

let mounted: Rendered | null = null;
const mount = async () => {
  mounted = render(
    <QueryClientProvider client={newTestClient()}>
      <HomeVerticalShelves />
    </QueryClientProvider>,
  );
  await flush(10);
  return mounted.container;
};
const shelves = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-testid="home-vertical-shelf"]'));

beforeEach(() => {
  mocks.cfg = {};
  mocks.get.mockReset().mockImplementation(async (path: string) => (path === '/products' ? page(8) : []));
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('HomeVerticalShelves (kệ lướt ngang theo mảng)', () => {
  it('chỉ có kệ Enzyme khi chưa bật khu nào; kệ có tiêu đề, tối đa 8 thẻ, nút "Xem tất cả" tới đúng trang', async () => {
    const c = await mount();
    const s = shelves(c);
    expect(s).toHaveLength(1);
    expect(s[0]!.textContent).toContain('Enzyme');
    expect(s[0]!.querySelectorAll('a.tubu-tile-link').length).toBeLessThanOrEqual(8);
    expect(s[0]!.querySelectorAll('a.tubu-tile-link').length).toBeGreaterThan(0);
    expect(s[0]!.querySelector('a[href="/san-pham?q=enzyme"]')).not.toBeNull();
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: { q: 'enzyme', limit: 8 } });
  });
  it('bật khu Thực phẩm và Hoa: thêm hai kệ đúng thứ tự, mỗi kệ gọi đúng gian hàng', async () => {
    mocks.cfg = { zoneCards: [{ key: 'food', slug: 'cho-deli' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, flowerZoneEnabled: true };
    const c = await mount();
    expect(shelves(c).map((x) => x.getAttribute('data-shelf'))).toEqual(['food', 'flower', 'enzyme']);
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: { storefront: 'cho-deli', limit: 8 } });
    expect(mocks.get).toHaveBeenCalledWith('/products', { query: { storefront: 'la-vie-est-belle', limit: 8 } });
    expect(c.querySelector('a[href="/thuc-pham"]')).not.toBeNull();
    expect(c.querySelector('a[href="/hoa-tuoi"]')).not.toBeNull();
  });
  it('kệ Thực phẩm và Hoa ghi rõ luật giao hàng ở tiêu đề kệ và ở từng thẻ món; kệ Enzyme không ghi', async () => {
    mocks.cfg = { zoneCards: [{ key: 'food', slug: 'cho-deli' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, flowerZoneEnabled: true };
    const c = await mount();
    const by = (id: string) => c.querySelector(`[data-shelf="${id}"]`)!;
    expect(by('food').textContent).toContain('Chỉ giao TP.HCM · Nay đặt · Mai giao (trước 21:00)');
    expect(by('flower').textContent).toContain('Chỉ giao TP.HCM · Giao hoả tốc trong ngày (08:00–20:00)');
    expect(by('food').textContent!.split('Chỉ giao TP.HCM').length - 1).toBeGreaterThan(2);
    expect(by('enzyme').textContent).not.toContain('Chỉ giao TP.HCM');
  });
  it('kệ không có món (tải xong rỗng) hoặc lỗi: không vẽ gì cho kệ đó, không làm hỏng kệ khác', async () => {
    mocks.cfg = { zoneCards: [{ key: 'food', slug: 'cho-deli' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' } };
    mocks.get.mockImplementation(async (_p: string, o?: { query?: Record<string, unknown> }) => {
      if (o?.query?.storefront === 'cho-deli') throw new Error('x');
      return page(3);
    });
    const c = await mount();
    expect(shelves(c).map((x) => x.getAttribute('data-shelf'))).toEqual(['enzyme']);
    mounted?.unmount();
    mocks.get.mockImplementation(async () => page(0));
    const empty = await mount();
    expect(shelves(empty)).toHaveLength(0);
  });
});
