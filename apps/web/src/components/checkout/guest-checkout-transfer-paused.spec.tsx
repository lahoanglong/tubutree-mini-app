// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ early: vi.fn(), config: {} as Record<string, unknown> }));
vi.mock('@/lib/meta-track', () => ({ trackMeta: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/geo-client', () => ({ getProvinces: async () => [], getCommunes: async () => [] }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({ isLoaded: true, ...m.config }) }));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }) }));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({ useGuestCartLines: () => [{ variationId: 'v1', slug: 'dau-goi', quantity: 1, addedAt: 1 }] }));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: () => ({
    rows: [{ variationId: 'v1', slug: 'dau-goi', quantity: 1, sku: 'S1', state: 'ok', productName: 'Dầu gội', variationName: 'Chai', thumbnail: null, unitPrice: 23_000, compareAt: null, isFlash: false, total: 23_000, stock: 9, maxQty: 9, tubu: true, blockedText: null }],
    subtotal: 23_000, tubuSubtotal: 23_000, hasMerchant: false, settled: true,
  }),
}));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: vi.fn(),
  guestEarlyQuote: (...a: unknown[]) => m.early(...a),
  guestPlaceOrder: vi.fn(),
}));

import { GuestCheckout } from './guest-checkout';

const PAUSED = 'Tubu đang tạm dừng nhận chuyển khoản. Bạn chọn cách trả tiền khác nhé.';
const early = (blockedPaymentMethods: Record<string, string>) => ({
  subtotal: 23_000, comboDiscount: 0, shippingFee: null, total: null, shipTo: null, shippingEstimate: 30_000, totalEstimate: 53_000, blockedPaymentMethods,
});
let mounted: Rendered[] = [];
const settle = async () => {
  await flush(4);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });
};
const mount = async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const r = render(<GuestCheckout welcomeAmount={null} />, qc);
  mounted.push(r);
  await settle();
  return { c: r.container, qc };
};
const pays = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLInputElement>('input[name="guest-pay"]'));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.config = {};
  m.early.mockReset().mockResolvedValue(early({}));
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('GuestCheckout: tạm dừng nhận chuyển khoản', () => {
  it('cờ bật: chỉ còn COD, không có chữ chuyển khoản', async () => {
    m.config = { bankTransferPaused: true };
    m.early.mockResolvedValue(early({ BANK_TRANSFER: PAUSED }));
    const { c } = await mount();
    expect(pays(c).map((x) => x.checked)).toEqual([true]);
    expect(c.textContent?.toLowerCase()).not.toContain('chuyển khoản');
  });

  it('cờ tắt: đủ hai cách trả', async () => {
    expect(pays((await mount()).c)).toHaveLength(2);
  });

  const pickBankThenBlock = async (config: Record<string, unknown>, reason: string) => {
    const { c, qc } = await mount();
    click(pays(c)[1]!);
    expect(pays(c)[1]!.checked).toBe(true);
    m.config = config;
    m.early.mockResolvedValue(early({ BANK_TRANSFER: reason }));
    await act(async () => {
      await qc.invalidateQueries();
    });
    await settle();
    return pays(c).map((x) => x.checked);
  };

  it('khách đang chọn chuyển khoản mà cờ bật: tự về COD', async () => {
    expect(await pickBankThenBlock({ bankTransferPaused: true }, PAUSED)).toEqual([true]);
  });

  it('cờ tắt, chuyển khoản bị khoá vì lý do khác: giữ lựa chọn của khách như trước', async () => {
    expect(await pickBankThenBlock({}, 'Hàng do gian hàng đối tác tự giao.')).toEqual([false, true]);
  });
});
