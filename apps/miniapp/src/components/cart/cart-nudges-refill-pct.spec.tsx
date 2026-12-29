import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

// Giỏ phải nói cùng mức với trang /refill-deals: dùng app-core thật, chỉ giả nguồn dữ liệu và cờ.
const state = vi.hoisted(() => ({ compact: true }));
vi.mock('../../hooks/use-public-config', () => ({ usePublicConfig: () => ({ isLoaded: true }) }));
vi.mock('@tubutree/app-core/refill/refill-api', async (importOriginal) => ({ ...(await importOriginal<object>()), refillFirstOn: () => true, refillVariantUiOn: () => state.compact }));
vi.mock('@tubutree/app-core/refill/refill-landing', async (importOriginal) => {
  const refill = { productId: 'p-r', slug: 'refill', name: 'Refill Nước rửa chén Fuwa3e 10L', thumbnail: null, variationId: 'v-r', price: 890_000, compareAt: null, sizeLabel: '10L', inStock: true, tubu: true };
  const pairOf = (id: string, size: string, price: number) => ({ bottle: { productId: id, slug: id, name: `Nước rửa chén Fuwa3e ${size}`, thumbnail: null, price, compareAt: null, sizeLabel: size, inStock: true }, refill, savingPct: null });
  return {
    ...(await importOriginal<object>()),
    refillLandingQuery: () => ({ queryKey: ['refill-landing-pct'], queryFn: async () => ({ enabled: true, pairs: [pairOf('a', '500ml', 68_000), pairOf('b', '3,8L', 385_000)] }) }),
  };
});
vi.mock('../../lib/smart-nav', () => ({ useSmartNavigate: () => vi.fn() }));
vi.mock('../reorder/subscription-suggestion', () => ({ useSubscriptionSuggestion: () => ({ suggestion: null, discountFraction: 0 }), SubscriptionSuggestionRow: () => null, SuggestedSubscribe: () => null }));

import { CartNudges } from './cart-nudges';

describe('CartNudges (Mini): mức tiết kiệm Refill', () => {
  it.each([
    [true, 12],
    [false, 34],
  ])('hàng gọn=%s: giỏ ghi tới %i%% như trang', async (compact, pct) => {
    state.compact = compact;
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <CartNudges lines={[{ slug: 'a', variationId: 'v-a' }]} />
      </QueryClientProvider>,
    );
    expect((await screen.findByTestId('cart-refill-edu')).textContent).toContain(`tới ${pct}%`);
  });
});
