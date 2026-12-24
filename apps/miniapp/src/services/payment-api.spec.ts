import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('./api', () => ({ api: { get: mocks.get, post: mocks.post } }));

import { bindZaloCheckout, createZaloCheckoutSession, getZaloCheckoutConfig, syncZaloCheckout } from './payment-api';

describe('payment-api — Checkout SDK của Zalo: đúng route, body, trả về data', () => {
  beforeEach(() => vi.clearAllMocks());

  it('getZaloCheckoutConfig', async () => {
    mocks.get.mockResolvedValue({ data: { enabled: true, methods: ['COD'] } });
    await expect(getZaloCheckoutConfig()).resolves.toEqual({ enabled: true, methods: ['COD'] });
    expect(mocks.get).toHaveBeenCalledWith('/payments/zalo-checkout/config');
  });

  it('createZaloCheckoutSession chỉ gửi mã đơn: số tiền do máy chủ chọn', async () => {
    mocks.post.mockResolvedValue({ data: { amount: 70_000, mac: 'm' } });
    await expect(createZaloCheckoutSession('TT001')).resolves.toEqual({ amount: 70_000, mac: 'm' });
    expect(mocks.post).toHaveBeenCalledWith('/payments/zalo-checkout/session', { orderCode: 'TT001' });
  });

  it('bindZaloCheckout', async () => {
    mocks.post.mockResolvedValue({ data: { bound: true } });
    await expect(bindZaloCheckout('TT001', 'Z1')).resolves.toEqual({ bound: true });
    expect(mocks.post).toHaveBeenCalledWith('/payments/zalo-checkout/bind', { orderCode: 'TT001', gatewayOrderId: 'Z1' });
  });

  it('syncZaloCheckout', async () => {
    mocks.post.mockResolvedValue({ data: { status: 'CONFIRMED' } });
    await expect(syncZaloCheckout('TT001', 'Z1')).resolves.toEqual({ status: 'CONFIRMED' });
    expect(mocks.post).toHaveBeenCalledWith('/payments/zalo-checkout/sync', { orderCode: 'TT001', gatewayOrderId: 'Z1' });
  });
});
