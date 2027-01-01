// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { publicConfigQuery, supportContactQuery } from '@tubutree/app-core/queries/config';
import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUY_ELSEWHERE_CTA } from '@tubutree/app-core/commerce/ordering-pause';
import { RefillChipBuy } from '@/components/refill/refill-chip-buy';
import { RefillSwapLink } from '@/components/refill/refill-swap-link';
import { coreHttp } from '@/lib/core-http';
import { mount } from '@/components/mini/harness';
import { click } from '@/test-utils/dom';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => 'guest' }));
vi.mock('@/components/refill/use-refill-offer-add', () => ({ useRefillOfferAdd: () => ({ busyVariationId: null, feedback: null, add: () => {} }) }));

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.innerHTML = '';
});

function renderWith(paused: boolean, node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(publicConfigQuery(coreHttp).queryKey, (paused ? { orderingPaused: true, tubuZaloPhone: '0984606774' } : {}) as never);
  client.setQueryData(supportContactQuery(coreHttp).queryKey, { hotline: '0984 606 774' } as never);
  const view = mount(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  unmount = view.unmount;
  return view.container;
}

const swap = <RefillSwapLink view={{ label: 'Đổi sang Refill', refill: { productId: 'p' } } as never} onPress={() => {}} />;

describe('khoá tạm ngưng đặt hàng: các chỗ mời mua phụ', () => {
  it('liên kết đổi sang Refill: tắt thì có, bật thì ẩn', () => {
    expect(renderWith(false, swap).querySelector('[data-testid="refill-swap-link"]')).not.toBeNull();
    unmount?.();
    expect(renderWith(true, swap).querySelector('[data-testid="refill-swap-link"]')).toBeNull();
  });

  it('nút mua gói Refill thành Chọn nơi mua, ngăn vẫn có đường Zalo', async () => {
    const box = renderWith(
      true,
      <RefillChipBuy chip={{ variationId: 'v', view: { productId: 'goi' } } as never} productId="p" testId="chip" className="" label="Mua" busyLabel="…" />,
    );
    expect(box.querySelector('[data-testid="chip"]')).toBeNull();
    const consult = [...box.querySelectorAll('button')].find((b) => b.textContent?.includes(BUY_ELSEWHERE_CTA));
    expect(consult).toBeTruthy();
    await act(async () => click(consult!));
    expect(document.querySelector('a[href^="https://zalo.me/"]')).not.toBeNull();
  });
});
