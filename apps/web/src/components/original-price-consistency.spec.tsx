// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { productCardView } from '@tubutree/app-core/commerce/product-card-view';
import { lineCompareAt } from '@tubutree/app-core/commerce/pdp-view';
import { flush, render, type Rendered } from '@/test-utils/dom';

// Một món giá gốc cao hơn giá bán phải gạch cùng một giá gốc ở thẻ, giỏ và trang sản phẩm, kể cả khách chưa đăng nhập.

const mocks = vi.hoisted(() => ({ getProductStock: vi.fn(), getActiveFlashSales: vi.fn() }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ status: 'idle', initialized: true, user: null }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getProductStock: mocks.getProductStock,
  getActiveFlashSales: mocks.getActiveFlashSales,
}));

import { AuthContext } from '@/lib/auth-context-ref';
import { guestCartView } from '@/lib/guest-cart/view';
import { variationPricing } from '@/lib/flash-price';
import { ProductTile } from './mini/product-tile';
import { PdpPrice } from './flash-price';
import { PdpSelectionProvider } from './pdp-selection';
import { VariationChip } from './variation-chip';

const V = { id: 'v1', name: '3,8L', retailPrice: 440_000, salePrice: 385_000, stock: 5 };
const PRODUCT = { id: 'p1', slug: 'nuoc-rua', name: 'Nước rửa chén', brand: 'B', thumbnail: null, images: [], basePrice: 440_000, salePrice: 385_000, variations: [V] };

let mounted: Rendered | null = null;
afterEach(() => mounted?.unmount());

async function guest(ui: React.ReactElement) {
  mocks.getProductStock.mockResolvedValue({ v1: 5 });
  mocks.getActiveFlashSales.mockResolvedValue([]);
  mounted = render(<AuthContext.Provider value={{ user: null } as never}>{ui}</AuthContext.Provider>);
  await flush();
  return mounted.container;
}
const struck = (c: HTMLElement) =>
  Array.from(c.querySelectorAll<HTMLElement>('span')).find((e) => e.style.textDecoration === 'line-through' || e.classList.contains('line-through'))?.textContent ?? null;

describe('giá gốc giống nhau ở thẻ, giỏ và trang sản phẩm (khách chưa đăng nhập)', () => {
  it('thẻ, dòng giỏ khách, dòng giỏ đã đăng nhập và trang sản phẩm cùng một giá gốc', async () => {
    const view = productCardView({ product: { ...PRODUCT, isFeatured: false, inStock: true, reviewCount: 0, ratingAvg: 0, sold: 0 }, variant: 'grid', now: 0 });
    const card = struck(await guest(<ProductTile view={view} variant="grid" href="/x" />));
    mounted!.unmount();
    const cart = guestCartView(
      [{ variationId: 'v1', slug: PRODUCT.slug, quantity: 1 } as never],
      new Map([[PRODUCT.slug, { status: 'ok', product: PRODUCT } as never]]),
      [],
    ).rows[0]!.compareAt;
    const pdp = struck(
      await guest(
        <PdpSelectionProvider initialId="v1">
          <PdpPrice product={PRODUCT} />
        </PdpSelectionProvider>,
      ),
    );
    expect(card).toBe('440.000đ');
    expect(cart).toBe(440_000);
    expect(lineCompareAt({ unitPrice: 385_000, listUnitPrice: 440_000 })).toBe(440_000);
    expect(pdp).toBe(card);
    expect(mounted!.container.querySelector('[data-testid="pdp-sale-badge"]')!.textContent).toBe('-13%');
  });

  it('chọn phân loại: chip nêu cùng mức giảm', async () => {
    const c = await guest(<VariationChip variation={V} pricing={variationPricing(V, [])} active onClick={() => {}} />);
    expect(c.textContent).toContain('13%');
  });
});
