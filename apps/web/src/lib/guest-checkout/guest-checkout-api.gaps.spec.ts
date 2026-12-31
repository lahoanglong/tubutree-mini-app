import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * P-T-TG-WEB-GUEST-CHECKOUT: bù khoảng trống của lib/guest-checkout (api.ts, claim.ts, server-config.ts chưa có spec): hình lời gọi tới máy chủ (đường dẫn, phương thức,
 * header thiết bị và khoá, mã đơn được mã hoá), đưa đơn về tài khoản đúng một lần, hạn chờ cấu hình ở máy chủ. Mã giả, không số điện thoại thật.
 */
const m = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  syncServerClock: vi.fn(),
  pending: false,
  device: 'w_testdevice' as string | null,
  clear: vi.fn(),
  claimReq: vi.fn(),
  queryFn: vi.fn(),
  createServerHttp: vi.fn(() => ({ kind: 'http' })),
}));

vi.mock('../client-api', () => ({ apiFetch: (...a: unknown[]) => m.apiFetch(...a) }));
vi.mock('@tubutree/app-core/server-clock', () => ({ syncServerClock: (...a: unknown[]) => m.syncServerClock(...a) }));
vi.mock('./keys', () => ({
  guestDeviceId: () => 'w_testdevice',
  guestClaimPending: () => m.pending,
  existingGuestDeviceId: () => m.device,
  clearGuestClaimPending: () => m.clear(),
}));
vi.mock('@tubutree/app-core/queries/config', () => ({ publicConfigQuery: () => ({ queryFn: () => m.queryFn() }) }));
vi.mock('@/lib/core-http-server', () => ({ createServerHttp: (...a: unknown[]) => m.createServerHttp(...(a as [])) }));

import {
  claimGuestOrdersRequest,
  guestBankQr,
  guestCartQuote,
  guestLookupOrder,
  guestPlaceOrder,
  guestQuote,
  guestReorder,
  guestSwitchToCod,
  guestTrackOrder,
} from './api';

beforeEach(() => {
  vi.clearAllMocks();
  m.apiFetch.mockResolvedValue({});
});

const ADDR = { recipient: 'An', phone: '0912000000', province: 'HN', district: '', ward: 'BD', street: '1 A', provinceCode: 'p', districtCode: '', wardCode: 'w' };

describe('api.ts: hình lời gọi', () => {
  it('báo giá: POST /checkout/guest/quote, không đăng nhập, kèm header thiết bị', async () => {
    await guestQuote({ lines: [{ variationId: 'v1', quantity: 2 }], address: ADDR });
    expect(m.apiFetch).toHaveBeenCalledWith('/checkout/guest/quote', {
      method: 'POST',
      body: { lines: [{ variationId: 'v1', quantity: 2 }], address: ADDR },
      auth: false,
      headers: { 'x-guest-device': 'w_testdevice' },
    });
  });

  it('báo giá giỏ (chưa có địa chỉ): cùng đường dẫn, chỉ gửi lines', async () => {
    await guestCartQuote([{ variationId: 'v1', quantity: 1 }]);
    expect(m.apiFetch).toHaveBeenCalledWith('/checkout/guest/quote', { method: 'POST', body: { lines: [{ variationId: 'v1', quantity: 1 }] }, auth: false, headers: { 'x-guest-device': 'w_testdevice' } });
  });

  it('đặt đơn: POST /checkout/guest/orders mang Idempotency-Key và header thiết bị, không Authorization', async () => {
    const body = { lines: [{ variationId: 'v1', quantity: 1 }], address: ADDR, paymentMethod: 'COD' as const, trackingKey: 'k'.repeat(24), fillMs: 5000 };
    await guestPlaceOrder(body, 'idem-123');
    const [path, opts] = m.apiFetch.mock.calls[0] as [string, { method: string; auth: boolean; headers: Record<string, string>; body: unknown }];
    expect(path).toBe('/checkout/guest/orders');
    expect(opts.method).toBe('POST');
    expect(opts.auth).toBe(false);
    expect(opts.headers).toEqual({ 'x-guest-device': 'w_testdevice', 'Idempotency-Key': 'idem-123' });
    expect(opts.body).toBe(body);
  });

  it('theo dõi / QR / chuyển COD / đặt lại: mã đơn được mã hoá trong đường dẫn, khoá đơn đi header x-order-key, không lưu đệm', async () => {
    const weird = 'TB/1?x=1 #y';
    await guestTrackOrder(weird, 'key1');
    await guestSwitchToCod(weird, 'key1');
    await guestReorder(weird, 'key1');
    const enc = encodeURIComponent(weird);
    expect(m.apiFetch).toHaveBeenNthCalledWith(1, `/checkout/guest/orders/${enc}`, { auth: false, cache: 'no-store', headers: { 'x-order-key': 'key1' } });
    expect(m.apiFetch).toHaveBeenNthCalledWith(2, `/checkout/guest/orders/${enc}/switch-to-cod`, { method: 'POST', auth: false, cache: 'no-store', headers: { 'x-order-key': 'key1' } });
    expect(m.apiFetch).toHaveBeenNthCalledWith(3, `/checkout/guest/orders/${enc}/reorder`, { auth: false, cache: 'no-store', headers: { 'x-order-key': 'key1', 'x-guest-device': 'w_testdevice' } });
    expect(enc).not.toContain('/');
  });

  it('đặt lại ở trình duyệt chưa từng đặt đơn: không tạo mã thiết bị, không gửi header thiết bị', async () => {
    m.device = null;
    await guestReorder('TB1', 'key1');
    m.device = 'w_testdevice';
    expect(m.apiFetch).toHaveBeenCalledWith('/checkout/guest/orders/TB1/reorder', { auth: false, cache: 'no-store', headers: { 'x-order-key': 'key1' } });
  });

  it('tra cứu đơn: POST, không đăng nhập, không lưu đệm, không header thiết bị', async () => {
    await guestLookupOrder({ orderCode: 'TB1', phone: '0912000000' });
    expect(m.apiFetch).toHaveBeenCalledWith('/checkout/guest/lookup', { method: 'POST', body: { orderCode: 'TB1', phone: '0912000000' }, auth: false, cache: 'no-store' });
  });

  it('đưa đơn về tài khoản: POST /checkout/guest/claim mang đúng mã thiết bị truyền vào (có đăng nhập, không ép auth:false)', async () => {
    await claimGuestOrdersRequest('w_other');
    expect(m.apiFetch).toHaveBeenCalledWith('/checkout/guest/claim', { method: 'POST', headers: { 'x-guest-device': 'w_other' } });
  });

  it('QR chuyển khoản: đồng bộ đồng hồ máy chủ từ serverNow; QR thiếu serverNow hoặc rỗng không làm hỏng', async () => {
    m.apiFetch.mockResolvedValueOnce({ serverNow: 1_700_000_000_000, qrUrl: 'x' });
    const qr = await guestBankQr('TB 1', 'k');
    expect(qr).toMatchObject({ qrUrl: 'x' });
    expect(m.syncServerClock).toHaveBeenCalledWith(1_700_000_000_000);
    expect(m.apiFetch).toHaveBeenCalledWith('/checkout/guest/orders/TB%201/bank-qr', { auth: false, cache: 'no-store', headers: { 'x-order-key': 'k' } });
    m.apiFetch.mockResolvedValueOnce(undefined);
    await expect(guestBankQr('TB1', 'k')).resolves.toBeUndefined();
    expect(m.syncServerClock).toHaveBeenLastCalledWith(undefined);
  });
});

describe('claim.ts: đưa đơn khách vãng lai về tài khoản đúng một lần', () => {
  const load = async () => (await import('./claim')).claimGuestOrdersOnce;
  beforeEach(() => {
    m.pending = true;
    m.device = 'w_testdevice';
    m.claimReq.mockReset();
    m.apiFetch.mockReset();
  });

  it('không có dấu chờ: trả 0, không gọi máy chủ', async () => {
    m.pending = false;
    expect(await (await load())()).toBe(0);
    expect(m.apiFetch).not.toHaveBeenCalled();
  });

  it('có dấu chờ nhưng máy chưa có mã thiết bị: xoá dấu, trả 0, không gọi máy chủ', async () => {
    m.device = null;
    expect(await (await load())()).toBe(0);
    expect(m.clear).toHaveBeenCalledTimes(1);
    expect(m.apiFetch).not.toHaveBeenCalled();
  });

  it('thành công: gửi mã thiết bị, xoá dấu, trả số đơn đã đưa về', async () => {
    m.apiFetch.mockResolvedValue({ claimed: 3 });
    expect(await (await load())()).toBe(3);
    expect(m.apiFetch).toHaveBeenCalledWith('/checkout/guest/claim', { method: 'POST', headers: { 'x-guest-device': 'w_testdevice' } });
    expect(m.clear).toHaveBeenCalledTimes(1);
  });

  it('tài khoản đăng nhập bằng SĐT chưa có Zalo: trả 0 và GIỮ dấu để lần đăng nhập Zalo sau đưa đơn về', async () => {
    m.apiFetch.mockResolvedValue({ claimed: 0, needsZalo: true });
    expect(await (await load())()).toBe(0);
    expect(m.clear).not.toHaveBeenCalled();
  });

  it('máy chủ trả rỗng: xoá dấu và trả 0', async () => {
    m.apiFetch.mockResolvedValue(undefined);
    expect(await (await load())()).toBe(0);
    expect(m.clear).toHaveBeenCalledTimes(1);
  });

  it('lỗi mạng: ném lại, GIỮ dấu (không xoá) để lần sau gọi lại; lần gọi sau không bị kẹt', async () => {
    m.apiFetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ claimed: 1 });
    const claim = await load();
    await expect(claim()).rejects.toThrow('offline');
    expect(m.clear).not.toHaveBeenCalled();
    expect(await claim()).toBe(1);
    expect(m.clear).toHaveBeenCalledTimes(1);
  });

  it('hai lần gọi cùng lúc dùng chung một yêu cầu', async () => {
    let release!: (v: { claimed: number }) => void;
    m.apiFetch.mockImplementation(() => new Promise((r) => (release = r)));
    const claim = await load();
    const a = claim();
    const b = claim();
    release({ claimed: 2 });
    expect(await Promise.all([a, b])).toEqual([2, 2]);
    expect(m.apiFetch).toHaveBeenCalledTimes(1);
  });
});

describe('server-config.ts: hạn chờ cấu hình công khai ở máy chủ', () => {
  const load = () => import('./server-config');

  it('API trả kịp: trả giá trị, gọi createServerHttp với revalidate đã cho', async () => {
    m.queryFn.mockResolvedValue({ webGuestCheckoutEnabled: true });
    const { readPublicConfigOnServer } = await load();
    expect(await readPublicConfigOnServer(60)).toEqual({ webGuestCheckoutEnabled: true });
    expect(m.createServerHttp).toHaveBeenCalledWith({ revalidate: 60 });
  });

  it('API lỗi: undefined (không ném)', async () => {
    m.queryFn.mockRejectedValue(new Error('500'));
    const { readPublicConfigOnServer } = await load();
    expect(await readPublicConfigOnServer(0)).toBeUndefined();
  });

  it('API treo: quá 2 giây trả undefined; trước 2 giây vẫn chờ', async () => {
    vi.useFakeTimers();
    try {
      m.queryFn.mockReturnValue(new Promise(() => undefined));
      const { readPublicConfigOnServer, SERVER_CONFIG_TIMEOUT_MS } = await load();
      expect(SERVER_CONFIG_TIMEOUT_MS).toBe(2000);
      let settled = false;
      const p = readPublicConfigOnServer(0).then((v) => ((settled = true), v));
      await vi.advanceTimersByTimeAsync(1999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await p).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('API về kịp thì không để lại hẹn giờ treo', async () => {
    vi.useFakeTimers();
    try {
      m.queryFn.mockResolvedValue('ok');
      const { readPublicConfigOnServer } = await load();
      expect(await readPublicConfigOnServer(0)).toBe('ok');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
