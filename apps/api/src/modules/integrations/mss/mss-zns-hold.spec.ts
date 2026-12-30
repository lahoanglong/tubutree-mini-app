import { Logger } from '@nestjs/common';
import { MssZnsHoldService, parseHeldZns } from './mss-zns-hold';

type OutboxRow = {
  id: string;
  eventType: string;
  status: string;
  resultReason: string | null;
  fallbackAt: Date | null;
  fallbackChannel: string | null;
  znsHeldTemplate: string | null;
};

const row = (over: Partial<OutboxRow> = {}): OutboxRow => ({
  id: 'o1',
  eventType: 'order.created',
  status: 'PENDING',
  resultReason: null,
  fallbackAt: null,
  fallbackChannel: null,
  znsHeldTemplate: null,
  ...over,
});

const DATA = { order_code: 'TUBU-1', customer_name: 'Khách Thử' };

function setup(opts: { enabled?: boolean; pick?: OutboxRow | null; updates?: number[]; fresh?: (OutboxRow | null)[] } = {}) {
  const updates = [...(opts.updates ?? [])];
  const fresh = [...(opts.fresh ?? [])];
  const outbox = {
    findFirst: jest.fn(async () => (opts.pick === undefined ? row() : opts.pick)),
    updateMany: jest.fn(async () => ({ count: updates.length ? updates.shift()! : 1 })),
    findUnique: jest.fn(async () => (fresh.length ? fresh.shift()! : null)),
  };
  const flags = { isEnabled: jest.fn(async () => opts.enabled ?? true) };
  const svc = new MssZnsHoldService({ mssOrderEventOutbox: outbox } as never, flags as never);
  return { svc, outbox, flags };
}

describe('parseHeldZns (tin ZNS đã hoãn cất trong znsHeldData)', () => {
  it('đủ templateId và data → trả đúng; giá trị data không phải chuỗi bị bỏ', () => {
    expect(parseHeldZns({ znsTemplateId: 'tpl-1', data: { a: 'x', n: 5, b: null, c: true, d: { z: 1 }, e: ['y'], f: 'ok' } })).toEqual({
      znsTemplateId: 'tpl-1',
      data: { a: 'x', f: 'ok' },
    });
  });

  it('null, kiểu nguyên thuỷ, mảng → null', () => {
    for (const v of [null, 'chuỗi', 12, true, [], [{ znsTemplateId: 't', data: {} }]]) expect(parseHeldZns(v as never)).toBeNull();
  });

  it('thiếu hoặc sai kiểu templateId → null', () => {
    for (const bad of [undefined, null, 5, {}, ['t']]) expect(parseHeldZns({ znsTemplateId: bad, data: { a: 'x' } } as never)).toBeNull();
  });

  it('data thiếu, null, mảng, chuỗi → null (không gửi ZNS với nội dung rỗng/sai)', () => {
    for (const bad of [undefined, null, [], ['a'], 'x', 0]) expect(parseHeldZns({ znsTemplateId: 't', data: bad } as never)).toBeNull();
  });

  it('data rỗng hợp lệ → data {} (khác null)', () => {
    expect(parseHeldZns({ znsTemplateId: 't', data: {} })).toEqual({ znsTemplateId: 't', data: {} });
  });
});

describe('MssZnsHoldService.holdZns: mỗi sự kiện đơn một kênh ngoài app, MSS hoặc ZNS, không bao giờ cả hai', () => {
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    log.mockRestore();
    warn.mockRestore();
  });

  describe('không liên quan MSS → để ZNS đi như thường (false), không đụng DB', () => {
    it('mẫu không ứng với loại sự kiện MSS', async () => {
      const { svc, outbox, flags } = setup();
      await expect(svc.holdZns('u1', 'ORDER_AWAITING_PAYMENT', DATA, 'z1')).resolves.toBe(false);
      expect(outbox.findFirst).not.toHaveBeenCalled();
      expect(flags.isEnabled).not.toHaveBeenCalled();
    });

    it('thiếu hoặc rỗng order_code', async () => {
      const { svc, outbox } = setup();
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', {}, 'z1')).resolves.toBe(false);
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', { order_code: '' }, 'z1')).resolves.toBe(false);
      expect(outbox.findFirst).not.toHaveBeenCalled();
    });

    it('cờ orderEvents tắt', async () => {
      const { svc, outbox, flags } = setup({ enabled: false });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(false);
      expect(flags.isEnabled).toHaveBeenCalledWith('orderEvents');
      expect(outbox.findFirst).not.toHaveBeenCalled();
    });

    it('không có dòng outbox của đơn/khách/loại này', async () => {
      const { svc, outbox } = setup({ pick: null });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(false);
      expect(outbox.updateMany).not.toHaveBeenCalled();
    });
  });

  it('tìm dòng theo đơn của ĐÚNG khách và dòng người mua (ZNS chỉ gửi người mua); loại sự kiện theo chính tin', async () => {
    const { svc, outbox } = setup({ pick: null });
    await svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1');
    await svc.holdZns('u1', 'ORDER_CONFIRMED', { ...DATA, payment_note: 'Đã nhận tiền' }, 'z1');
    await svc.holdZns('u2', 'ORDER_SHIPPING', DATA, 'z1');
    const wheres = outbox.findFirst.mock.calls.map((c) => (c as unknown as [{ where: unknown }])[0].where);
    expect(wheres).toEqual([
      { order: { code: 'TUBU-1', userId: 'u1' }, eventType: 'order.created', recipientRole: 'buyer' },
      { order: { code: 'TUBU-1', userId: 'u1' }, eventType: 'order.payment_confirmed', recipientRole: 'buyer' },
      { order: { code: 'TUBU-1', userId: 'u2' }, eventType: 'order.shipping', recipientRole: 'buyer' },
    ]);
  });

  describe('MSS đã/có thể đã gửi tin Zalo → nuốt ZNS (true), không ghi gì', () => {
    it.each(['RESULT_SENT', 'RESULT_UNKNOWN'])('trạng thái %s', async (status) => {
      const { svc, outbox } = setup({ pick: row({ status }) });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(true);
      expect(outbox.updateMany).not.toHaveBeenCalled();
    });

    it('kể cả khi đường lui đã chạy (fallbackAt có giá trị): vẫn không ZNS', async () => {
      const { svc, outbox } = setup({ pick: row({ status: 'RESULT_SENT', fallbackAt: new Date(), fallbackChannel: 'IN_APP_ONLY' }) });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(true);
      expect(outbox.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('MSS còn giữ sự kiện (PENDING/SENDING/DELIVERED) → hoãn ZNS vào dòng outbox (true)', () => {
    it.each(['PENDING', 'SENDING', 'DELIVERED'])('trạng thái %s: lưu tin hoãn bằng câu CAS chỉ khi chưa có đường lui và chưa có tin hoãn', async (status) => {
      const { svc, outbox } = setup({ pick: row({ status }) });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'tpl-9')).resolves.toBe(true);
      expect(outbox.updateMany).toHaveBeenCalledTimes(1);
      const arg = (outbox.updateMany.mock.calls[0] as unknown as [{ where: Record<string, unknown>; data: Record<string, unknown> }])[0];
      expect(arg.where).toEqual({ id: 'o1', status: { in: ['PENDING', 'SENDING', 'DELIVERED'] }, fallbackAt: null, znsHeldTemplate: null });
      expect(arg.data).toMatchObject({ znsHeldTemplate: 'ORDER_CONFIRMED' });
      expect(arg.data.znsHeldAt).toBeInstanceOf(Date);
      // đường lui đọc lại đúng nội dung lúc hoãn
      expect(parseHeldZns(JSON.parse(JSON.stringify(arg.data.znsHeldData)))).toEqual({ znsTemplateId: 'tpl-9', data: DATA });
    });

    it('đã có tin hoãn rồi (lần gọi lặp): vẫn true, không ghi đè', async () => {
      const { svc, outbox } = setup({ pick: row({ status: 'PENDING', znsHeldTemplate: 'ORDER_CONFIRMED' }) });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(true);
      expect(outbox.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('đường lui chưa chạy mà dòng đã kết thúc không gửi được → chốt kênh bằng CAS', () => {
    it('RESULT_FAILED (MSS không gửi, có tin ZNS này): nhận kênh ZNS cho sự kiện, caller GỬI ZNS (false)', async () => {
      const { svc, outbox } = setup({ pick: row({ status: 'RESULT_FAILED' }) });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(false);
      const arg = (outbox.updateMany.mock.calls[0] as unknown as [{ where: unknown; data: Record<string, unknown> }])[0];
      expect(arg.where).toEqual({ id: 'o1', status: 'RESULT_FAILED', fallbackAt: null });
      expect(arg.data).toMatchObject({ fallbackChannel: 'ZNS' });
      expect(arg.data.fallbackAt).toBeInstanceOf(Date);
    });

    it.each(['RESULT_SKIPPED', 'DEAD', 'EXPIRED', 'CANCELLED'])('%s không lý do đặc biệt: ZNS đi (false)', async (status) => {
      const { svc } = setup({ pick: row({ status }) });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(false);
    });

    it.each([
      ['RESULT_SKIPPED', 'superseded'],
      ['RESULT_SKIPPED', 'out_of_order'],
      ['RESULT_SKIPPED', 'duplicate_type'],
      ['RESULT_SKIPPED', 'cancelled_before_sent'],
      ['DEAD', 'event_id_reused'],
    ])('%s + %s (khách đã/sẽ nhận tin Zalo khác của đơn): chỉ trong app, nuốt ZNS (true) và ghi kênh IN_APP_ONLY', async (status, reason) => {
      const { svc, outbox } = setup({ pick: row({ status, resultReason: reason }) });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(true);
      const arg = (outbox.updateMany.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0];
      expect(arg.data).toMatchObject({ fallbackChannel: 'IN_APP_ONLY' });
    });
  });

  describe('đường lui đã chạy trước khi tin ZNS tới (fallbackAt có giá trị)', () => {
    const at = new Date('2026-12-07T01:00:00.000Z');

    it('đã chốt kênh ZNS: không gửi thêm (true)', async () => {
      const { svc, outbox } = setup({ pick: row({ status: 'RESULT_FAILED', fallbackAt: at, fallbackChannel: 'ZNS' }) });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(true);
      expect(outbox.updateMany).not.toHaveBeenCalled();
    });

    it('chốt IN_APP_ONLY vì chưa có tin để gửi, nay tin tới và sự kiện vốn cần ZNS: nâng lên ZNS đúng một lần (false)', async () => {
      const { svc, outbox } = setup({ pick: row({ status: 'RESULT_FAILED', fallbackAt: at, fallbackChannel: 'IN_APP_ONLY' }) });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(false);
      const arg = (outbox.updateMany.mock.calls[0] as unknown as [{ where: unknown; data: unknown }])[0];
      expect(arg.where).toEqual({ id: 'o1', fallbackChannel: 'IN_APP_ONLY' });
      expect(arg.data).toEqual({ fallbackChannel: 'ZNS' });
    });

    it('chốt IN_APP_ONLY và sự kiện vốn không cần ZNS (đã bị thay): không nâng (true)', async () => {
      const { svc, outbox } = setup({ pick: row({ status: 'RESULT_SKIPPED', resultReason: 'superseded', fallbackAt: at, fallbackChannel: 'IN_APP_ONLY' }) });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(true);
      expect(outbox.updateMany).not.toHaveBeenCalled();
    });

    it('thua lượt nâng kênh (count 0) vì bên khác nâng trước: đọc lại dòng và quyết theo dòng mới, không gửi đôi', async () => {
      const { svc, outbox } = setup({
        pick: row({ status: 'RESULT_FAILED', fallbackAt: at, fallbackChannel: 'IN_APP_ONLY' }),
        updates: [0],
        fresh: [row({ status: 'RESULT_FAILED', fallbackAt: at, fallbackChannel: 'ZNS' })],
      });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(true);
      expect(outbox.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'o1' } }));
    });
  });

  describe('thua đua với worker/đường lui', () => {
    it('thua CAS lưu tin hoãn vì worker vừa nhận được kết quả RESULT_SENT: đọc lại, thấy MSS đã gửi → nuốt ZNS (true)', async () => {
      const { svc, outbox } = setup({ pick: row({ status: 'DELIVERED' }), updates: [0], fresh: [row({ status: 'RESULT_SENT' })] });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(true);
      expect(outbox.updateMany).toHaveBeenCalledTimes(1);
    });

    it('thua CAS nhận đường lui vì dòng đã được chốt ở nơi khác: đọc lại và theo kênh đã chốt', async () => {
      const at = new Date('2026-12-07T01:00:00.000Z');
      const { svc } = setup({
        pick: row({ status: 'RESULT_FAILED' }),
        updates: [0],
        fresh: [row({ status: 'RESULT_FAILED', fallbackAt: at, fallbackChannel: 'ZNS' })],
      });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(true);
    });

    it('dòng biến mất giữa chừng (đọc lại trả null) → false, ZNS đi như thường', async () => {
      const { svc } = setup({ pick: row({ status: 'PENDING' }), updates: [0], fresh: [null] });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(false);
    });

    it('ba lượt đều thua: KHÔNG gửi ZNS (true, tránh gửi đôi với MSS) và ghi cảnh báo', async () => {
      const still = row({ status: 'PENDING' });
      const { svc, outbox } = setup({ pick: still, updates: [0, 0, 0], fresh: [still, still, still] });
      await expect(svc.holdZns('u1', 'ORDER_CONFIRMED', DATA, 'z1')).resolves.toBe(true);
      expect(outbox.updateMany).toHaveBeenCalledTimes(3);
      expect(outbox.findUnique).toHaveBeenCalledTimes(3);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('TUBU-1');
    });
  });

  it('log đường lui không chứa tên khách hay nội dung tin', async () => {
    const { svc } = setup({ pick: row({ status: 'RESULT_FAILED' }) });
    await svc.holdZns('u1', 'ORDER_CONFIRMED', { ...DATA, customer_name: 'Nguyen Van Rieng' }, 'z1');
    const lines = log.mock.calls.map((c) => String(c[0])).join('\n');
    expect(lines).toContain('TUBU-1');
    expect(lines).not.toContain('Nguyen Van Rieng');
  });
});
