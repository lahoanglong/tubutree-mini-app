import { UnrecoverableError } from 'bullmq';
import { readChodeliPartnerOrderEnv } from './chodeli-partner-order.config';
import { ChodeliPartnerOrderSender, isRetryableStatus, partnerKeyId } from './chodeli-partner-order.sender';
import { computeMssSignature } from '../mss/mss-signer';
import { fakePushStore } from './chodeli-partner-order.fake-store';

const SECRET = 'chodeli-secret-not-for-prod-0123456789';
const ON = { NODE_ENV: 'production', PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true', PARTNER_B2C_ORDER_WEBHOOK_URL: 'https://erp.example.test/hook', PARTNER_B2C_ORDER_WEBHOOK_SECRET: SECRET };

const ORDER = {
  code: 'TT9', note: null, paymentMethod: 'COD', paymentStatus: 'PENDING', subtotal: 100000, discount: 0, shippingFee: 0, total: 100000,
  createdAt: new Date('2026-12-17T01:00:00Z'), shippingAddress: { recipient: 'Lan', phone: '0901234567' }, guestPhone: null, user: { fullName: 'Lan', phone: null },
  items: [{ variationId: 'v1', productName: 'Rau', variationName: '1kg', unitPrice: 50000, quantity: 2, total: 100000 }],
};

function setup(env: Record<string, string> = ON, order: unknown = ORDER, fetchImpl?: jest.Mock, pushRows: Parameters<typeof fakePushStore>[0] = []) {
  const prisma = { partnerOrderPush: fakePushStore(pushRows), order: { findUnique: jest.fn().mockResolvedValue(order) }, variation: { findMany: jest.fn().mockResolvedValue([{ id: 'v1', sku: 'CDL-RAU01' }]) } };
  const doFetch = fetchImpl ?? jest.fn().mockResolvedValue({ status: 200 });
  const sender = new ChodeliPartnerOrderSender(prisma as never, () => readChodeliPartnerOrderEnv(env), doFetch as never);
  return { prisma, doFetch, sender };
}

describe('ChodeliPartnerOrderSender', () => {
  it('cờ tắt: ném lỗi tạm để thử lại sau, không đọc DB, không gọi ra ngoài', async () => {
    const { prisma, doFetch, sender } = setup({ ...ON, PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'false' });
    await expect(sender.deliver('TT9')).rejects.toThrow('chodeli_disabled');
    await expect(sender.deliverCancel('TT9')).rejects.toThrow('chodeli_disabled');
    expect(prisma.order.findUnique).not.toHaveBeenCalled();
    expect(doFetch).not.toHaveBeenCalled();
  });

  it('gửi POST JSON, ký HMAC trên đúng byte thân, kèm Idempotency-Key = mã đơn', async () => {
    const { doFetch, sender } = setup();
    expect(await sender.deliver('TT9')).toBe('sent');
    const [url, init] = doFetch.mock.calls[0]!;
    expect(url).toBe('https://erp.example.test/hook');
    expect(init.method).toBe('POST');
    expect(init.headers['Idempotency-Key']).toBe('TT9');
    expect(init.headers['X-Partner-Key-Id']).toBe('b2c-1');
    expect(init.headers['X-Partner-Signature']).toBe(computeMssSignature(SECRET, init.headers['X-Partner-Timestamp'], init.body));
    expect(JSON.stringify(init.headers)).not.toMatch(/tubu/i);
    const body = JSON.parse(init.body);
    expect(body.order.external_ref).toBe('TT9');
    expect(body.order.lines[0].item_id).toBe('RAU01');
  });

  it('không tìm thấy đơn hoặc đơn không có dòng Chợ Deli: không gửi', async () => {
    expect(await setup(ON, null).sender.deliver('X')).toBe('not_found');
    const other = setup(ON, ORDER);
    other.prisma.variation.findMany.mockResolvedValue([{ id: 'v1', sku: 'TUBU-1' }]);
    expect(await other.sender.deliver('TT9')).toBe('nothing_to_send');
    expect(other.doFetch).not.toHaveBeenCalled();
  });

  it.each([500, 502, 429, 408, 401])('HTTP %i: ném lỗi thường để BullMQ thử lại', async (status) => {
    const { sender } = setup(ON, ORDER, jest.fn().mockResolvedValue({ status }));
    const err = await sender.deliver('TT9').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(UnrecoverableError);
    expect((err as Error).message).toBe(`chodeli_http_${status}`);
  });

  it.each([400, 403, 404, 409, 422])('HTTP %i: ERP từ chối dứt khoát, dừng thử lại', async (status) => {
    const { sender } = setup(ON, ORDER, jest.fn().mockResolvedValue({ status }));
    await expect(sender.deliver('TT9')).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it('4xx dứt khoát mang mã lỗi ERP vào thông điệp, bỏ văn bản tự do', async () => {
    const withBody = (text: string) => setup(ON, ORDER, jest.fn().mockResolvedValue({ status: 409, text: async () => text })).sender;
    await expect(withBody('{"error":"price_mismatch","lines":[]}').deliver('TT9')).rejects.toThrow('chodeli_http_409_price_mismatch');
    await expect(withBody('{"error":"Lan 0901234567 sai"}').deliver('TT9')).rejects.toThrow(/^chodeli_http_409$/);
    await expect(withBody('không phải json').deliver('TT9')).rejects.toThrow(/^chodeli_http_409$/);
  });

  it('lỗi mạng và quá hạn đều thử lại, không rò nội dung lỗi gốc', async () => {
    const net = setup(ON, ORDER, jest.fn().mockRejectedValue(new Error('ECONNREFUSED 10.0.0.1')));
    await expect(net.sender.deliver('TT9')).rejects.toThrow('chodeli_network');
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const slow = setup(ON, ORDER, jest.fn().mockRejectedValue(abort));
    await expect(slow.sender.deliver('TT9')).rejects.toThrow('chodeli_timeout');
  });

  it('mỗi lần thử ký lại với giờ mới', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-12-17T02:00:00Z'));
      const { doFetch, sender } = setup(ON, ORDER, jest.fn().mockResolvedValueOnce({ status: 503 }).mockResolvedValue({ status: 200 }));
      await expect(sender.deliver('TT9')).rejects.toThrow('chodeli_http_503');
      jest.setSystemTime(new Date('2026-12-17T02:00:30Z'));
      await sender.deliver('TT9', 2);
      const [a, b] = doFetch.mock.calls.map((c) => c[1].headers as Record<string, string>);
      expect(Number(b!['X-Partner-Timestamp']) - Number(a!['X-Partner-Timestamp'])).toBe(30);
      expect(a!['X-Partner-Signature']).not.toBe(b!['X-Partner-Signature']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('đơn đã CONFIRMED trong DB: không gửi lại dù job được xếp lại', async () => {
    const { doFetch, sender } = setup(ON, ORDER, undefined, [{ orderCode: 'TT9', pushState: 'CONFIRMED' }]);
    expect(await sender.deliver('TT9')).toBe('sent');
    expect(doFetch).not.toHaveBeenCalled();
  });

  it('201 kèm warnings price_mismatch vẫn là thành công (hợp đồng v1.1)', async () => {
    const body = '{"status":"created","partner_order_id":"p1","warnings":[{"code":"price_mismatch","item_id":"RAU01","sent":50000,"expected":52000}]}';
    const { sender } = setup(ON, ORDER, jest.fn().mockResolvedValue({ status: 201, text: async () => body }));
    expect(await sender.deliver('TT9')).toBe('sent');
  });

  it('thân trả lời quá 64 KiB bị bỏ, không đọc hết vào bộ nhớ: mã lỗi coi như không có, phân loại theo mã HTTP vẫn đúng', async () => {
    const chunk = new Uint8Array(16 * 1024).fill(0x61);
    let reads = 0;
    const cancel = jest.fn().mockResolvedValue(undefined);
    const endless = { getReader: () => ({ read: async () => ({ done: false, value: (reads += 1) && chunk }), cancel }) };
    const { sender } = setup(ON, ORDER, jest.fn().mockResolvedValue({ status: 422, body: endless, text: async () => { throw new Error('không được gọi text() khi có luồng'); } }));
    await expect(sender.deliver('TB1')).rejects.toThrow(/^chodeli_http_422$/);
    expect(reads).toBe(5);
    expect(cancel).toHaveBeenCalledTimes(1);

    const small = (text: string) => ({ getReader: () => { let sent = false; return { read: async () => (sent ? { done: true } : ((sent = true), { done: false, value: new TextEncoder().encode(text) })), cancel }; } });
    const ok = setup(ON, ORDER, jest.fn().mockResolvedValue({ status: 422, body: small('{"error":"unknown_sku"}') })).sender;
    await expect(ok.deliver('TB1')).rejects.toThrow(/^chodeli_http_422_unknown_sku$/);
  });

  it('3xx: không theo chuyển hướng, dừng dứt khoát', async () => {
    const { doFetch, sender } = setup(ON, ORDER, jest.fn().mockResolvedValue({ status: 307 }));
    await expect(sender.deliver('TT9')).rejects.toBeInstanceOf(UnrecoverableError);
    expect(doFetch.mock.calls[0]![1].redirect).toBe('manual');
  });

  it('khoá xoay: mã khoá lấy từ PARTNER_B2C_ORDER_WEBHOOK_KEY_ID, sai khuôn thì lùi về b2c-1', () => {
    expect(partnerKeyId({})).toBe('b2c-1');
    expect(partnerKeyId({ PARTNER_B2C_ORDER_WEBHOOK_KEY_ID: ' b2c-2 ' })).toBe('b2c-2');
    expect(partnerKeyId({ PARTNER_B2C_ORDER_WEBHOOK_KEY_ID: 'a b' })).toBe('b2c-1');
  });

  describe('huỷ đơn', () => {
    it('POST <URL>/cancel, Idempotency-Key cancel:<mã>, ký cùng cách, thân partner_b2c.cancel.v1', async () => {
      const { doFetch, sender, prisma } = setup(ON, ORDER, undefined, [{ orderCode: 'TT9', pushState: 'CONFIRMED' }]);
      expect(await sender.deliverCancel('TT9')).toBe('sent');
      const [url, init] = doFetch.mock.calls[0]!;
      expect(url).toBe('https://erp.example.test/hook/cancel');
      expect(init.headers['Idempotency-Key']).toBe('cancel:TT9');
      expect(init.headers['X-Partner-Signature']).toBe(computeMssSignature(SECRET, init.headers['X-Partner-Timestamp'], init.body));
      expect(JSON.parse(init.body)).toEqual({ schema: 'partner_b2c.cancel.v1', external_ref: 'TT9', reason: 'cancelled' });
      expect(prisma.order.findUnique).not.toHaveBeenCalled();
    });

    it('404 unknown_ref là xong (ghi DB); 409 too_late dừng dứt khoát kèm mã lỗi; 503: thử lại', async () => {
      const rows = [{ orderCode: 'TT9', pushState: 'UNKNOWN' }];
      const mk = (status: number, text = '') => setup(ON, ORDER, jest.fn().mockResolvedValue({ status, text: async () => text }), rows);
      const notFound = mk(404, '{"error":"unknown_ref"}');
      expect(await notFound.sender.deliverCancel('TT9')).toBe('cancel_unknown_ref');
      expect(notFound.prisma.partnerOrderPush.rows.get('TT9')).toMatchObject({ cancelResult: 'unknown_ref' });
      await expect(mk(409, '{"error":"too_late"}').sender.deliverCancel('TT9')).rejects.toThrow('chodeli_http_409_too_late');
      await expect(mk(503).sender.deliverCancel('TT9')).rejects.not.toBeInstanceOf(UnrecoverableError);
    });

    it('chưa từng thử gửi (không có dòng DB) thì không gọi ERP', async () => {
      const { doFetch, sender } = setup();
      expect(await sender.deliverCancel('TT9')).toBe('nothing_to_cancel');
      expect(doFetch).not.toHaveBeenCalled();
    });
  });

  it('isRetryableStatus', () => {
    expect([500, 503, 429, 408, 425, 401].every(isRetryableStatus)).toBe(true);
    expect([200, 400, 403, 404, 409, 422].some(isRetryableStatus)).toBe(false);
  });
});
