// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

// Thẻ thật (ProductCard → ProductTile); chỉ thay các nguồn dữ liệu phụ cần mạng hoặc đăng nhập.
vi.mock('@/lib/use-flash-sales', () => ({ useActiveFlashSales: () => [] }));
vi.mock('@/lib/use-catalog-launch-date', () => ({ useCatalogLaunchDate: () => null }));
vi.mock('@/lib/use-free-ship-threshold', () => ({ useFreeShipThreshold: () => null }));
vi.mock('@/lib/member-prices', () => ({ MEMBER_PRICE_LABEL_TEXT: {}, useMemberPrice: () => null }));
vi.mock('@/components/catalog/wishlist-heart', () => ({ WishlistHeart: () => <i data-heart="" /> }));
vi.mock('@/components/home/home-quick-add', () => ({ HomeQuickAddProvider: ({ children }: { children: unknown }) => <>{children as never}</> }));
vi.mock('@/components/food-zone/meal-kit-section', () => ({ MealKitSection: () => null }));
vi.mock('@/components/zone/zone-search', () => ({ ZoneSearch: () => <i data-testid="zone-search" /> }));
vi.mock('@/components/zone/zone-search-results', () => ({ ZoneSearchResults: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/hoa-tuoi' }));

import { FlowerGrid } from '@/app/hoa-tuoi/flower-grid';
import { FlowerZoneSearchView } from '@/app/hoa-tuoi/flower-zone-view';
import { FlowerTop } from '@/components/flower/flower-top';
import { FoodZoneView } from '@/components/food-zone/food-zone-view';
import { ui } from '@/lib/guest-ui';

const card = (slug: string, brand: string, name: string) => ({ id: slug, slug, brand, name, thumbnail: null, basePrice: 36_000, salePrice: null, isFeatured: false, inStock: true, createdAt: new Date().toISOString() });
const FLOWER = card('lveb-rose', 'La Vie Est Belle', 'Ceryneian Stem');
const FOOD = card('cdl-ca-chua', 'Chodeli', 'Cà chua đỏ 1kg');
const ZONE = { slug: 'an-ngon', badge: 'Giao bởi Chợ Deli', cutoff: null };
const CONFIG = { flowerZoneEnabled: true } as never;

let mounted: Rendered | null = null;
const mount = (el: ReactElement) => {
  mounted?.unmount();
  mounted = render(el, new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } }));
  return mounted.container;
};
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const GRIDS: Record<string, () => ReactElement> = {
  hoa: () => <FlowerGrid products={[FLOWER]} />,
  'thực phẩm': () => <FoodZoneView zone={ZONE} products={[FOOD]} now={new Date()} />,
};

describe.each(Object.entries(GRIDS))('thẻ món khu %s là thẻ của lưới Tubu', (_name, grid) => {
  it('dùng ProductTile, có tim như lưới cửa hàng', () => {
    const c = mount(grid());
    expect(c.querySelectorAll('[data-ds="product-tile"][data-ds-variant="grid"]')).toHaveLength(1);
    expect(c.querySelector('[data-heart]')).not.toBeNull();
  });

  it('không lặp trên thẻ: đối tác, thương hiệu, "Mới", "Chỉ giao TP.HCM"', () => {
    const tile = mount(grid()).querySelector('[data-ds="product-tile"]')!;
    expect(tile).not.toBeNull();
    expect(tile.querySelector('[data-ds-part="brand"]')).toBeNull();
    expect(tile.querySelector('[data-ds-part="label"]')).toBeNull();
    expect(tile.textContent).not.toMatch(/Giao bởi|Chợ Deli|Mới|Chỉ giao/);
  });

  it('giá đi ngay sau tên: tên một dòng không để trống dòng thứ hai', () => {
    const tile = mount(grid()).querySelector('[data-ds="product-tile"]')!;
    expect(tile.querySelector<HTMLElement>('a span:last-of-type')!.style.minHeight).toBe('');
    expect(tile.querySelector<HTMLElement>('[data-ds-part="price"]')!.parentElement!.style.marginTop).toBe('');
  });
});

describe('tìm trong khu hoa (?q=)', () => {
  it('cùng đầu trang, ghi tiệm giao một lần', () => {
    const c = mount(<FlowerZoneSearchView q="hoa hồng" config={CONFIG} />);
    expect(c.querySelector('h1')!.className).toContain(ui.pageTitle);
    expect(c.textContent!.split('Giao bởi La Vie Est Belle').length - 1).toBe(1);
  });
});

describe('đầu trang hai khu', () => {
  it('h1 cùng kiểu với trang danh sách cửa hàng', () => {
    expect(mount(<FlowerTop title="Hoa & Quà tặng" count="505 thiết kế" config={CONFIG} />).querySelector('h1')!.className).toContain(ui.pageTitle);
    expect(mount(<FoodZoneView zone={ZONE} products={[]} now={new Date()} />).querySelector('h1')!.className).toContain(ui.pageTitle);
  });

  it('đối tác giao hoa nói một lần ở đầu trang', () => {
    const c = mount(<FlowerTop title="Hoa & Quà tặng" count="" config={CONFIG} />);
    expect(c.querySelector('[data-testid="zone-delivery-notes"]')!.textContent).toContain('Giao bởi La Vie Est Belle - Flower & Gift');
  });
});
