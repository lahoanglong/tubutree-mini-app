import { createHmac } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { readChodeliPartnerOrderEnv } from './chodeli-partner-order.config';
import { fakePushStore } from './chodeli-partner-order.fake-store';
import {
  CHODELI_CANCEL_MANUAL,
  ChodeliPartnerOrderSender,
  isDefiniteNotCreated,
  isRetryableStatus,
  PARTNER_SIGNATURE_HEADER,
  signPartnerInboundBody,
} from './chodeli-partner-order.sender';

const SECRET = 'chodeli-secret-not-for-prod-0123456789';
const URL_ON = 'https://erp.example.test/api/partner/orders/inbound';
const ON = {
  NODE_ENV: 'production',
  PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'true',
  PARTNER_B2C_ORDER_WEBHOOK_URL: URL_ON,
  PARTNER_B2C_ORDER_WEBHOOK_SECRET: SECRET,
};
const PHONE = '0901234567';
const STREET = '1 Lê Lợi';
const SF = 'sf-chodeli';
const SF_CONFIG = { findUnique: jest.fn().mockResolvedValue({ value: SF }) };

const ORDER = {
  code: 'TT9',
  status: 'CONFIRMED',
  fulfiller: 'MERCHANT',
  fulfillerStorefrontId: SF,
  note: null,
  paymentMethod: 'COD',
  paymentStatus: 'PENDING',
  subtotal: 100000,
  discount: 0,
  shippingFee: 0,
  total: 100000,
  createdAt: new Date('2026-12-17T01:00:00Z'),
  shippingAddress: { recipient: 'Lan', phone: PHONE, street: STREET, food: { date: '2026-12-18' } },
  guestPhone: null,
  user: { fullName: 'Lan', phone: null },
  items: [
    {
      variationId: 'v1',
      productName: 'Rau',
      variationName: '1kg',
      unitPrice: 50000,
      quantity: 2,
      total: 100000,
    },
  ],
};

const reply = (status: number, text = '') =>
  jest.fn().mockResolvedValue({ status, text: async () => text });

function setup(
  env: Record<string, string> = ON,
  order: unknown = ORDER,
  fetchImpl?: jest.Mock,
  pushRows: Parameters<typeof fakePushStore>[0] = [],
) {
  const prisma = {
    partnerOrderPush: fakePushStore(pushRows),
    order: { findUnique: jest.fn().mockResolvedValue(order) },
    variation: { findMany: jest.fn().mockResolvedValue([{ id: 'v1', sku: 'CDL-RAU01' }]) },
    systemConfig: SF_CONFIG,
  };
  const doFetch =
    fetchImpl ??
    jest.fn().mockResolvedValue({ status: 201, text: async () => '{"ok":true,"duplicate":false}' });
  const alerts = { alert: jest.fn().mockResolvedValue(undefined) };
  const sender = new ChodeliPartnerOrderSender(
    prisma as never,
    () => readChodeliPartnerOrderEnv(env),
    doFetch as never,
    alerts as never,
  );
  return { prisma, doFetch, sender, alerts, row: () => prisma.partnerOrderPush.rows.get('TT9') };
}

function captureLogs() {
  const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
    jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined),
  );
  return {
    text: () => spies.flatMap((s) => s.mock.calls.map((c) => String(c[0]))).join('\n'),
    restore: () => spies.forEach((s) => s.mockRestore()),
  };
}

describe('ChodeliPartnerOrderSender', () => {
  it('hằng số: header chữ ký và mã lỗi huỷ tay khớp ERP / bộ xử lý', () => {
    expect(PARTNER_SIGNATURE_HEADER).toBe('x-partner-signature');
    expect(CHODELI_CANCEL_MANUAL).toBe('chodeli_cancel_manual');
  });

  describe('cầu tắt hoặc thiếu cấu hình', () => {
    it.each([
      ['cờ tắt', { ...ON, PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'false' }],
      ['thiếu khoá', { ...ON, PARTNER_B2C_ORDER_WEBHOOK_SECRET: '' }],
      ['khoá quá ngắn', { ...ON, PARTNER_B2C_ORDER_WEBHOOK_SECRET: 'short' }],
      [
        'URL sai đường dẫn (hợp đồng cũ)',
        {
          ...ON,
          PARTNER_B2C_ORDER_WEBHOOK_URL:
            'https://erp.example.test/api/integrations/partner-b2c/orders',
        },
      ],
      ['khoá có khoảng trắng thừa', { ...ON, PARTNER_B2C_ORDER_WEBHOOK_SECRET: ` ${SECRET}` }],
    ])(
      '%s: ném lỗi tạm để thử lại sau, không đụng bảng đẩy đơn, không gọi ra ngoài',
      async (_label, env) => {
        const { prisma, doFetch, sender } = setup(env);
        await expect(sender.deliver('TT9')).rejects.toThrow('chodeli_disabled');
        await expect(sender.deliverCancel('TT9')).rejects.toThrow('chodeli_disabled');
        expect(prisma.partnerOrderPush.findUnique).not.toHaveBeenCalled();
        expect(prisma.partnerOrderPush.upsert).not.toHaveBeenCalled();
        expect(doFetch).not.toHaveBeenCalled();
      },
    );

    it('khoá có khoảng trắng thừa: log nói rõ lý do, không in khoá', async () => {
      const logs = captureLogs();
      try {
        const { sender } = setup({ ...ON, PARTNER_B2C_ORDER_WEBHOOK_SECRET: `${SECRET} ` });
        await expect(sender.deliver('TT9')).rejects.toThrow('chodeli_disabled');
        expect(logs.text()).toContain('khoảng trắng thừa');
        expect(logs.text()).not.toContain(SECRET);
      } finally {
        logs.restore();
      }
    });

    it('cầu tắt mà đơn có Mua hộ: vẫn báo KAM đặt tay trước khi dừng (tin Mua hộ không phụ thuộc cầu ERP)', async () => {
      const { prisma, alerts, doFetch, sender } = setup({
        ...ON,
        PARTNER_B2C_ORDER_WEBHOOK_ENABLED: 'false',
      });
      prisma.variation.findMany.mockResolvedValue([{ id: 'v1', sku: 'CDL-MH-cm5x' }]);
      await expect(sender.deliver('TT9')).rejects.toThrow('chodeli_disabled');
      expect(alerts.alert).toHaveBeenCalledWith('TT9', 'muaho_manual', '1 món (MH-cm5x)');
      expect(doFetch).not.toHaveBeenCalled();
    });
  });

  describe('yêu cầu gửi đi', () => {
    it('POST đúng URL cấu hình (không thêm đuôi), header chỉ gồm Content-Type và chữ ký, không theo chuyển hướng', async () => {
      const { doFetch, sender } = setup();
      expect(await sender.deliver('TT9')).toBe('sent');
      expect(doFetch).toHaveBeenCalledTimes(1);
      const [url, init] = doFetch.mock.calls[0]!;
      expect(url).toBe(readChodeliPartnerOrderEnv(ON).url);
      expect(url).toBe(URL_ON);
      expect(init.method).toBe('POST');
      expect(init.redirect).toBe('manual');
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(init.headers).toEqual({
        'Content-Type': 'application/json',
        'x-partner-signature': signPartnerInboundBody(SECRET, init.body),
      });
    });

    it('không có Idempotency-Key, mã khoá, giờ gửi hay chữ ký kiểu cũ trong header', async () => {
      const { doFetch, sender } = setup();
      await sender.deliver('TT9');
      const headers = doFetch.mock.calls[0]![1].headers as Record<string, string>;
      expect(Object.keys(headers).sort()).toEqual(['Content-Type', 'x-partner-signature']);
      expect(headers['x-partner-signature']).toMatch(/^sha256=[0-9a-f]{64}$/);
      expect(JSON.stringify(headers)).not.toMatch(/v1=|tubu|idempotency|timestamp|key-?id/i);
    });

    it('chữ ký = sha256=<HMAC-SHA256(khoá, đúng byte thân đã gửi)>, kiểm bằng phép tính độc lập', async () => {
      const { doFetch, sender } = setup();
      await sender.deliver('TT9');
      const [, init] = doFetch.mock.calls[0]!;
      const expected = `sha256=${createHmac('sha256', SECRET).update(init.body, 'utf8').digest('hex')}`;
      expect(init.headers['x-partner-signature']).toBe(expected);
      expect(signPartnerInboundBody('khoá khác 0123456789012345678901', init.body)).not.toBe(
        expected,
      );
      expect(signPartnerInboundBody(SECRET, `${init.body} `)).not.toBe(expected);
    });

    it('signPartnerInboundBody ra đúng vector đã biết', () => {
      expect(signPartnerInboundBody(SECRET, '{"a":1}')).toBe(
        'sha256=9f72c3dbd7c10deab0d10cf270dd36dc550412216fd6a8a7c2267f4b92092dd1',
      );
    });

    it('thân gửi đi là JSON khuôn ERP: mã đơn, chi nhánh, ngày, khung giờ, người nhận, ghi chú thu tiền, mã món + số lượng', async () => {
      const { doFetch, sender } = setup();
      await sender.deliver('TT9');
      expect(JSON.parse(doFetch.mock.calls[0]![1].body)).toEqual({
        externalOrderId: 'TT9',
        branch: 'HCM',
        deliveryDate: '2026-12-18',
        deliverySlot: '09:00-11:00',
        recipient: { name: 'Lan', phone: PHONE, address: STREET },
        note: 'Thu COD 100.000đ',
        items: [{ productId: 'RAU01', qty: 2 }],
      });
    });

    it('gửi lại: thân và chữ ký giống hệt từng byte dù giờ đã đổi (ERP nhận ra bản trùng, không có giờ trong chữ ký)', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2026-12-17T02:00:00Z'));
        const { doFetch, sender } = setup(
          ON,
          ORDER,
          jest
            .fn()
            .mockResolvedValueOnce({ status: 503 })
            .mockResolvedValue({ status: 200, text: async () => '{"ok":true,"duplicate":true}' }),
        );
        await expect(sender.deliver('TT9')).rejects.toThrow('chodeli_http_503');
        jest.setSystemTime(new Date('2026-12-17T02:00:30Z'));
        expect(await sender.deliver('TT9', 2)).toBe('sent');
        const [a, b] = doFetch.mock.calls.map(
          (c) => c[1] as { body: string; headers: Record<string, string> },
        );
        expect(b!.body).toBe(a!.body);
        expect(b!.headers).toEqual(a!.headers);
      } finally {
        jest.useRealTimers();
      }
    });

    it('ghi bền TRƯỚC khi POST: lúc ERP nhận, dòng DB đã UNKNOWN, lần thử 1, mốc đang bay còn hiệu lực; xong thì CONFIRMED', async () => {
      const store = fakePushStore([]);
      const prisma = {
        partnerOrderPush: store,
        order: { findUnique: jest.fn().mockResolvedValue(ORDER) },
        variation: { findMany: jest.fn().mockResolvedValue([{ id: 'v1', sku: 'CDL-RAU01' }]) },
        systemConfig: SF_CONFIG,
      };
      let seen:
        | { pushState: string; pushAttempts: number; pushInFlightUntil: Date | null }
        | undefined;
      const probe = jest.fn(async () => {
        seen = { ...store.rows.get('TT9')! };
        return { status: 201, text: async () => '{"ok":true}' };
      });
      const sender = new ChodeliPartnerOrderSender(
        prisma as never,
        () => readChodeliPartnerOrderEnv(ON),
        probe as never,
      );
      await sender.deliver('TT9');
      expect(seen).toMatchObject({ pushState: 'UNKNOWN', pushAttempts: 1 });
      expect(seen!.pushInFlightUntil!.getTime()).toBeGreaterThan(Date.now());
      expect(store.rows.get('TT9')).toMatchObject({
        pushState: 'CONFIRMED',
        pushInFlightUntil: null,
      });
    });
  });

  describe('không có gì để gửi', () => {
    it('không tìm thấy đơn: not_found, không gọi ERP, không ghi DB', async () => {
      const { doFetch, sender, prisma } = setup(ON, null);
      expect(await sender.deliver('X')).toBe('not_found');
      expect(doFetch).not.toHaveBeenCalled();
      expect(prisma.partnerOrderPush.rows.size).toBe(0);
    });

    it('đơn có Mua hộ: báo admin để KAM đặt tay (kể cả khi chỉ có Mua hộ và không gửi gì), đơn huỷ thì không báo', async () => {
      const make = (order: unknown) => {
        const prisma = {
          partnerOrderPush: fakePushStore([]),
          order: { findUnique: jest.fn().mockResolvedValue(order) },
          variation: { findMany: jest.fn().mockResolvedValue([{ id: 'v1', sku: 'CDL-MH-cm5x' }]) },
          systemConfig: SF_CONFIG,
        };
        const alerts = { alert: jest.fn().mockResolvedValue(undefined) };
        const doFetch = jest.fn();
        const sender = new ChodeliPartnerOrderSender(
          prisma as never,
          () => readChodeliPartnerOrderEnv(ON),
          doFetch as never,
          alerts as never,
        );
        return { sender, alerts, doFetch };
      };
      const live = make(ORDER);
      expect(await live.sender.deliver('TT9')).toBe('nothing_to_send');
      expect(live.alerts.alert).toHaveBeenCalledWith('TT9', 'muaho_manual', '1 món (MH-cm5x)');
      expect(live.doFetch).not.toHaveBeenCalled();
      const cancelled = make({ ...ORDER, status: 'CANCELLED' });
      await cancelled.sender.deliver('TT9');
      expect(cancelled.alerts.alert).not.toHaveBeenCalled();
    });

    it('đơn gian hàng Chợ Deli có món không mang mã Chợ Deli: không gửi nửa đơn, ghi REJECTED, báo Admin', async () => {
      const mixed = {
        ...ORDER,
        items: [
          ...ORDER.items,
          { ...ORDER.items[0]!, variationId: 'v2', productName: 'Nước giặt', total: 50000 },
        ],
      };
      const { doFetch, sender, prisma, alerts, row } = setup(ON, mixed);
      prisma.variation.findMany.mockResolvedValue([
        { id: 'v1', sku: 'CDL-RAU01' },
        { id: 'v2', sku: 'FW-NUOCGIAT-01' },
      ]);
      expect(await sender.deliver('TT9')).toBe('refused');
      expect(doFetch).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ pushState: 'REJECTED', pushAttempts: 0 });
      expect(alerts.alert).toHaveBeenCalledWith(
        'TT9',
        'mixed_lines',
        '1 món không có mã Chợ Deli, không gửi nửa đơn',
      );
      expect(await sender.deliverCancel('TT9')).toBe('nothing_to_cancel');
    });

    it('món còn mã rút 8 ký tự: không gọi ERP, job hỏng để Admin thấy; đổi mã xong thử lại thì gửi được', async () => {
      const { doFetch, sender, prisma, row } = setup(ON, ORDER);
      const full = await prisma.variation.findMany();
      prisma.variation.findMany.mockResolvedValue([{ id: 'v1', sku: 'CDL-KJ3PAA2W' }]);
      const err = await sender.deliver('TT9').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnrecoverableError);
      expect((err as Error).message).toBe('chodeli_short_code');
      expect(doFetch).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ pushState: 'REJECTED', pushAttempts: 0 });

      prisma.variation.findMany.mockResolvedValue(full);
      expect(await sender.deliver('TT9')).toBe('sent');
      expect(doFetch).toHaveBeenCalledTimes(1);
    });

    it('đơn không do gian hàng Chợ Deli giao (dòng CDL- trong kiện Tubu, gian khác, chưa đặt gian): không gửi, không ghi DB', async () => {
      for (const [order, sf] of [
        [{ ...ORDER, fulfiller: 'TUBU', fulfillerStorefrontId: null }, SF],
        [{ ...ORDER, fulfillerStorefrontId: 'sf-khac' }, SF],
        [ORDER, ''],
      ] as const) {
        const { doFetch, sender, prisma } = setup(ON, order);
        prisma.systemConfig = { findUnique: jest.fn().mockResolvedValue({ value: sf }) };
        expect(await sender.deliver('TT9')).toBe('nothing_to_send');
        expect(doFetch).not.toHaveBeenCalled();
        expect(prisma.partnerOrderPush.rows.size).toBe(0);
      }
    });

    it('mã đơn có chữ thương hiệu: nothing_to_send, không gửi', async () => {
      const { doFetch, sender } = setup(ON, { ...ORDER, code: 'TUBU1234567' });
      expect(await sender.deliver('TUBU1234567')).toBe('nothing_to_send');
      expect(doFetch).not.toHaveBeenCalled();
    });

    it('đơn đã CONFIRMED trong DB: không gửi lại dù job được xếp lại', async () => {
      const { doFetch, sender } = setup(ON, ORDER, undefined, [
        { orderCode: 'TT9', pushState: 'CONFIRMED' },
      ]);
      expect(await sender.deliver('TT9')).toBe('sent');
      expect(doFetch).not.toHaveBeenCalled();
    });
  });

  describe('đơn đã huỷ trước khi gửi xong', () => {
    it('đơn CANCELLED chưa từng thử gửi: không gửi, không tạo dòng DB', async () => {
      const { doFetch, sender, prisma } = setup(ON, { ...ORDER, status: 'CANCELLED' });
      expect(await sender.deliver('TT9')).toBe('cancelled_before_send');
      expect(doFetch).not.toHaveBeenCalled();
      expect(prisma.partnerOrderPush.rows.size).toBe(0);
    });

    it('đơn CANCELLED mà lần trước đã thử (UNKNOWN): không gửi, ghi ý định huỷ bền một lần', async () => {
      const { doFetch, sender, row } = setup(ON, { ...ORDER, status: 'CANCELLED' }, undefined, [
        { orderCode: 'TT9', pushState: 'UNKNOWN', pushAttempts: 1 },
      ]);
      expect(await sender.deliver('TT9', 2)).toBe('cancelled_before_send');
      expect(doFetch).not.toHaveBeenCalled();
      expect(row()!.cancelRequestedAt).toBeInstanceOf(Date);
      expect(row()!.pushAttempts).toBe(1);
    });

    it('ý định huỷ đã ghi trong DB (dù đơn còn CONFIRMED): không gửi lệnh tạo', async () => {
      const { doFetch, sender } = setup(ON, ORDER, undefined, [
        { orderCode: 'TT9', pushState: 'UNKNOWN', cancelRequestedAt: new Date() },
      ]);
      expect(await sender.deliver('TT9', 2)).toBe('cancelled_before_send');
      expect(doFetch).not.toHaveBeenCalled();
    });

    it('đã CONFIRMED thì thắng ý định huỷ: trả sent, việc huỷ do deliverCancel lo', async () => {
      const { doFetch, sender } = setup(ON, { ...ORDER, status: 'CANCELLED' }, undefined, [
        { orderCode: 'TT9', pushState: 'CONFIRMED' },
      ]);
      expect(await sender.deliver('TT9')).toBe('sent');
      expect(doFetch).not.toHaveBeenCalled();
    });
  });

  describe('ERP nhận đơn', () => {
    it('201 lần đầu: sent, dòng DB CONFIRMED, gỡ mốc đang bay', async () => {
      const { sender, row } = setup(
        ON,
        ORDER,
        reply(
          201,
          '{"ok":true,"draftId":"d1","draftStatus":"PENDING","externalOrderId":"TT9","duplicate":false,"subtotal":100000,"itemCount":1}',
        ),
      );
      expect(await sender.deliver('TT9')).toBe('sent');
      expect(row()).toMatchObject({
        pushState: 'CONFIRMED',
        pushAttempts: 1,
        pushInFlightUntil: null,
      });
      expect(row()!.pushConfirmedAt).toBeInstanceOf(Date);
    });

    it('200 duplicate (gửi lại cùng mã đơn và cùng nội dung): cũng là sent và CONFIRMED', async () => {
      const { sender, row } = setup(
        ON,
        ORDER,
        reply(
          200,
          '{"ok":true,"draftId":"d1","draftStatus":"PENDING","externalOrderId":"TT9","duplicate":true,"subtotal":100000,"itemCount":1}',
        ),
      );
      expect(await sender.deliver('TT9')).toBe('sent');
      expect(row()).toMatchObject({ pushState: 'CONFIRMED', pushInFlightUntil: null });
    });

    it('2xx không có thân JSON vẫn là thành công', async () => {
      const { sender, row } = setup(ON, ORDER, jest.fn().mockResolvedValue({ status: 204 }));
      expect(await sender.deliver('TT9')).toBe('sent');
      expect(row()!.pushState).toBe('CONFIRMED');
    });

    it('ERP tính tổng khác giá đã bán: vẫn thành công, ghi log nhắc KAM kiểm giá', async () => {
      const logs = captureLogs();
      try {
        const { sender } = setup(
          ON,
          ORDER,
          reply(201, '{"ok":true,"duplicate":false,"subtotal":104000}'),
        );
        expect(await sender.deliver('TT9')).toBe('sent');
        expect(logs.text()).toMatch(/ERP tính 104000 khác giá đã bán 100000.*KAM kiểm giá/);
        logs.restore();
        const same = captureLogs();
        try {
          expect(
            await setup(ON, ORDER, reply(201, '{"ok":true,"subtotal":100000}')).sender.deliver(
              'TT9',
            ),
          ).toBe('sent');
          expect(same.text()).not.toMatch(/KAM kiểm giá/);
        } finally {
          same.restore();
        }
      } finally {
        logs.restore();
      }
    });
  });

  describe('bảng ánh xạ mã HTTP', () => {
    it.each([
      [302, '', 'chodeli_http_302'],
      [307, '', 'chodeli_http_307'],
      [400, '{"error":"Invalid input","code":"VALIDATION"}', 'chodeli_http_400_validation'],
      [400, '{"error":"Invalid JSON","code":"INVALID_JSON"}', 'chodeli_http_400_invalid_json'],
      [400, '', 'chodeli_http_400'],
      [
        404,
        '{"error":"Branch not found","code":"BRANCH_NOT_FOUND"}',
        'chodeli_http_404_branch_not_found',
      ],
      [404, '<html>Not Found</html>', 'chodeli_http_404'],
      [413, '{"error":"Payload too large","code":"TOO_LARGE"}', 'chodeli_http_413_too_large'],
      [
        409,
        '{"error":"Item unavailable","code":"ITEM_UNAVAILABLE"}',
        'chodeli_http_409_item_unavailable',
      ],
    ])(
      'HTTP %i (%s): dừng dứt khoát %s, dòng DB REJECTED (chắc chắn ERP chưa tạo)',
      async (status, text, message) => {
        const { sender, doFetch, row } = setup(ON, ORDER, reply(status, text));
        const err = await sender.deliver('TT9').catch((e: unknown) => e);
        expect(err).toBeInstanceOf(UnrecoverableError);
        expect((err as Error).message).toBe(message);
        expect(isDefiniteNotCreated(message)).toBe(true);
        expect(row()).toMatchObject({ pushState: 'REJECTED', pushInFlightUntil: null });
        expect(doFetch).toHaveBeenCalledTimes(1);
      },
    );

    it('409 PAYLOAD_MISMATCH: ERP ĐÃ có nháp mang mã đơn này nhưng nội dung khác: dừng dứt khoát nhưng dòng DB giữ UNKNOWN', async () => {
      const { sender, row } = setup(
        ON,
        ORDER,
        reply(
          409,
          '{"error":"Order already exists with different content","code":"PAYLOAD_MISMATCH"}',
        ),
      );
      const err = await sender.deliver('TT9').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnrecoverableError);
      expect((err as Error).message).toBe('chodeli_http_409_payload_mismatch');
      expect(row()).toMatchObject({ pushState: 'UNKNOWN' });
      expect(row()!.pushInFlightUntil!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
    });

    it('409 không có mã lỗi: chưa chắc ERP chưa tạo nên giữ UNKNOWN', async () => {
      const { sender, row } = setup(ON, ORDER, reply(409, ''));
      await expect(sender.deliver('TT9')).rejects.toBeInstanceOf(UnrecoverableError);
      expect(row()!.pushState).toBe('UNKNOWN');
    });

    it.each([403, 422])(
      'HTTP %i (không nằm trong bảng ERP): vẫn dừng dứt khoát nhưng không dám kết luận chưa tạo, giữ UNKNOWN',
      async (status) => {
        const { sender, row } = setup(ON, ORDER, reply(status, '{"error":"x","code":"FORBIDDEN"}'));
        const err = await sender.deliver('TT9').catch((e: unknown) => e);
        expect(err).toBeInstanceOf(UnrecoverableError);
        expect((err as Error).message).toBe(`chodeli_http_${status}_forbidden`);
        expect(row()!.pushState).toBe('UNKNOWN');
      },
    );

    it.each([
      [500, ''],
      [502, '<html>Bad Gateway</html>'],
      [503, '{"error":"down","code":"UNAVAILABLE"}'],
      [401, '{"error":"Unauthorized"}'],
      [408, ''],
      [425, ''],
      [429, '{"error":"Too many requests","code":"RATE_LIMITED"}'],
    ])(
      'HTTP %i: lỗi tạm, ném lỗi thường để BullMQ thử lại, dòng DB giữ UNKNOWN và mốc đang bay vài phút',
      async (status, text) => {
        const { sender, row } = setup(ON, ORDER, reply(status, text));
        const err = await sender.deliver('TT9').catch((e: unknown) => e);
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(UnrecoverableError);
        expect((err as Error).message).toBe(`chodeli_http_${status}`);
        expect(isDefiniteNotCreated((err as Error).message)).toBe(false);
        expect(row()!.pushState).toBe('UNKNOWN');
        expect(row()!.pushInFlightUntil!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
      },
    );

    it('lý do lấy từ trường `code` (chữ thường); văn bản tự do ở `error` không bao giờ vào thông điệp lỗi', async () => {
      const withBody = (status: number, text: string) =>
        setup(ON, ORDER, reply(status, text)).sender;
      await expect(
        withBody(400, `{"error":"Lan ${PHONE} ${STREET} sai","code":"VALIDATION"}`).deliver('TT9'),
      ).rejects.toThrow(/^chodeli_http_400_validation$/);
      await expect(withBody(409, `{"error":"Lan ${PHONE} sai"}`).deliver('TT9')).rejects.toThrow(
        /^chodeli_http_409$/,
      );
      await expect(withBody(400, `{"error":"item_unavailable"}`).deliver('TT9')).rejects.toThrow(
        /^chodeli_http_400$/,
      );
      await expect(withBody(400, 'không phải json').deliver('TT9')).rejects.toThrow(
        /^chodeli_http_400$/,
      );
      await expect(withBody(400, '[]').deliver('TT9')).rejects.toThrow(/^chodeli_http_400$/);
    });

    it.each([
      ['validation'],
      ['Validation'],
      ['VALIDATION ERROR'],
      [`VALID ${PHONE}`],
      ['1VALIDATION'],
      ['A'.repeat(41)],
      [''],
    ])('trường `code` sai khuôn (%j) thì bỏ, không đưa vào thông điệp', async (code) => {
      const { sender } = setup(ON, ORDER, reply(400, JSON.stringify({ error: 'x', code })));
      await expect(sender.deliver('TT9')).rejects.toThrow(/^chodeli_http_400$/);
    });

    it('lỗi mạng và quá hạn đều là lỗi tạm, không rò nội dung lỗi gốc', async () => {
      const net = setup(
        ON,
        ORDER,
        jest.fn().mockRejectedValue(new Error(`ECONNREFUSED 10.0.0.1 ${PHONE}`)),
      );
      const netErr = await net.sender.deliver('TT9').catch((e: unknown) => e);
      expect(netErr).not.toBeInstanceOf(UnrecoverableError);
      expect((netErr as Error).message).toBe('chodeli_network');
      expect(net.row()!.pushState).toBe('UNKNOWN');
      const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
      const slow = setup(ON, ORDER, jest.fn().mockRejectedValue(abort));
      const slowErr = await slow.sender.deliver('TT9').catch((e: unknown) => e);
      expect(slowErr).not.toBeInstanceOf(UnrecoverableError);
      expect((slowErr as Error).message).toBe('chodeli_timeout');
      expect(slow.row()!.pushState).toBe('UNKNOWN');
      expect(slow.row()!.pushInFlightUntil!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000);
    });

    it('3xx: không theo chuyển hướng (redirect manual), dừng dứt khoát', async () => {
      const { doFetch, sender } = setup(ON, ORDER, reply(307));
      await expect(sender.deliver('TT9')).rejects.toBeInstanceOf(UnrecoverableError);
      expect(doFetch.mock.calls[0]![1].redirect).toBe('manual');
      expect(doFetch).toHaveBeenCalledTimes(1);
    });

    it('lỗi đọc DB khi ghi trạng thái: chodeli_db (lỗi tạm), lệnh tạo không tới ERP', async () => {
      const { doFetch, sender, prisma } = setup();
      prisma.partnerOrderPush.upsert.mockRejectedValueOnce(
        new Error('P1001 connection refused 10.0.0.5'),
      );
      await expect(sender.deliver('TT9')).rejects.toThrow(/^chodeli_db$/);
      expect(doFetch).not.toHaveBeenCalled();
    });
  });

  it('thân trả lời quá 64 KiB bị bỏ, không đọc hết vào bộ nhớ: mã lỗi coi như không có, phân loại theo mã HTTP vẫn đúng', async () => {
    const chunk = new Uint8Array(16 * 1024).fill(0x61);
    let reads = 0;
    const cancel = jest.fn().mockResolvedValue(undefined);
    const endless = {
      getReader: () => ({
        read: async () => ({ done: false, value: (reads += 1) && chunk }),
        cancel,
      }),
    };
    const text = async () => {
      throw new Error('không được gọi text() khi có luồng');
    };
    const big = setup(ON, ORDER, jest.fn().mockResolvedValue({ status: 404, body: endless, text }));
    await expect(big.sender.deliver('TT9')).rejects.toThrow(/^chodeli_http_404$/);
    expect(reads).toBe(5);
    expect(cancel).toHaveBeenCalledTimes(1);

    const once = (s: string) => ({
      getReader: () => {
        let sent = false;
        return {
          read: async () =>
            sent
              ? { done: true }
              : ((sent = true), { done: false, value: new TextEncoder().encode(s) }),
          cancel,
        };
      },
    });
    const small = setup(
      ON,
      ORDER,
      jest.fn().mockResolvedValue({ status: 404, body: once('{"code":"BRANCH_NOT_FOUND"}') }),
    );
    await expect(small.sender.deliver('TT9')).rejects.toThrow(
      /^chodeli_http_404_branch_not_found$/,
    );
  });

  it('isRetryableStatus', () => {
    expect([500, 502, 503, 504, 599, 429, 408, 425, 401].every(isRetryableStatus)).toBe(true);
    expect([200, 201, 302, 400, 403, 404, 409, 413, 422].some(isRetryableStatus)).toBe(false);
  });

  it('isDefiniteNotCreated: chỉ các lỗi chắc chắn ERP chưa ghi đơn', () => {
    expect(
      [
        'chodeli_http_400',
        'chodeli_http_400_validation',
        'chodeli_http_400_invalid_json',
        'chodeli_http_404',
        'chodeli_http_404_branch_not_found',
        'chodeli_http_409_item_unavailable',
        'chodeli_http_413_too_large',
        'chodeli_http_413',
        'chodeli_http_302',
        'chodeli_http_307',
      ].every(isDefiniteNotCreated),
    ).toBe(true);
    expect(
      [
        'chodeli_http_409_payload_mismatch',
        'chodeli_http_409',
        'chodeli_http_500',
        'chodeli_http_503',
        'chodeli_http_401',
        'chodeli_http_429',
        'chodeli_http_403',
        'chodeli_http_422',
        'chodeli_timeout',
        'chodeli_network',
        'chodeli_db',
        'chodeli_disabled',
        'chodeli_cancel_manual',
      ].some(isDefiniteNotCreated),
    ).toBe(false);
    // Không nhầm 4000/4040 hay 3000 với 400/404/3xx.
    expect(
      ['chodeli_http_4000', 'chodeli_http_4040', 'chodeli_http_3000'].some(isDefiniteNotCreated),
    ).toBe(false);
  });

  it('log không bao giờ chứa SĐT hay địa chỉ (cả khi ERP trả văn bản tự do có chúng, hoặc lỗi gốc nhắc tới chúng)', async () => {
    const logs = captureLogs();
    try {
      const free = `{"error":"Lan ${PHONE} ${STREET} sai","code":"VALIDATION"}`;
      const runs: jest.Mock[] = [
        reply(201, `{"ok":true,"duplicate":false,"subtotal":1,"echo":"${PHONE} ${STREET}"}`),
        reply(200, '{"ok":true,"duplicate":true}'),
        reply(400, free),
        reply(409, free.replace('VALIDATION', 'PAYLOAD_MISMATCH')),
        reply(404, free),
        reply(302),
        reply(500, free),
        reply(401, `{"error":"${PHONE}"}`),
        reply(429, free),
        jest.fn().mockRejectedValue(new Error(`ECONNRESET ${PHONE} ${STREET}`)),
        jest
          .fn()
          .mockRejectedValue(Object.assign(new Error(`aborted ${PHONE}`), { name: 'AbortError' })),
      ];
      for (const fetchImpl of runs)
        await setup(ON, ORDER, fetchImpl)
          .sender.deliver('TT9')
          .catch(() => undefined);
      const dbDown = setup();
      dbDown.prisma.partnerOrderPush.upsert.mockRejectedValueOnce(
        new Error('P1001 connection refused 10.0.0.5'),
      );
      await dbDown.sender.deliver('TT9').catch(() => undefined);
      const orderDown = setup();
      orderDown.prisma.order.findUnique.mockRejectedValueOnce(
        new Error('P1001 connection refused 10.0.0.5'),
      );
      await orderDown.sender.deliver('TT9').catch(() => undefined);
      const cancel = setup(ON, ORDER, undefined, [{ orderCode: 'TT9', pushState: 'CONFIRMED' }]);
      await cancel.sender.deliverCancel('TT9').catch(() => undefined);
      const text = logs.text();
      expect(text).toContain('TT9');
      expect(text).not.toContain(PHONE);
      expect(text).not.toContain(STREET);
      expect(text).not.toMatch(/Lan /);
    } finally {
      logs.restore();
    }
  });

  describe('huỷ đơn: ERP không có route huỷ nên không bao giờ gọi mạng', () => {
    const NEVER = () => jest.fn().mockRejectedValue(new Error('không được gọi mạng'));

    it('chưa từng thử gửi (không có dòng DB): nothing_to_cancel, không gọi ERP, không ghi DB', async () => {
      const { doFetch, sender, prisma } = setup();
      expect(await sender.deliverCancel('TT9')).toBe('nothing_to_cancel');
      expect(doFetch).not.toHaveBeenCalled();
      expect(prisma.partnerOrderPush.rows.size).toBe(0);
      expect(prisma.partnerOrderPush.update).not.toHaveBeenCalled();
    });

    it('ERP đã từ chối dứt khoát (REJECTED): nothing_to_cancel, không gọi ERP, dòng giữ nguyên', async () => {
      const { doFetch, sender, row } = setup(ON, ORDER, undefined, [
        { orderCode: 'TT9', pushState: 'REJECTED' },
      ]);
      expect(await sender.deliverCancel('TT9')).toBe('nothing_to_cancel');
      expect(doFetch).not.toHaveBeenCalled();
      expect(row()).toMatchObject({
        pushState: 'REJECTED',
        cancelResult: null,
        cancelRequestedAt: null,
      });
    });

    it('dòng có nhưng chưa nhận lượt POST nào (pushAttempts 0): nothing_to_cancel, không báo Admin huỷ tay', async () => {
      const { doFetch, sender, row } = setup(ON, ORDER, undefined, [
        { orderCode: 'TT9', pushState: 'UNKNOWN', pushAttempts: 0 },
      ]);
      expect(await sender.deliverCancel('TT9')).toBe('nothing_to_cancel');
      expect(doFetch).not.toHaveBeenCalled();
      expect(row()).toMatchObject({ cancelResult: null });
    });

    it('huỷ đã xong (cancelConfirmedAt): sent, không ghi thêm', async () => {
      const { doFetch, sender, prisma } = setup(ON, ORDER, undefined, [
        {
          orderCode: 'TT9',
          pushState: 'CONFIRMED',
          cancelRequestedAt: new Date(),
          cancelConfirmedAt: new Date(),
        },
      ]);
      expect(await sender.deliverCancel('TT9')).toBe('sent');
      expect(doFetch).not.toHaveBeenCalled();
      expect(prisma.partnerOrderPush.update).not.toHaveBeenCalled();
    });

    it('lệnh tạo còn đang bay: lỗi tạm chodeli_inflight (không dứt khoát), không ghi gì, không gọi mạng', async () => {
      const { doFetch, sender, row } = setup(ON, ORDER, undefined, [
        {
          orderCode: 'TT9',
          pushState: 'UNKNOWN',
          pushInFlightUntil: new Date(Date.now() + 60_000),
        },
      ]);
      const err = await sender.deliverCancel('TT9').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(UnrecoverableError);
      expect((err as Error).message).toBe('chodeli_inflight');
      expect(row()).toMatchObject({ cancelResult: null, cancelRequestedAt: null });
      expect(doFetch).not.toHaveBeenCalled();
    });

    it.each(['CONFIRMED', 'UNKNOWN'])(
      'đơn %s rồi bị huỷ: ghi cancelResult manual + ý định huỷ, ném UnrecoverableError(chodeli_cancel_manual), không gọi mạng',
      async (pushState) => {
        const fetchImpl = NEVER();
        const { sender, row, prisma } = setup(ON, ORDER, fetchImpl, [
          { orderCode: 'TT9', pushState },
        ]);
        const err = await sender.deliverCancel('TT9').catch((e: unknown) => e);
        expect(err).toBeInstanceOf(UnrecoverableError);
        expect((err as Error).message).toBe(CHODELI_CANCEL_MANUAL);
        expect(row()).toMatchObject({ pushState, cancelResult: 'manual', cancelConfirmedAt: null });
        expect(row()!.cancelRequestedAt).toBeInstanceOf(Date);
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(prisma.order.findUnique).not.toHaveBeenCalled();
      },
    );

    it('đã có ý định huỷ từ trước thì giữ nguyên mốc giờ; mốc đang bay đã qua thì không chặn', async () => {
      const requested = new Date('2026-12-17T03:00:00Z');
      const { sender, row } = setup(ON, ORDER, NEVER(), [
        {
          orderCode: 'TT9',
          pushState: 'UNKNOWN',
          cancelRequestedAt: requested,
          pushInFlightUntil: new Date(Date.now() - 1),
        },
      ]);
      await expect(sender.deliverCancel('TT9')).rejects.toThrow(CHODELI_CANCEL_MANUAL);
      expect(row()!.cancelRequestedAt).toBe(requested);
      expect(row()!.cancelResult).toBe('manual');
    });

    it('log nói rõ cần từ chối nháp trên ERP', async () => {
      const logs = captureLogs();
      try {
        const { sender } = setup(ON, ORDER, NEVER(), [
          { orderCode: 'TT9', pushState: 'CONFIRMED' },
        ]);
        await sender.deliverCancel('TT9').catch(() => undefined);
        expect(logs.text()).toMatch(/TT9.*từ chối nháp đơn trên ERP/);
      } finally {
        logs.restore();
      }
    });

    it('lỗi ghi DB khi đánh dấu huỷ tay: chodeli_db (lỗi tạm, thử lại được), chưa kết luận gì', async () => {
      const { sender, prisma } = setup(ON, ORDER, NEVER(), [
        { orderCode: 'TT9', pushState: 'CONFIRMED' },
      ]);
      prisma.partnerOrderPush.update.mockRejectedValueOnce(new Error('P1001'));
      const err = await sender.deliverCancel('TT9').catch((e: unknown) => e);
      expect(err).not.toBeInstanceOf(UnrecoverableError);
      expect((err as Error).message).toBe('chodeli_db');
    });
  });
});
