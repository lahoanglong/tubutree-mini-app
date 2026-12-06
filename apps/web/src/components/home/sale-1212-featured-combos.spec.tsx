// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import type { Sale1212View } from '@tubutree/app-core/sale-1212-view';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get } }));
vi.mock('./home-combos', () => ({
  HomeCombos: ({ views }: { views: { total: number; comboTotal: number }[] }) => <section aria-label="Kệ combo" data-saving={views.map((v) => v.total - v.comboTotal).join()} />,
}));

import { Sale1212Block } from './sale-1212-strip';

const ENDS = () => new Date(Date.now() + 3 * 86_400_000).toISOString();
const view: Sale1212View = { endsAtMs: Date.now() + 3 * 86_400_000, coupon: null };
const product = (id: string) => ({ id, slug: `sp-${id}`, name: id, brand: 'B', thumbnail: null, basePrice: 500_000, salePrice: null, isFeatured: false, inStock: true, repVariationId: `v-${id}` });
const line = (id: string) => ({ productId: id, variationId: `v-${id}`, maxQty: 1, addonPrice: null, inStock: true, product: product(id) });
const trio = (id: string, saving?: number) => ({ id, kind: 'BUNDLE_PCT', title: id, pct: 10, endAt: ENDS(), anchorProductId: null, items: ['a', 'b', 'c'].map((k) => line(`${id}${k}`)), saving });

let mounted: Rendered | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('Sale1212Block (web): combo nổi bật dưới dải 12.12', () => {
  it('ghi đúng số giỏ trừ của máy chủ (trần bộ nhân viên), không phải phép % ở máy khách; combo cũ không có saving giữ phép %', async () => {
    mocks.get.mockReset().mockResolvedValue([trio('x', 100_000), trio('y')]);
    mounted = render(<Sale1212Block view={view} combosShownAbove={false} />);
    await flush(6);
    expect(mounted.container.querySelector('[aria-label="Kệ combo"]')!.getAttribute('data-saving')).toBe('100000,150000');
  });
});
