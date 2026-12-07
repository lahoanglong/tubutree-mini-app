// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ guestCartQuote: vi.fn() }));
vi.mock('@/lib/guest-checkout/api', () => ({ guestCartQuote: mocks.guestCartQuote }));

import type { GuestCartQuote, GuestLineInput } from '@/lib/guest-checkout/api';
import { GUEST_CART_QUOTE_DEBOUNCE_MS, GUEST_CART_QUOTE_KEY, useGuestCartQuote, type GuestCartQuoteState } from './use-guest-cart-quote';

/**
 * P-T-TG-WEB-GUEST-CART: báo giá giỏ khách (use-guest-cart-quote.ts chưa có spec). Số tiền máy chủ tính chỉ hiện khi đúng các dòng hiện tại, hỏng thì giỏ giữ
 * cách tính trên máy; bấm +/- liên tục chỉ gửi một lần. Fixture tự dựng.
 */
const L = (variationId: string, quantity: number): GuestLineInput => ({ variationId, quantity });
const Q = (over: Partial<GuestCartQuote> = {}): GuestCartQuote => ({ subtotal: 200000, comboDiscount: 10000, shippingFee: 0, total: 190000, shipTo: { ward: 'Cầu Giấy', province: 'Hà Nội' }, ...over });

let latest: GuestCartQuoteState | null = null;
let mounted: Rendered | null = null;
let qc: QueryClient;

function Probe({ lines, enabled }: { lines: readonly GuestLineInput[]; enabled: boolean }) {
  latest = useGuestCartQuote(lines, enabled);
  return null;
}
const mount = (lines: readonly GuestLineInput[], enabled = true) => {
  mounted = render(<Probe lines={lines} enabled={enabled} />, qc);
};
const rerender = (lines: readonly GuestLineInput[], enabled = true) => {
  act(() => mounted!.root.render(<Wrap lines={lines} enabled={enabled} />));
};
import { QueryClientProvider } from '@tanstack/react-query';
function Wrap({ lines, enabled }: { lines: readonly GuestLineInput[]; enabled: boolean }) {
  return <QueryClientProvider client={qc}><Probe lines={lines} enabled={enabled} /></QueryClientProvider>;
}
const sleep = (ms: number) => act(async () => { await new Promise<void>((r) => setTimeout(r, ms)); });
/** Chờ điều kiện đúng (hẹn giờ thật: react-query dùng setTimeout nội bộ nên không dùng hẹn giờ giả). */
const until = async (cond: () => boolean, max = 4000) => {
  const start = Date.now();
  while (!cond() && Date.now() - start < max) await sleep(25);
  if (!cond()) throw new Error('điều kiện không đúng trong hạn chờ');
};

beforeEach(() => {
  latest = null;
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mocks.guestCartQuote.mockReset().mockResolvedValue(Q());
});
afterEach(() => { mounted?.unmount(); mounted = null; });

describe('useGuestCartQuote', () => {
  it('hằng số: nhịp chờ 600 ms và khoá đệm riêng của giỏ', () => {
    expect(GUEST_CART_QUOTE_DEBOUNCE_MS).toBe(600);
    expect(GUEST_CART_QUOTE_KEY).toEqual(['guest-cart-quote']);
  });

  it('tắt cờ hoặc giỏ rỗng: không hỏi máy chủ, quote null, shipTo chưa biết', async () => {
    mount([L('v1', 1)], false);
    await sleep(900);
    expect(mocks.guestCartQuote).not.toHaveBeenCalled();
    expect(latest).toEqual({ quote: null, shipTo: undefined });
    mounted!.unmount();
    mount([], true);
    await sleep(900);
    expect(mocks.guestCartQuote).not.toHaveBeenCalled();
    expect(latest!.quote).toBeNull();
  });

  it('chưa hết nhịp chờ thì chưa hỏi (quote null); hết nhịp: gửi đúng các dòng và trả số máy chủ', async () => {
    mount([L('v1', 2), L('v2', 1)]);
    await sleep(300);
    expect(mocks.guestCartQuote).not.toHaveBeenCalled();
    expect(latest!.quote).toBeNull();
    await until(() => latest!.quote !== null);
    expect(mocks.guestCartQuote).toHaveBeenCalledTimes(1);
    expect(mocks.guestCartQuote).toHaveBeenCalledWith([L('v1', 2), L('v2', 1)]);
    expect(latest!.quote).toEqual(Q());
  });

  it('bấm +/- liên tục: chỉ gửi MỘT lần với số lượng cuối; trong lúc giỏ mới chưa xong không hiện số của giỏ cũ', async () => {
    mount([L('v1', 1)]);
    await until(() => latest!.quote !== null);
    mocks.guestCartQuote.mockClear().mockResolvedValue(Q({ subtotal: 600000, total: 590000 }));
    rerender([L('v1', 2)]);
    await sleep(250);
    rerender([L('v1', 3)]);
    expect(latest!.quote).toBeNull();
    await sleep(250);
    expect(mocks.guestCartQuote).not.toHaveBeenCalled();
    await until(() => latest!.quote !== null);
    expect(mocks.guestCartQuote).toHaveBeenCalledTimes(1);
    expect(mocks.guestCartQuote).toHaveBeenCalledWith([L('v1', 3)]);
    expect(latest!.quote).toMatchObject({ subtotal: 600000 });
  });

  it('máy chủ trả số hỏng (NaN, âm, vô cực): quote null để giỏ tự tính', async () => {
    for (const bad of [Q({ subtotal: Number.NaN }), Q({ comboDiscount: -1 }), Q({ subtotal: -5 }), Q({ shippingFee: Number.POSITIVE_INFINITY }), Q({ total: Number.NaN })]) {
      qc.clear();
      mocks.guestCartQuote.mockClear().mockResolvedValue(bad);
      mount([L('v1', 1)]);
      await until(() => mocks.guestCartQuote.mock.calls.length > 0);
      await sleep(100);
      expect([JSON.stringify(bad), latest!.quote]).toEqual([JSON.stringify(bad), null]);
      mounted!.unmount();
    }
  });

  it('shippingFee và total null là hợp lệ (chưa có địa chỉ): vẫn hiện quote', async () => {
    mocks.guestCartQuote.mockResolvedValue(Q({ shippingFee: null, total: null }));
    mount([L('v1', 1)]);
    await until(() => latest!.quote !== null);
    expect(latest!.quote).toMatchObject({ shippingFee: null, total: null });
  });

  it('lỗi mạng: quote null, không thử lại, shipTo chuyển null (mời chọn địa chỉ)', async () => {
    mocks.guestCartQuote.mockRejectedValue(new Error('network'));
    mount([L('v1', 1)]);
    await until(() => latest!.shipTo === null);
    expect(mocks.guestCartQuote).toHaveBeenCalledTimes(1);
    expect(latest).toEqual({ quote: null, shipTo: null });
  });

  it('shipTo: lấy từ báo giá xong; giữ qua lần đổi số lượng (không nháy về chờ)', async () => {
    mount([L('v1', 1)]);
    await until(() => latest!.quote !== null && latest!.shipTo !== undefined);
    expect(latest!.shipTo).toEqual({ ward: 'Cầu Giấy', province: 'Hà Nội' });
    rerender([L('v1', 2)]);
    expect(latest!.quote).toBeNull();
    expect(latest!.shipTo).toEqual({ ward: 'Cầu Giấy', province: 'Hà Nội' });
  });

  it('báo giá không kèm shipTo (API cũ): shipTo null', async () => {
    mocks.guestCartQuote.mockResolvedValue(Q({ shipTo: undefined }));
    mount([L('v9', 1)]);
    await until(() => latest!.quote !== null);
    await until(() => latest!.shipTo === null);
    expect(latest!.shipTo).toBeNull();
  });

  it('giỏ trống lại thì quote null (không giữ số cũ)', async () => {
    mount([L('v1', 1)]);
    await until(() => latest!.quote !== null);
    rerender([]);
    expect(latest!.quote).toBeNull();
  });
});
