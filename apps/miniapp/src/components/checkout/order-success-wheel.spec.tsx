import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { OrderDTO } from '@tubutree/shared-types';
import type * as ZmpUi from 'zmp-ui';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getPublicConfig: vi.fn(), httpGet: vi.fn() }));
vi.mock('../../utils/features', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), SUBSCRIPTIONS_IN_MINIAPP: false }));
vi.mock('zmp-ui', async (importOriginal) => ({
  ...(await importOriginal<typeof ZmpUi>()),
  useNavigate: () => vi.fn(),
  useSnackbar: () => ({ openSnackbar: vi.fn(), closeSnackbar: vi.fn() }),
}));
vi.mock('../../services/shop-api', () => ({ fetchProduct: vi.fn(), getPublicConfig: mocks.getPublicConfig }));
vi.mock('../../services/core-http', () => ({ coreHttp: { get: mocks.httpGet } }));
vi.mock('../../store/storefront-context', () => ({
  useStorefrontContext: (sel: (s: { slug: null; kind: null }) => unknown) => sel({ slug: null, kind: null }),
}));
vi.mock('../newsletter-optin', () => ({ default: () => <p>nhận tin ưu đãi</p> }));

import { OrderSuccess } from './order-success';

const ORDER = {
  id: 'o1', code: 'TUBU-COD-12345', status: 'CONFIRMED', total: 249000, pointsEarned: 24, paymentMethod: 'COD', fulfiller: 'TUBU',
  items: [{ id: 'i1', variationId: 'var-1', productName: 'Nước rửa chén', productSlug: 'nrc', variationName: 'Chanh', unitPrice: 249000, quantity: 1, total: 249000, backorderedQty: 0 }],
} as unknown as OrderDTO;
const CONFIG = { freeshipThreshold: 199000, subscribeDiscountPct: 0.12, affiliateWalletMultiplier: 1.5, cashbackHoldDays: 30 };
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <OrderSuccess order={ORDER} onTrack={vi.fn()} onContinue={vi.fn()} />
    </QueryClientProvider>,
  );
const wheelCalls = () => mocks.httpGet.mock.calls.filter((c) => String(c[0]).startsWith('/event-wheel/'));

describe('OrderSuccess: lối vào vòng quay (cờ event_wheel.entry_enabled)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.httpGet.mockImplementation(async (p: string) => (p === '/event-wheel/active' ? { slug: 'noel' } : { gifts: [] }));
  });

  it('cờ tắt: không dòng nào và không gọi API vòng quay', async () => {
    mocks.getPublicConfig.mockResolvedValue({ ...CONFIG, eventWheelEnabled: true });
    show();
    await screen.findByText('nhận tin ưu đãi');
    await waitFor(() => expect(mocks.getPublicConfig).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText('Vòng quay quà tặng')).toBeNull();
    expect(wheelCalls()).toEqual([]);
  });

  it('cờ bật, sự kiện mở: đúng một dòng, đứng cuối màn nên hiện muộn không đẩy nút hay gợi ý nào', async () => {
    mocks.getPublicConfig.mockResolvedValue({ ...CONFIG, eventWheelEntryEnabled: true });
    show();
    const row = await screen.findByText('Vòng quay quà tặng');
    const last = await screen.findByText('nhận tin ưu đãi');
    expect(last.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText('Vòng quay quà tặng')).toHaveLength(1);
  });
});
