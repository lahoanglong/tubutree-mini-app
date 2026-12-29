// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

// Giỏ phải nói cùng mức với trang /tiet-kiem-refill: dùng app-core thật, chỉ giả nguồn dữ liệu và cờ.
const state = vi.hoisted(() => ({ compact: true }));
vi.mock('@/lib/use-public-config', async (importOriginal) => ({ ...(await importOriginal<object>()), usePublicConfig: () => ({ isLoaded: true }) }));
vi.mock('@tubutree/app-core/refill/refill-api', async (importOriginal) => ({ ...(await importOriginal<object>()), refillFirstOn: () => true, refillVariantUiOn: () => state.compact }));
vi.mock('@tubutree/app-core/refill/refill-landing', async (importOriginal) => {
  const refill = { productId: 'p-r', slug: 'refill', name: 'Refill Nước rửa chén Fuwa3e 10L', thumbnail: null, variationId: 'v-r', price: 890_000, compareAt: null, sizeLabel: '10L', inStock: true, tubu: true };
  const pairOf = (id: string, size: string, price: number) => ({ bottle: { productId: id, slug: id, name: `Nước rửa chén Fuwa3e ${size}`, thumbnail: null, price, compareAt: null, sizeLabel: size, inStock: true }, refill, savingPct: null });
  return {
    ...(await importOriginal<object>()),
    refillLandingQuery: () => ({ queryKey: ['refill-landing-pct'], queryFn: async () => ({ enabled: true, pairs: [pairOf('a', '500ml', 68_000), pairOf('b', '3,8L', 385_000)] }) }),
  };
});
vi.mock('@/components/reorder/subscription-suggestion', () => ({ useSubscriptionSuggestion: () => ({ suggestion: null, discountFraction: 0 }), SubscriptionSuggestionRow: () => null, SuggestedSubscribe: () => null }));

import { CartNudges } from './cart-nudges';

let mounted: Rendered | null = null;
afterEach(() => mounted?.unmount());

describe('CartNudges (web): mức tiết kiệm Refill', () => {
  it.each([
    [true, 12],
    [false, 34],
  ])('hàng gọn=%s: giỏ ghi tới %i%% như trang', async (compact, pct) => {
    state.compact = compact;
    mounted = render(<CartNudges lines={[{ slug: 'a', variationId: 'v-a' }]} />);
    await flush(6);
    expect(mounted.container.querySelector('[data-testid="cart-refill-edu"]')?.textContent).toContain(`tới ${pct}%`);
  });
});
