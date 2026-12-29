// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, mockFetch, render, type Rendered } from '@/test-utils/dom';
import BoxView, { BOX_COPY } from './box-view';

const auth = vi.hoisted(() => ({ value: { status: 'authenticated', initialized: true } as { status: string; initialized: boolean } }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => auth.value }));

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  auth.value = { status: 'authenticated', initialized: true };
});

const CONFIG = { freeshipThreshold: 1, subscribeDiscountPct: 0.1, affiliateWalletMultiplier: 1, cashbackHoldDays: 1, waste: {} };
const line = (id: string, price: number) => ({ id: `l-${id}`, variationId: `v-${id}`, productName: `Món ${id}`, variationName: '1L', slug: id, thumbnail: null, unitPrice: price, quantity: 1, stock: 9, weight: 1, total: price });
const BOX = {
  id: 'box1', status: 'ACTIVE', intervalWeeks: 4, addressId: 'a1', paymentMethod: 'WALLET', nextRunAt: '2026-12-20T00:00:00.000Z', effectiveDiscountPct: 0.1,
  cycleSubtotal: 200_000, cycleDiscount: 20_000, cycleGoods: 180_000, estimatedShippingFee: 19_000,
  items: [{ subscriptionId: 's1', variationId: 'v1', status: 'ACTIVE', pausedReason: null, quantity: 2, productName: 'Nước giặt', variationName: '2L', slug: 'ng', thumbnail: null, unitPrice: 100_000 }],
};

function setup(over: { flag?: boolean; boxes?: unknown[]; wallet?: number; cart?: unknown[] } = {}) {
  const m = mockFetch({
    '/config/public': { body: { ...CONFIG, subscriptionBoxEnabled: over.flag ?? true } },
    '/me/subscriptions/boxes/box1/skip': { body: { ok: true } },
    '/me/subscriptions/boxes': (init) => (init?.method === 'POST' ? { status: 201, body: { id: 'new' } } : { body: over.boxes ?? [] }),
    '/me/wallet': { body: { walletBalance: over.wallet ?? 1_000_000 } },
    '/me/addresses': { body: [{ id: 'a1', recipient: 'An', phone: '0901234567', street: '1 Lê Lợi', ward: 'P1', district: 'Q1', province: 'HCM', isDefault: true }] },
    '/cart': { body: { items: over.cart ?? [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 1, itemCount: 0 } },
  });
  vi.stubGlobal('fetch', m.fn);
  const r = render(<BoxView />);
  mounted.push(r);
  return { r, m };
}

describe('Hộp định kỳ: phân loại đặt bằng tên món', () => {
  it('dòng trong hộp chỉ ghi tên món một lần', async () => {
    const { r } = setup({ boxes: [{ ...BOX, items: [{ ...BOX.items[0]!, productName: 'Hoa ly trắng', variationName: 'Hoa ly trắng' }] }] });
    await flush();
    expect(r.container.querySelector('[data-box="box1"]')!.textContent!.split('Hoa ly trắng')).toHaveLength(2);
  });

  it('dòng chọn món để lập hộp cũng vậy', async () => {
    const { r } = setup({ cart: [{ ...line('a', 100_000), productName: 'Hoa ly trắng', variationName: 'Hoa ly trắng' }] });
    await flush();
    expect(r.container.textContent).toContain('Hoa ly trắng × 1');
    expect(r.container.textContent).not.toContain('Hoa ly trắng · Hoa ly trắng');
  });
});

describe('Hộp định kỳ trên web', () => {
  it('chưa đăng nhập: mời đăng nhập, không gọi API hộp', async () => {
    auth.value = { status: 'unauthenticated', initialized: true };
    const { r, m } = setup();
    await flush();
    expect(r.container.textContent).toContain(BOX_COPY.login);
    expect(m.calls.some((c) => c.url.includes('/me/subscriptions/boxes'))).toBe(false);
  });

  it('cờ tắt, chưa đăng nhập: báo ngay hộp chưa mở và lối đặt từng món, không bắt đăng nhập', async () => {
    auth.value = { status: 'unauthenticated', initialized: true };
    const { r } = setup({ flag: false });
    await flush();
    expect(r.container.textContent).toContain(BOX_COPY.closed);
    expect(r.container.querySelector('a[href="/san-pham?filter=subscription"]')).not.toBeNull();
  });

  it('cờ tắt: báo chưa mở, không gọi API hộp', async () => {
    const { r, m } = setup({ flag: false });
    await flush();
    expect(r.container.textContent).toContain(BOX_COPY.closed);
    expect(m.calls.some((c) => c.url.includes('/me/subscriptions/boxes'))).toBe(false);
  });

  it('hộp trả bằng Ví: hiện tiền kỳ tới và lần trừ Ví kế tiếp (đủ tiền)', async () => {
    const { r } = setup({ boxes: [BOX], wallet: 500_000 });
    await flush();
    const card = r.container.querySelector('[data-box="box1"]')!;
    expect(card.textContent).toContain('Nước giặt');
    expect(card.querySelector('[data-box-cycle]')?.textContent).toContain('Phí giao');
    expect(card.querySelector('[data-box-wallet]')?.textContent).toContain(BOX_COPY.walletEnough);
    expect(card.querySelector('[data-box-wallet]')?.textContent).toContain('199.000');
  });

  it('Ví thiếu: báo thiếu bao nhiêu và hộp sẽ tạm dừng', async () => {
    const { r } = setup({ boxes: [BOX], wallet: 100_000 });
    await flush();
    const w = r.container.querySelector('[data-box-wallet]')!;
    expect(w.textContent).toContain(BOX_COPY.walletShort);
    expect(w.textContent).toContain('99.000');
  });

  it('Bỏ kỳ này gửi đúng nextRunAt đang hiện', async () => {
    const { r, m } = setup({ boxes: [BOX] });
    await flush();
    click(byText(r.container, 'button', BOX_COPY.skip));
    await flush();
    const call = m.calls.find((c) => c.url.includes('/box1/skip'));
    expect(JSON.parse(String(call?.init?.body))).toEqual({ expectedNextRunAt: BOX.nextRunAt });
  });

  it('tạo hộp: cần chọn ít nhất 2 món; chọn đủ thì gửi đúng món, chu kỳ, địa chỉ, cách trả', async () => {
    const { r, m } = setup({ cart: [line('a', 100_000), line('b', 50_000), line('c', 30_000)] });
    await flush();
    const submit = byText(r.container, 'button', BOX_COPY.submit) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    const boxes = Array.from(r.container.querySelectorAll<HTMLInputElement>('[data-box-form] input[type=checkbox]'));
    click(boxes[0]!);
    expect((byText(r.container, 'button', BOX_COPY.submit) as HTMLButtonElement).disabled).toBe(true);
    click(boxes[1]!);
    await flush();
    expect(r.container.querySelector('[data-box-estimate]')?.textContent).toContain('135.000');
    click(byText(r.container, 'button', '6 tuần'));
    click(byText(r.container, 'button', BOX_COPY.submit));
    await flush();
    const post = m.calls.find((c) => c.url.includes('/me/subscriptions/boxes') && c.init?.method === 'POST');
    expect(JSON.parse(String(post?.init?.body))).toMatchObject({
      items: [{ variationId: 'v-a', quantity: 1 }, { variationId: 'v-b', quantity: 1 }],
      intervalWeeks: 6,
      addressId: 'a1',
      paymentMethod: 'WALLET',
    });
    expect(r.container.textContent).toContain(BOX_COPY.created);
  });

  it('tối đa 8 món: món thứ 9 bị khoá', async () => {
    const cart = Array.from({ length: 9 }, (_, i) => line(`m${i}`, 10_000 + i));
    const { r } = setup({ cart });
    await flush();
    const boxes = Array.from(r.container.querySelectorAll<HTMLInputElement>('[data-box-form] input[type=checkbox]'));
    for (const b of boxes.slice(0, 8)) click(b);
    await flush();
    const now = Array.from(r.container.querySelectorAll<HTMLInputElement>('[data-box-form] input[type=checkbox]'));
    expect(now[8]!.disabled).toBe(true);
  });
});
